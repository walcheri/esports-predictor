const ORIGIN = 'https://api.citoapi.com';

export type Discipline = 'cs2' | 'dota2' | 'lol' | 'valorant';

export type CitoPlayer = {
  name: string;
  role: string;
  image: string;
  source: 'cito';
  rating?: number;
};

type TeamHit = {
  id: string;
  name: string;
  slug: string;
  tag: string;
  rank: number | null;
  roster: unknown;
};

const DROPPED_WORDS = new Set(['esports', 'gaming', 'team', 'club']);
const SIDE_SQUAD = /\b(academy|youth|junior|javelins|ares|oya|nxt|female)\b/i;
const STAFF_ROLE = /^(coach|analyst|manager|staff|assistant coach|head coach|performance coach)$/i;
const BENCH_ROLE = /^(sub|substitute|bench|inactive|benched)$/i;
const ROLE_LABELS: Record<string, string> = {
  awper: 'AWPer',
  entry: 'Entry',
  rifler: 'Rifler',
  lurker: 'Lurker',
  igl: 'IGL',
  support: 'Support',
  bottom: 'ADC',
  adc: 'ADC',
  jungle: 'Jungle',
  middle: 'Mid',
  mid: 'Mid',
  top: 'Top',
  utility: 'Support',
};

/** Map a match game title onto a Cito discipline. */
export function disciplineFromGame(game: string): Discipline | null {
  const value = game.toLowerCase();
  if (value.includes('valorant') || value.includes('valo')) return 'valorant';
  if (value.includes('dota')) return 'dota2';
  if (value.includes('lol') || value.includes('league')) return 'lol';
  if (value.includes('counter') || value.includes('cs2') || value.includes('cs:go') || value.includes('csgo') || value.includes('cs ')) {
    return 'cs2';
  }
  return null;
}

function searchable(name: string): boolean {
  const value = name.trim().toLowerCase();
  if (value.length < 2) return false;
  return !(
    value === 'team 1' ||
    value === 'team 2' ||
    value === 'tbd' ||
    value === 'qualifier' ||
    value.includes('winner of') ||
    value.includes('loser of')
  );
}

function fold(value: string): string {
  return value.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
}

function compact(value: string): string {
  return fold(value).replace(/[^a-z0-9]+/g, '');
}

