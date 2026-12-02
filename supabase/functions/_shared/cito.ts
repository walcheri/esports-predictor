import { text, utc, type Discipline } from "./data.ts";

export const disciplines = ["cs2", "dota2", "lol", "valorant"] as const;
const idPattern = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/;
export type LineupBasis = "current_snapshot" | "membership_interval";
export type Lineup = {
  teamId: string;
  game: Discipline;
  players: { id: string; name: string | null }[];
  basis: LineupBasis;
  effectiveFrom: string | null;
  effectiveTo: string | null;
  evidence: string;
};

export function citoId(game: Discipline, raw: unknown): string {
  const value =
    typeof raw === "number" && Number.isSafeInteger(raw) && raw > 0
      ? String(raw)
      : raw;
  if (typeof value !== "string" || !idPattern.test(value))
    throw new Error("SCHEMA_ID");
  return `cito:${game}:${value}`;
}
function optionalTime(value: unknown): string | null {
  if (value == null || value === "") return null;
  try {
    return utc(value);
  } catch {
    return null;
  }
}
export function rosterEntries(body: unknown): unknown[] {
  if (Array.isArray(body)) return body;
  if (!body || typeof body !== "object") return [];
  const row = body as Record<string, unknown>;
  if (Array.isArray(row.roster)) return row.roster;
  if (Array.isArray(row.data)) return row.data;
  if (row.data && typeof row.data === "object" && !Array.isArray(row.data)) {
    const data = row.data as Record<string, unknown>;
    if (Array.isArray(data.roster)) return data.roster;
  }
  return [];
}
export function lineupFromRoster(
  game: Discipline,
  teamRawId: string,
  body: unknown,
  obtainedAt: string,
): Lineup | null {
  const observed = utc(obtainedAt);
  const members = rosterEntries(body).flatMap((entry) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return [];
    const row = entry as Record<string, unknown>;
    if (row.isActive === false) return [];
    if (
      typeof row.status === "string" &&
      !["current", "active"].includes(row.status.toLowerCase())
    )
      return [];
    const leave = optionalTime(row.leaveDate ?? row.toAt ?? row.effectiveTo);
    if (leave && leave <= observed) return [];
    const nested =
      row.player && typeof row.player === "object" && !Array.isArray(row.player)
        ? (row.player as Record<string, unknown>)
        : null;
    const raw = row.playerId ?? row.player_id ?? row.lolPlayerId ?? nested?.id;
    if (raw == null) return [];
    try {
      return [
        {
          id: citoId(game, raw),
          name: text(
            row.playerNickname ??
              row.alias ??
              row.handle ??
              row.nick ??
              nested?.nickname ??
              row.playerName ??
              nested?.name ??
              row.name,
          ),
          starter: row.isStarter === true,
          join: optionalTime(row.joinDate ?? row.join_date ?? row.fromAt),
          leave,
        },
      ];
    } catch {
      return [];
    }
  });
  const starters = members.filter((member) => member.starter);
  const chosen = starters.length === 5 ? starters : members;
  if (!chosen.length || new Set(chosen.map((member) => member.id)).size !== chosen.length)
    return null;
  const joins = chosen.map((member) => member.join);
  const leaves = chosen.map((member) => member.leave);
  const dated = joins.every((join) => join);
  return {
    teamId: citoId(game, teamRawId),
    game,
    players: chosen.map(({ id, name }) => ({ id, name })),
    basis: dated ? "membership_interval" : "current_snapshot",
    effectiveFrom: dated ? joins.sort().at(-1)! : null,
    effectiveTo: leaves.every((leave) => leave) ? leaves.sort()[0] : null,
    evidence: `roster:${teamRawId}`,
  };
}
export function rosterPath(game: Discipline, team: string): string {
  if (!idPattern.test(team)) throw new Error("SCHEMA_ID");
  const id = encodeURIComponent(team);
  if (game === "cs2") return `/cs2/teams/${id}`;
  if (game === "dota2") return `/dota2/teams/${id}/roster`;
  if (game === "lol") return `/lol/teams/${id}/roster`;
  return `/valorant/teams/${id}`;
}
