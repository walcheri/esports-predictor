import { assert, assertEquals } from 'https://deno.land/std@0.168.0/testing/asserts.ts';
import { fetchCitoRosters, pickTeam, playersFromRoster, type CitoPlayer } from './cito.ts';

const teams = [
  { id: '1', name: 'Spirit Academy', slug: 'spirit-academy', tag: 'SA', rank: 40, roster: null },
  { id: '2', name: 'Spirit', slug: 'spirit', tag: 'TS', rank: 3, roster: null },
  { id: '3', name: 'FUT', slug: 'fut', tag: 'FUT', rank: 11, roster: null },
  { id: '4', name: 'BETBOOM', slug: 'betboom', tag: 'BB', rank: 7, roster: null },
  { id: '5', name: 'Liquid', slug: 'liquid', tag: 'TL', rank: 16, roster: null },
];

Deno.test('team names from the match page resolve to the main squad', () => {
  assertEquals(pickTeam('Spirit', teams)?.slug, 'spirit');
  assertEquals(pickTeam('FUT Esports', teams)?.slug, 'fut');
  assertEquals(pickTeam('BetBoom Team', teams)?.slug, 'betboom');
  assertEquals(pickTeam('Team Liquid', teams)?.slug, 'liquid');
  assertEquals(pickTeam('Team 1', teams), null);
});

Deno.test('lineups keep active players and drop coaches and substitutes', () => {
  const players = playersFromRoster({
    data: [
      { playerNickname: 'ZywOo', role: 'AWPer', isActive: true, playerImageUrl: 'https://example.test/zywoo.webp' },
      { playerNickname: 'XTQZZZ', role: 'coach', isActive: true },
      { playerNickname: 'ropz', role: 'rifler', isActive: true },
      { alias: 'Zellsis', handle: 'Zellsis', role: 'Sub' },
      { playerNickname: 'Old', isActive: false },
    ],
  });
  assertEquals(players.map((player) => player.name), ['ZywOo', 'ropz']);
  assertEquals(players[0].role, 'AWPer');
  assertEquals(players[0].image, 'https://example.test/zywoo.webp');
  assertEquals(players[0].source, 'cito');
});

Deno.test('five starters are preferred and a nested Dota name is kept', () => {
  const players = playersFromRoster({
    data: [
      { playerName: 'Peyz', role: 'BOTTOM', status: 'current', isStarter: true },
      { playerName: 'Oner', role: 'JUNGLE', status: 'current', isStarter: true },
      { playerName: 'Bench', role: 'MID', status: 'current', isStarter: false },
      { playerName: 'Faker', role: 'MID', status: 'current', isStarter: true },
      { playerName: 'Doran', role: 'TOP', status: 'current', isStarter: true },
      { playerName: 'Keria', role: 'UTILITY', status: 'current', isStarter: true },
      { player: { name: 'Yatoro' }, isActive: true },
    ],
  });
  assertEquals(players.map((player) => `${player.name}:${player.role}`), [
    'Peyz:ADC',
    'Oner:Jungle',
    'Faker:Mid',
    'Doran:Top',
    'Keria:Support',
  ]);
  assertEquals(playersFromRoster({ data: [{ player: { name: 'Yatoro' }, isActive: true }] }).map((player) => player.name), ['Yatoro']);
});

Deno.test('a Valorant search roster is used without a second request', async () => {
  const calls: string[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    calls.push(url.pathname + url.search);
    const headers = new Headers(init?.headers);
    assert(headers.get('x-api-key') === 'test-key');
    assert(!url.href.includes('test-key'));
    if (url.pathname.endsWith('/valorant/teams')) {
      return Response.json({
        data: {
          teams: [{
            team_id: 'val-team-2',
            name: 'Sentinels',
            slug: 'sentinels',
            roster: [
              { alias: 'johnqt', role: null },
              { alias: 'Zellsis', role: 'Sub' },
            ],
          }],
        },
      });
    }
    return Response.json({ data: [] }, { status: 404 });
  };
  const rosters = await fetchCitoRosters('Valorant', 'Sentinels', 'TBD', 'test-key', fetcher);
  assertEquals(rosters.team1.map((player: CitoPlayer) => player.name), ['johnqt']);
  assertEquals(rosters.team2, []);
  assertEquals(calls, ['/api/v1/valorant/teams?q=Sentinels']);
});

Deno.test('an inactive last-known Cito lineup is kept when nobody is active', () => {
  const players = playersFromRoster({
    data: [
      { playerNickname: 'AdrieN', role: 'rifler', isActive: false, lastKnown: true, rating: 1 },
      { playerNickname: 'Coach', role: 'coach', isActive: false, lastKnown: true },
      { playerNickname: 'Old', isActive: false },
    ],
  });
  assertEquals(players.map((player) => player.name), ['AdrieN']);
  assertEquals(players[0].rating, 1);
});

Deno.test('a generic team suffix is searched again', async () => {
  const calls: string[] = [];
  const fetcher: typeof fetch = async (input) => {
    const url = new URL(String(input));
    calls.push(url.pathname + url.search);
    if (url.search === '?q=LPH+Gaming' || url.search === '?q=LPH%20Gaming') {
      return Response.json({ data: { teams: [] } });
    }
    if (url.pathname.endsWith('/search')) {
      return Response.json({
        data: { teams: [{ id: 'cs2-team-13279', name: 'LPH', slug: 'lph' }] },
      });
    }
    return Response.json({
      data: [{ playerNickname: 'KAD1M', role: 'AWPer', isActive: true, rating: 1.1 }],
    });
  };
  const rosters = await fetchCitoRosters('Counter-Strike', 'LPH Gaming', 'Team 2', 'test-key', fetcher);
  assertEquals(rosters.team1.map((player: CitoPlayer) => player.name), ['KAD1M']);
  assertEquals(calls[0], '/api/v1/cs2/search?q=LPH%20Gaming');
  assertEquals(calls[1], '/api/v1/cs2/search?q=lph');
  assertEquals(calls[2], '/api/v1/cs2/teams/lph/roster');
});

Deno.test('CS2 search is followed by the team roster', async () => {
  const calls: string[] = [];
  const fetcher: typeof fetch = async (input) => {
    const url = new URL(String(input));
    calls.push(url.pathname);
    if (url.pathname.endsWith('/search')) {
      return Response.json({
        data: { teams: [{ id: 'cs2-team-1', name: 'G2', slug: 'g2', worldRanking: 12 }] },
      });
    }
    return Response.json({
      data: [{ playerNickname: 'SunPayus', role: 'AWPer', isActive: true }],
    });
  };
  const rosters = await fetchCitoRosters('Counter-Strike', 'G2', 'Team 2', 'test-key', fetcher);
  assertEquals(rosters.team1[0]?.name, 'SunPayus');
  assertEquals(calls, ['/api/v1/cs2/search', '/api/v1/cs2/teams/g2/roster']);
});
