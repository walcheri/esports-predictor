import { citoUrl } from "./cito-url.ts";

export class CitoHttpError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
  ) {
    super(code);
  }
}
const maxBody = 2_000_000;
async function readBody(response: Response): Promise<unknown> {
  if (!response.body) throw new CitoHttpError("EMPTY_BODY", response.status);
  const reader = response.body.getReader();
  let size = 0;
  const chunks: Uint8Array[] = [];
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBody) {
      await reader.cancel();
      throw new CitoHttpError("BODY_LIMIT", response.status);
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
  } catch {
    throw new CitoHttpError("CITO_SCHEMA", response.status);
  }
}
export async function citoJson(
  path: string,
  key: string,
  fetcher: typeof fetch = fetch,
): Promise<{ body: unknown; creditsRemaining: number | null }> {
  if (!key) throw new CitoHttpError("PROVIDER_NOT_CONFIGURED", 503);
  const url = citoUrl(path);
  let unavailable = 503;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await fetcher(url, {
        headers: { "x-api-key": key, accept: "application/json" },
        redirect: "error",
        signal: AbortSignal.timeout(8000),
      });
      if (response.status === 401 || response.status === 403)
        throw new CitoHttpError("CITO_DENIED", response.status);
      if (response.status === 404) throw new CitoHttpError("CITO_NOT_FOUND", 404);
      if (response.status === 429) throw new CitoHttpError("CITO_QUOTA", 429);
      if (response.status >= 500) {
        unavailable = response.status;
        continue;
      }
      if (!response.ok) throw new CitoHttpError("CITO_UNAVAILABLE", response.status);
      const remaining = Number(response.headers.get("x-cito-credits-remaining"));
      return {
        body: await readBody(response),
        creditsRemaining: Number.isFinite(remaining) ? remaining : null,
      };
    } catch (error) {
      if (error instanceof CitoHttpError) throw error;
      if (attempt === 1) throw new CitoHttpError("CITO_NETWORK", 0);
    }
  }
  throw new CitoHttpError("CITO_UNAVAILABLE", unavailable);
}
