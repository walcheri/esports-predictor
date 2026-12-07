import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function loadEnv(file) {
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#") || !trimmed.includes("=")) continue;
    const index = trimmed.indexOf("=");
    const key = trimmed.slice(0, index).trim();
    let value = trimmed.slice(index + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
  }
}

loadEnv(path.join(root, ".env"));
loadEnv(path.join(root, ".env.local"));

const functions = [
  ["fetch-matches", "8783"],
  ["fetch-tournaments", "8784"],
  ["fetch-match-details", "8781"],
  ["generate-prediction", "8782"],
];

const denoOnPath = spawnSync("deno", ["--version"], { shell: true, encoding: "utf8" }).status === 0;
const denoLaunch = denoOnPath ? ["deno"] : ["npx", "--yes", "deno@2"];

const children = functions.map(([name, port]) => {
  const child = spawn(
    denoLaunch[0],
    [
      ...denoLaunch.slice(1),
      "run",
      "--allow-net",
      "--allow-env",
      "--import-map=scripts/import_map.json",
      `supabase/functions/${name}/index.ts`,
    ],
    {
      cwd: root,
      env: { ...process.env, FUNCTION_PORT: port },
      stdio: "inherit",
      shell: true,
    },
  );
  child.on("exit", (code) => {
    console.error(`${name} stopped (${code ?? "signal"})`);
  });
  return child;
});

const ports = Object.fromEntries(functions);

function stopChildren() {
  for (const child of children) child.kill();
}

process.on("SIGINT", () => {
  stopChildren();
  process.exit(0);
});
process.on("SIGTERM", () => {
  stopChildren();
  process.exit(0);
});

const server = createServer(async (request, response) => {
  const name = (request.url ?? "").split("?")[0].replace(/^\/functions\/v1\//, "").split("/")[0];
  const port = ports[name];
  if (!port) {
    response.writeHead(404, { "content-type": "application/json", "access-control-allow-origin": "*" });
    response.end(JSON.stringify({ error: "Unknown local function" }));
    return;
  }

  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const body = Buffer.concat(chunks);
  const headers = new Headers();
  for (const header of ["content-type", "authorization", "apikey", "accept"]) {
    const value = request.headers[header];
    if (typeof value === "string") headers.set(header, value);
  }

  try {
    const upstream = await fetch(`http://127.0.0.1:${port}/`, {
      method: request.method,
      headers,
      body: request.method === "GET" || request.method === "HEAD" ? undefined : body,
    });
    const payload = Buffer.from(await upstream.arrayBuffer());
    const outgoing = {};
    upstream.headers.forEach((value, key) => {
      if (key === "content-encoding" || key === "transfer-encoding" || key === "content-length") return;
      outgoing[key] = value;
    });
    response.writeHead(upstream.status, outgoing);
    response.end(payload);
  } catch {
    response.writeHead(502, {
      "content-type": "application/json",
      "access-control-allow-origin": "*",
    });
    response.end(JSON.stringify({ error: "Local function is not ready" }));
  }
});

server.listen(8787, "127.0.0.1", () => {
  console.log("Local functions: http://127.0.0.1:8787");
  console.log("Match and prediction functions use the files in supabase/functions");
});
