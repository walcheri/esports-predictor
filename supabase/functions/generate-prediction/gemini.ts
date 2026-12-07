const ORIGIN = 'https://generativelanguage.googleapis.com';
const PREFERRED_MODEL = 'gemini-3.1-flash-lite';
const REPLACEMENTS = ['gemini-3.5-flash', 'gemini-4-hydrogen', 'gemini-4-neon', 'gemini-4-carbon'];

type ChatMessage = { role?: string; content?: string };

/** Keep the preferred Gemini model; recover only when this account's catalog lists a replacement. */
export async function requestGeminiCompletion(
  apiKey: string,
  payload: Record<string, unknown>,
  fetcher: typeof fetch = fetch,
): Promise<Response> {
  const headers = {
    'x-goog-api-key': apiKey,
    'Content-Type': 'application/json',
  };
  const body = JSON.stringify(geminiBody(payload));
  const complete = (model: string) => fetcher(`${ORIGIN}/v1beta/models/${model}:generateContent`, {
    method: 'POST',
    headers,
    body,
    signal: AbortSignal.timeout(180_000),
  });

  let response = await complete(PREFERRED_MODEL);
  if (!(await shouldFailover(response))) return response;

  const modelsResponse = await fetcher(`${ORIGIN}/v1beta/models?pageSize=1000`, {
    headers,
    signal: AbortSignal.timeout(10_000),
  });
  if (!modelsResponse.ok) return modelsResponse;
  const models = await modelsResponse.json().catch(() => null);
  const listed = Array.isArray(models?.models) ? models.models : [];
  const available = new Set<string>(
    listed.flatMap((model: { name?: string; supportedGenerationMethods?: string[] }) => {
      const name = typeof model.name === 'string' ? model.name.replace(/^models\//, '') : '';
      const methods = model.supportedGenerationMethods;
      return name && Array.isArray(methods) && methods.includes('generateContent') ? [name] : [];
    }),
  );
  for (const replacement of REPLACEMENTS.filter((model) => available.has(model))) {
    console.log('Gemini preferred model unavailable; retrying with:', replacement);
    response = await complete(replacement);
    if (!(await shouldFailover(response))) return response;
  }
  return response;
}

function geminiBody(payload: Record<string, unknown>): Record<string, unknown> {
  const messages = Array.isArray(payload.messages) ? payload.messages as ChatMessage[] : [];
  const system = messages
    .filter((message) => message?.role === 'system' && typeof message.content === 'string')
    .map((message) => message.content)
    .join('\n');
  const contents = messages
    .filter((message) => message?.role !== 'system' && typeof message.content === 'string')
    .map((message) => ({
      role: message.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: message.content }],
    }));
  return {
    ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
    contents,
    generationConfig: {
      temperature: typeof payload.temperature === 'number' ? payload.temperature : 0.7,
      maxOutputTokens: typeof payload.max_tokens === 'number' ? payload.max_tokens : 8192,
      // Cap reasoning so the report text is still returned inside the output budget.
      thinkingConfig: { thinkingBudget: 512 },
    },
  };
}

async function modelMissing(response: Response): Promise<boolean> {
  if (response.status !== 404) return false;
  const error = await response.clone().json().catch(() => null);
  return error?.error?.status === 'NOT_FOUND';
}

async function shouldFailover(response: Response): Promise<boolean> {
  if (await modelMissing(response) || response.status === 503) return true;
  if (response.status !== 429) return false;
  const error = await response.clone().json().catch(() => null);
  return error?.error?.status === 'RESOURCE_EXHAUSTED';
}

export function textFromGemini(body: unknown): string {
  if (!body || typeof body !== 'object') return '';
  const candidates = (body as { candidates?: unknown }).candidates;
  const first = Array.isArray(candidates) ? candidates[0] as { content?: { parts?: unknown } } : null;
  const parts = first?.content?.parts;
  if (!Array.isArray(parts)) return '';
  return parts
    .filter((part): part is { text: string } =>
      Boolean(part) && typeof part === 'object'
      && (part as { thought?: boolean }).thought !== true
      && typeof (part as { text?: unknown }).text === 'string')
    .map((part) => part.text)
    .join('');
}
