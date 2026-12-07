import { headToHeadSection, omitUnsourcedHeadToHead, omitUnsourcedRoster, trustedHeadToHeadMeetings } from "./facts.ts";

function assert(condition: boolean, message: string) {
  if (!condition) throw new Error(message);
}

Deno.test("ignores head-to-head that did not come from PandaScore or Cito", () => {
  const meetings = trustedHeadToHeadMeetings({
    headToHead: {
      source: null,
      matches: [{ date: "22.04.2025", winner: "Xept", score: "2-0", map: "Nuke" }],
    },
  });
  assert(meetings.length === 0, "untrusted meetings leaked through");
  const section = headToHeadSection(meetings);
  assert(section.includes("Не пиши этот раздел"), "empty history should be omitted");
  assert(!section.includes("22.04.2025"), "invented date leaked into the prompt");
  assert(!section.includes("сгенерируй"), "prompt still asks the model to invent history");
});

Deno.test("removes an invented roster section when Cito supplied none", () => {
  const report = omitUnsourcedRoster(`## 📊 Составы команд и ключевые игроки
Составы сканированы с HLTV.org, Liquipedia CS на февраль 2026
**s1n** — мозг команды.

## 🏆 Финальный прогноз
**LPH Gaming — 40% | los kogutos — 60%**`, false);
  assert(!report.includes("HLTV"), "invented roster source stayed");
  assert(!report.includes("s1n"), "invented player stayed");
  assert(report.includes("Финальный прогноз"), "the rest of the report was removed");
});

Deno.test("removes an invented head-to-head section when no source supplied it", () => {
  const report = omitUnsourcedHeadToHead(`## 📊 Составы
Состав.

## ⚔️ История личных встреч
22 апреля 2025 года Xept выиграли 2:0 на Nuke.

## 🏆 Финальный прогноз
**Xept — 55% | Sökerorg — 45%**`, []);
  assert(!report.includes("22 апреля"), "invented meeting stayed in the report");
  assert(!report.includes("История личных встреч"), "empty section heading stayed");
  assert(report.includes("Финальный прогноз"), "the rest of the report was removed");
});

Deno.test("keeps a PandaScore meeting and forbids extra ones", () => {
  const meetings = trustedHeadToHeadMeetings({
    headToHead: {
      source: "pandascore",
      matches: [{ date: "02.12.2026", winner: "Spirit", score: "2-1" }],
    },
  });
  assert(meetings.length === 1, "trusted meeting was dropped");
  const section = headToHeadSection(meetings);
  assert(section.includes("02.12.2026"), "real meeting missing");
  assert(section.includes("Не добавляй другие"), "model can still add meetings");
});
