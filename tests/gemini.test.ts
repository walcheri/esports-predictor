import test from "node:test";
import assert from "node:assert/strict";
import { normalizePanda } from "../supabase/functions/_shared/data.ts";
import {
  cardFromMatch,
  forecastFromCard,
  opinionFromGemini,
  requestGeminiCompletion,
} from "../supabase/functions/generate-prediction/gemini.ts";

const obtainedAt = "2026-11-26T00:00:00Z";
const match = normalizePanda(
  {
    id: 1,
    videogame: { slug: "csgo" },
    opponents: [
      { opponent: { id: 1, name: "Fixture A" } },
      { opponent: { id: 2, name: "Fixture B" } },
    ],
    status: "not_started",
    scheduled_at: "2027-01-01T00:00:00Z",
    number_of_games: 3,
    league: { name: "Fixture Cup" },
  },
  obtainedAt,
);

function geminiBody(text: string) {
  return { candidates: [{ content: { parts: [{ thought: true, text: "hidden" }, { text }] } }] };
}

test("preferred Gemini model is called once and the key stays out of the URL", async () => {
  const urls: string[] = [];
  const result = await requestGeminiCompletion("synthetic-gemini-key", { contents: [] }, async (url, init) => {
    urls.push(String(url));
    const headers = new Headers(init?.headers);
    assert.equal(headers.get("x-goog-api-key"), "synthetic-gemini-key");
    assert.equal(String(url).includes("synthetic-gemini-key"), false);
    assert.equal(new URL(String(url)).searchParams.has("key"), false);
    return Response.json(geminiBody(JSON.stringify({ team1Probability: 0.61, summary: "Оценка." })));
  });
  assert.equal(result.model, "gemini-4-hydrogen");
  assert.equal(urls.length, 1);
  assert.match(urls[0], /\/models\/gemini-4-hydrogen:generateContent$/);
});

test("missing preferred model retries one generateContent model from the account catalog", async () => {
  const models: string[] = [];
  const result = await requestGeminiCompletion("synthetic-gemini-key", { contents: [] }, async (url) => {
    const address = String(url);
    if (address.endsWith("/models?pageSize=1000")) {
      return Response.json({
        models: [
          { name: "models/gemini-4-hydrogen", supportedGenerationMethods: ["embedContent"] },
          { name: "models/gemini-4-neon", supportedGenerationMethods: ["generateContent"] },
          { name: "models/gemini-2.5-flash-image", supportedGenerationMethods: ["generateContent"] },
        ],
      });
    }
    models.push(address);
    if (models.length === 1) {
      return Response.json({ error: { status: "NOT_FOUND", code: 404 } }, { status: 404 });
    }
    return Response.json(geminiBody(JSON.stringify({ team1Probability: 0.4, summary: "Замена." })));
  });
  assert.equal(result.response.ok, true);
  assert.equal(result.model, "gemini-4-neon");
  assert.match(models[1], /gemini-4-neon:generateContent$/);
});

test("auth, quota, and unrelated 404 responses do not open the catalog", async () => {
  for (const [status, error] of [[401, "UNAUTHENTICATED"], [429, "RESOURCE_EXHAUSTED"], [404, "PERMISSION_DENIED"]] as const) {
    let calls = 0;
    const result = await requestGeminiCompletion("synthetic-gemini-key", {}, async () => {
      calls++;
      return Response.json({ error: { status: error } }, { status });
    });
    assert.equal(result.response.status, status);
    assert.equal(calls, 1);
  }
});

test("catalog without an allowed text model preserves the original failure", async () => {
  let calls = 0;
  const result = await requestGeminiCompletion("synthetic-gemini-key", {}, async (url) => {
    calls++;
    return String(url).includes(":generateContent")
      ? Response.json({ error: { status: "NOT_FOUND" } }, { status: 404 })
      : Response.json({ models: [{ name: "models/gemini-2.5-flash-image", supportedGenerationMethods: ["generateContent"] }] });
  });
  assert.equal(result.response.status, 404);
  assert.equal(result.model, "gemini-4-hydrogen");
  assert.equal(calls, 2);
});

test("opinion parser ignores thought text and rejects a certain or empty answer", () => {
  const accepted = opinionFromGemini(
    geminiBody(JSON.stringify({ team1Probability: 0.6184, summary: "  Неподтверждённая оценка. " })),
    "gemini-4-hydrogen",
  );
  assert.equal(accepted?.team1Probability, 0.618);
  assert.equal(accepted?.probability, null);
  assert.equal(accepted?.summary, "Неподтверждённая оценка.");
  assert.equal(opinionFromGemini(geminiBody(JSON.stringify({ team1Probability: 1, summary: "Нет." })), "gemini-4-hydrogen"), null);
  assert.equal(opinionFromGemini(geminiBody(JSON.stringify({ team1Probability: 0.5, summary: "" })), "gemini-4-hydrogen"), null);
  assert.equal(opinionFromGemini(geminiBody("not-json"), "gemini-4-hydrogen"), null);
});

test("match card keeps provider names and skips an unidentified side", () => {
  const card = cardFromMatch(match);
  assert.equal(card?.team1, "Fixture A");
  assert.equal(card?.team2, "Fixture B");
  assert.equal(card?.bestOf, 3);
  assert.equal(cardFromMatch({ ...match, team2: null }), null);
});

test("forecast uses the card and abstains when Gemini returns no usable opinion", async () => {
  const card = cardFromMatch(match);
  assert.ok(card);
  let body = "";
  const ok = await forecastFromCard(card, "synthetic-gemini-key", async (_url, init) => {
    body = String(init?.body);
    return Response.json(geminiBody(JSON.stringify({
      team1Probability: 0.62,
      summary: "Это неподтверждённая оценка модели.",
    })));
  });
  assert.equal(ok.ok, true);
  if (ok.ok) assert.equal(ok.opinion.model, "gemini-4-hydrogen");
  assert.match(body, /Fixture A/);
  assert.doesNotMatch(body, /synthetic-gemini-key/);
  const bad = await forecastFromCard(card, "synthetic-gemini-key", async () =>
    Response.json(geminiBody(JSON.stringify({ team1Probability: 0, summary: "Пусто." }))));
  assert.deepEqual(bad, { ok: false, reason: "GEMINI_OPINION_UNUSABLE" });
});
