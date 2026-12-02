import { utc, type Discipline } from "../../supabase/functions/_shared/data.ts";
import {
  lineupFromRoster,
  rosterPath,
  type Lineup,
} from "../../supabase/functions/_shared/cito.ts";
import { CitoHttpError, citoJson } from "./cito-client.ts";

export type RosterBundle = {
  schemaVersion: "cito-rosters-v1";
  game: Discipline;
  obtainedAt: string;
  partial: boolean;
  stop: string | null;
  requests: number;
  creditsRemaining: number | null;
  rosters: Lineup[];
  missing: { team: string; reason: string }[];
  notes: string[];
};
const notes = [
  "current_snapshot is the squad Cito lists now. It is not the lineup that played an old series.",
  "membership_interval uses the latest join date among the returned players and is still not a map appearance.",
  "These rows are not marked verified for series-elo-v2-pit-roster.",
];
export async function collectRosters(options: {
  game: Discipline;
  teams: string[];
  key: string;
  fetcher?: typeof fetch;
  obtainedAt?: string;
  maxRequests?: number;
}): Promise<RosterBundle> {
  const teams = [...new Set(options.teams)];
  const maxRequests = options.maxRequests ?? 10;
  if (
    !teams.length ||
    teams.length > 10 ||
    !Number.isInteger(maxRequests) ||
    maxRequests < 1 ||
    maxRequests > 20
  )
    throw new Error("LIMIT");
  const obtainedAt = utc(options.obtainedAt ?? new Date().toISOString());
  const fetcher = options.fetcher ?? fetch;
  let requests = 0,
    creditsRemaining: number | null = null,
    stop: string | null = null,
    partial = false;
  const rosters: Lineup[] = [];
  const missing: { team: string; reason: string }[] = [];
  for (const team of teams) {
    if (stop) {
      missing.push({ team, reason: stop });
      partial = true;
      continue;
    }
    if (requests >= maxRequests) {
      missing.push({ team, reason: "REQUEST_CAP" });
      partial = true;
      stop = "REQUEST_CAP";
      continue;
    }
    requests++;
    try {
      const result = await citoJson(rosterPath(options.game, team), options.key, fetcher);
      creditsRemaining = result.creditsRemaining ?? creditsRemaining;
      const lineup = lineupFromRoster(options.game, team, result.body, obtainedAt);
      if (lineup) rosters.push(lineup);
      else {
        missing.push({ team, reason: "ROSTER_EMPTY" });
        partial = true;
      }
    } catch (error) {
      if (!(error instanceof CitoHttpError)) throw error;
      if (error.code === "CITO_NOT_FOUND") {
        missing.push({ team, reason: "CITO_NOT_FOUND" });
        partial = true;
        continue;
      }
      missing.push({ team, reason: error.code });
      partial = true;
      stop = error.code;
    }
  }
  return {
    schemaVersion: "cito-rosters-v1",
    game: options.game,
    obtainedAt,
    partial,
    stop,
    requests,
    creditsRemaining,
    rosters,
    missing,
    notes: [...notes],
  };
}
