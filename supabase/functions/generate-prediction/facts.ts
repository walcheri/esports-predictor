export type HeadToHeadMeeting = {
  date: string;
  winner: string;
  score: string;
  map: string;
};

const TRUSTED_SOURCES = new Set(["pandascore", "cito"]);

export function trustedHeadToHeadMeetings(matchData: { headToHead?: unknown } | null | undefined): HeadToHeadMeeting[] {
  const block = matchData?.headToHead;
  if (!block || typeof block !== "object" || Array.isArray(block)) return [];
  const record = block as { source?: unknown; matches?: unknown };
  if (typeof record.source !== "string" || !TRUSTED_SOURCES.has(record.source)) return [];
  if (!Array.isArray(record.matches)) return [];

  return record.matches.flatMap((meeting) => {
    if (!meeting || typeof meeting !== "object") return [];
    const item = meeting as Record<string, unknown>;
    const text = (value: unknown) => typeof value === "string" ? value.trim() : "";
    const date = text(item.date);
    const winner = text(item.winner);
    const score = text(item.score);
    const map = text(item.map);
    if (!date && !winner && !score && !map) return [];
    return [{ date, winner, score, map }];
  });
}

export function headToHeadSection(meetings: HeadToHeadMeeting[]): string {
  if (meetings.length === 0) {
    return `## ⚔️ История личных встреч
Не пиши этот раздел и не оставляй его заголовок. PandaScore и Cito не передали личные встречи этих команд. Не упоминай их прошлые очные матчи. Не придумывай даты, счёт, карты, турниры, реванши и серии.`;
  }

  const lines = meetings.map((meeting) => {
    const bits = [
      meeting.date,
      meeting.winner && `победитель ${meeting.winner}`,
      meeting.score,
      meeting.map,
    ].filter(Boolean);
    return `- ${bits.join(", ")}`;
  }).join("\n");

  return `## ⚔️ История личных встреч
Ниже полный список личных встреч из PandaScore или Cito. Перескажи только эти матчи. Не добавляй другие даты, счета, карты, турниры и реванши.
${lines}`;
}

export function omitUnsourcedRoster(report: string, supplied: boolean): string {
  if (supplied) return report;
  return report.replace(/(^|\n)#{1,3}[^\n]*Составы команд[\s\S]*?(?=\n#{1,3}\s|$)/gi, "\n").trim();
}

export function omitUnsourcedHeadToHead(report: string, meetings: HeadToHeadMeeting[]): string {
  if (meetings.length > 0) return report;
  return report.replace(/(^|\n)#{1,3}[^\n]*История личных встреч[\s\S]*?(?=\n#{1,3}\s|$)/gi, "\n").trim();
}