function loose(value: string): string {
  const parts = fold(value).split(/[^a-z0-9]+/).filter(Boolean);
  const kept = parts.filter((part) => !DROPPED_WORDS.has(part));
  return (kept.length ? kept : parts).join('');
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function record(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function rankOf(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function teamsFromSearch(game: Discipline, body: unknown): TeamHit[] {
  if (game === 'lol') {
    const results = Array.isArray(record(body)?.results) ? record(body)?.results as unknown[] : [];
    return results.flatMap((entry) => {
      const row = record(entry);
      if (!row || row.type !== 'team') return [];
      return [teamHit(row, text(row.slug) || text(row.id))];
    });
  }
  const data = record(record(body)?.data);
  const teams = Array.isArray(data?.teams) ? data.teams : [];
  return teams.flatMap((entry) => {
    const row = record(entry);
    if (!row) return [];
    const id = text(row.team_id) || text(row.id) || text(row.slug);
    return id ? [teamHit(row, id)] : [];
  });
}

function teamHit(row: Record<string, unknown>, id: string): TeamHit {
  return {
    id,
    name: text(row.name),
    slug: text(row.slug) || id,
    tag: text(row.teamTag) || text(row.tag),
    rank: rankOf(row.worldRanking) ?? rankOf(row.rank),
    roster: row.roster,
  };
}

/** Prefer the exact organization over academies and other side squads. */
export function pickTeam(query: string, teams: TeamHit[]): TeamHit | null {
  const exactKey = compact(query);
  const looseKey = loose(query);
  if (!exactKey) return null;
  const keys = (team: TeamHit) => [team.name, team.slug, team.tag].filter(Boolean);
  const exact = teams.filter((team) => keys(team).some((value) => compact(value) === exactKey));
  const matches = exact.length
    ? exact
    : teams.filter((team) => keys(team).some((value) => loose(value) === looseKey));
  if (!matches.length) return null;
  const allowsSide = SIDE_SQUAD.test(query);
  const main = allowsSide ? matches : matches.filter((team) => !SIDE_SQUAD.test(team.name));
  const pool = main.length ? main : matches;
  return pool.slice().sort((left, right) => {
    const leftRank = left.rank ?? 100000;
    const rightRank = right.rank ?? 100000;
    if (leftRank !== rightRank) return leftRank - rightRank;
    return left.name.length - right.name.length;
  })[0];
}

function rosterEntries(body: unknown): unknown[] {
  if (Array.isArray(body)) return body;
  const row = record(body);
  if (!row) return [];
  if (Array.isArray(row.roster)) return row.roster;
  if (Array.isArray(row.data)) return row.data;
  const data = record(row.data);
  if (!data) return [];
  if (Array.isArray(data.roster)) return data.roster;
  if (Array.isArray(data.players)) return data.players;
  return [];
}

function roleLabel(value: unknown): string {
  const role = text(value);
  if (!role) return 'Player';
  return ROLE_LABELS[role.toLowerCase()] || role;
}

function shortenedQuery(name: string): string | null {
  const parts = fold(name).split(/[^a-z0-9]+/).filter(Boolean);
  const kept = parts.filter((part) => !DROPPED_WORDS.has(part));
  const short = kept.join(" ");
  if (!short || short === fold(name).trim() || short.length < 2) return null;
  return short;
}

function departed(row: Record<string, unknown>, now: number): boolean {
  if (row.isActive === false) return true;
  const status = text(row.status).toLowerCase();
  if (status && !['current', 'active'].includes(status)) return true;
  const leave = text(row.leaveDate) || text(row.toAt) || text(row.effectiveTo);
  if (!leave) return false;
  const time = Date.parse(leave);
  return Number.isFinite(time) && time <= now;
}

/** Active players from a Cito roster payload. Coaches and substitutes stay off the lineup. */
export function playersFromRoster(body: unknown, now = Date.now()): CitoPlayer[] {
  const members = rosterEntries(body).flatMap((entry) => {
    const row = record(entry);
    if (!row) return [];
    const role = text(row.role) || text(row.position);
    if (STAFF_ROLE.test(role) || BENCH_ROLE.test(role)) return [];
    const active = !departed(row, now);
    const lastKnown = row.lastKnown === true;
    if (!active && !lastKnown) return [];
    const nested = record(row.player);
    const name = text(row.playerNickname)
      || text(row.alias)
      || text(row.handle)
      || text(nested?.currentIgn)
      || text(nested?.nickname)
      || text(nested?.name)
      || text(row.playerName)
      || text(row.name);
    if (!name) return [];
    const placeholder = row.playerImageIsPlaceholder === true || row.imageIsPlaceholder === true || nested?.imageIsPlaceholder === true;
    const image = placeholder
      ? ''
      : text(row.playerImageUrl) || text(row.imageUrl) || text(row.avatar_url) || text(nested?.imageUrl);
    const rating = typeof row.rating === "number" && Number.isFinite(row.rating) ? row.rating : undefined;
    return [{
      name,
      role: roleLabel(role),
      image,
      source: 'cito' as const,
      rating,
      starter: row.isStarter === true,
      active,
      lastKnown,
    }];
  });
  const activeMembers = members.filter((member) => member.active);
  const pool = activeMembers.length ? activeMembers : members.filter((member) => member.lastKnown);
  const starters = pool.filter((member) => member.starter);
  const chosen = starters.length >= 5 ? starters : pool;
  const seen = new Set<string>();
  return chosen.flatMap((member) => {
    const key = member.name.toLowerCase();
    if (seen.has(key)) return [];
    seen.add(key);
    const player: CitoPlayer = { name: member.name, role: member.role, image: member.image, source: member.source };
    if (member.rating !== undefined) player.rating = member.rating;
    return [player];
  }).slice(0, 8);
}

function searchPath(game: Discipline, name: string): string {
  const query = encodeURIComponent(name);
  if (game === 'cs2') return `/cs2/search?q=${query}`;
  if (game === 'dota2') return `/dota2/search?q=${query}`;
  if (game === 'lol') return `/lol/search?q=${query}`;
  return `/valorant/teams?q=${query}`;
}

function rosterPath(game: Discipline, team: TeamHit): string | null {
  const id = team.slug || team.id;
  if (!/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/.test(id)) return null;
  const encoded = encodeURIComponent(id);
  if (game === 'cs2') return `/cs2/teams/${encoded}/roster`;
  if (game === 'dota2') return `/dota2/teams/${encoded}/roster`;
  if (game === 'lol') return `/lol/teams/${encoded}/roster`;
  return `/valorant/teams/${encoded}`;
}

async function citoGet(path: string, apiKey: string, fetcher: typeof fetch): Promise<unknown | null> {
  const url = new URL(`/api/v1${path}`, ORIGIN);
  if (url.origin !== ORIGIN || !url.pathname.startsWith('/api/v1/')) return null;
  try {
    const response = await fetcher(url, {
      headers: { 'x-api-key': apiKey, accept: 'application/json' },
      signal: AbortSignal.timeout(12_000),
    });
    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  }
}

async function rosterForTeam(
  game: Discipline,
  name: string,
  apiKey: string,
  fetcher: typeof fetch,
): Promise<CitoPlayer[]> {
  if (!searchable(name)) return [];
  const queries = [name.trim()];
  const shorter = shortenedQuery(name);
  if (shorter) queries.push(shorter);
  let team: TeamHit | null = null;
  for (const query of queries) {
    const search = await citoGet(searchPath(game, query), apiKey, fetcher);
    team = search ? pickTeam(name, teamsFromSearch(game, search)) : null;
    if (team) break;
  }
  if (!team) return [];
  if (Array.isArray(team.roster) && team.roster.length) return playersFromRoster(team.roster);
  const path = rosterPath(game, team);
  if (!path) return [];
  const roster = await citoGet(path, apiKey, fetcher);
  return roster ? playersFromRoster(roster) : [];
}

/** Current Cito lineups for both teams. A miss returns an empty list for that side. */
export async function fetchCitoRosters(
  gameName: string,
  team1Name: string,
  team2Name: string,
  apiKey: string,
  fetcher: typeof fetch = fetch,
): Promise<{ team1: CitoPlayer[]; team2: CitoPlayer[] }> {
  const game = disciplineFromGame(gameName);
  if (!game || !apiKey) return { team1: [], team2: [] };
  const [team1, team2] = await Promise.all([
    rosterForTeam(game, team1Name, apiKey, fetcher),
    rosterForTeam(game, team2Name, apiKey, fetcher),
  ]);
  return { team1, team2 };
}
