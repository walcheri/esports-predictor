import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { disciplines } from "../supabase/functions/_shared/cito.ts";
import type { Discipline } from "../supabase/functions/_shared/data.ts";
import { collectRosters } from "./lib/cito-sync.ts";
import { localDir, writeNew } from "./lib/local.ts";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    out: { type: "string" },
    game: { type: "string" },
    team: { type: "string", multiple: true },
    "max-requests": { type: "string", default: "10" },
  },
});
const teams = values.team ?? [];
if (
  positionals.length !== 1 ||
  positionals[0] !== "rosters" ||
  !values.out ||
  !values.game ||
  !teams.length
) {
  console.error(
    "Usage: npm run cito -- rosters --game cs2|dota2|lol|valorant --team SLUG --out .local/rosters-01",
  );
  process.exit(1);
}
if (!disciplines.includes(values.game as Discipline)) {
  console.error("GAME");
  process.exit(1);
}
if (!/^\d+$/.test(values["max-requests"] ?? "")) {
  console.error("LIMIT");
  process.exit(1);
}
function keyFromFile() {
  if (process.env.CITO_API_KEY) return process.env.CITO_API_KEY;
  if (!existsSync(".env")) return "";
  for (const line of readFileSync(".env", "utf8").split("\n")) {
    if (line.startsWith("CITO_API_KEY=")) return line.slice("CITO_API_KEY=".length).trim();
  }
  return "";
}
const key = keyFromFile();
if (!key) {
  console.error("PROVIDER_NOT_CONFIGURED");
  process.exit(1);
}
const dir = localDir(values.out);
if (readdirSync(dir).length) throw new Error("FRESH_OUTPUT_REQUIRED");
const bundle = await collectRosters({
  game: values.game as Discipline,
  teams,
  key,
  maxRequests: Number(values["max-requests"]),
});
writeNew(join(dir, "rosters.json"), bundle);
const summary = {
  schemaVersion: bundle.schemaVersion,
  game: bundle.game,
  requests: bundle.requests,
  creditsRemaining: bundle.creditsRemaining,
  rosters: bundle.rosters.map((roster) => ({
    teamId: roster.teamId,
    basis: roster.basis,
    players: roster.players.map((player) => player.name ?? player.id),
  })),
  missing: bundle.missing,
  partial: bundle.partial,
  stop: bundle.stop,
};
writeNew(join(dir, "summary.json"), summary);
console.log(JSON.stringify(summary));
if (bundle.stop === "CITO_DENIED" || bundle.stop === "PROVIDER_NOT_CONFIGURED")
  process.exit(1);
if (bundle.partial) process.exit(2);
