import assert from "node:assert/strict";
import { test } from "node:test";
import { lineupFromRoster, rosterPath } from "../supabase/functions/_shared/cito.ts";
import { citoJson } from "../scripts/lib/cito-client.ts";
import { citoUrl } from "../scripts/lib/cito-url.ts";
import { collectRosters } from "../scripts/lib/cito-sync.ts";

const at = "2026-12-03T00:00:00.000Z";
test("five dated starters become one membership interval", () => {
  const lineup = lineupFromRoster(
    "lol",
    "arctic-pandas-oy",
    {
      roster: [1, 2, 3, 4, 5].map((n) => ({
        lolPlayerId: `player-${n}`,
        playerName: `P${n}`,
        status: "current",
        isStarter: true,
        joinDate: `2026-11-0${n}T00:00:00.000Z`,
        leaveDate: null,
      })),
    },
    at,
  );
  assert.equal(lineup?.teamId, "cito:lol:arctic-pandas-oy");
  assert.equal(lineup?.basis, "membership_interval");
  assert.equal(lineup?.effectiveFrom, "2026-11-05T00:00:00.000Z");
  assert.equal(lineup?.players.length, 5);
});
test("a squad without join dates stays a current snapshot", () => {
  const lineup = lineupFromRoster(
    "cs2",
    "cs2-team-14162",
    {
      data: {
        roster: [1, 2, 3, 4, 5].map((n) => ({
          playerId: `cs2-player-${n}`,
          playerNickname: `P${n}`,
          isActive: true,
          fromAt: null,
        })),
      },
    },
    at,
  );
  assert.equal(lineup?.basis, "current_snapshot");
  assert.equal(lineup?.effectiveFrom, null);
  assert.equal(
    citoUrl(rosterPath("valorant", "val-team-427")).href,
    "https://api.citoapi.com/api/v1/valorant/teams/val-team-427",
  );
});
test("public nickname wins over the legal name", () => {
  const lineup = lineupFromRoster(
    "cs2",
    "cs2-team-1",
    {
      data: {
        roster: [
          {
            playerId: "cs2-player-1",
            playerNickname: "rafftu",
            playerName: "Kostadin Turbinov",
          },
        ],
      },
    },
    at,
  );
  assert.equal(lineup?.players[0]?.name, "rafftu");
});
test("nested player profiles keep the display name", () => {
  const lineup = lineupFromRoster(
    "dota2",
    "59142",
    {
      data: [
        { playerId: "1", isActive: true, player: { id: "1", name: "Alpha" } },
        { playerId: "2", isActive: true, player: { name: "Beta" } },
      ],
    },
    at,
  );
  assert.deepEqual(
    lineup?.players.map((player) => player.name),
    ["Alpha", "Beta"],
  );
});
test("departed and duplicate players do not become a usable squad", () => {
  assert.equal(
    lineupFromRoster(
      "lol",
      "alpha",
      {
        data: [
          {
            lolPlayerId: "player-1",
            playerName: "Old",
            status: "former",
            leaveDate: "2026-01-01T00:00:00.000Z",
          },
        ],
      },
      at,
    ),
    null,
  );
  assert.equal(
    lineupFromRoster(
      "dota2",
      "team-a",
      {
        data: [
          { playerId: "same", playerName: "A" },
          { playerId: "same", playerName: "A" },
        ],
      },
      at,
    ),
    null,
  );
});
test("roster routes stay on Cito and a missing team does not stop the next one", async () => {
  assert.throws(() => citoUrl("/cs2/../admin"));
  const seen: string[] = [];
  const fetcher: typeof fetch = async (input) => {
    const url = new URL(String(input));
    seen.push(url.pathname);
    if (url.pathname.endsWith("/missing"))
      return new Response("{}", { status: 404 });
    return new Response(
      JSON.stringify({
        data: { roster: [{ player_id: "val-player-1", handle: "A" }] },
      }),
      { status: 200, headers: { "x-cito-credits-remaining": "470" } },
    );
  };
  const bundle = await collectRosters({
    game: "valorant",
    teams: ["missing", "val-team-427"],
    key: "test-key",
    fetcher,
    obtainedAt: at,
  });
  assert.equal(bundle.partial, true);
  assert.deepEqual(bundle.missing, [{ team: "missing", reason: "CITO_NOT_FOUND" }]);
  assert.equal(bundle.rosters[0]?.basis, "current_snapshot");
  assert.equal(bundle.creditsRemaining, 470);
  assert.deepEqual(seen, [
    "/api/v1/valorant/teams/missing",
    "/api/v1/valorant/teams/val-team-427",
  ]);
});
test("quota stops later roster calls", async () => {
  let calls = 0;
  const fetcher: typeof fetch = async () => {
    calls++;
    return new Response("{}", { status: calls === 1 ? 503 : 429 });
  };
  await assert.rejects(
    () => citoJson("/cs2/teams/vitality", "test-key", fetcher),
    /CITO_QUOTA/,
  );
  assert.equal(calls, 2);
  calls = 0;
  const bundle = await collectRosters({
    game: "cs2",
    teams: ["alpha", "beta"],
    key: "test-key",
    fetcher: async () => new Response("{}", { status: 429 }),
    obtainedAt: at,
  });
  assert.equal(bundle.requests, 1);
  assert.equal(bundle.stop, "CITO_QUOTA");
  assert.equal(bundle.missing[1]?.reason, "CITO_QUOTA");
});
