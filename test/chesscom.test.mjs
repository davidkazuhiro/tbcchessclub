// Run with: node test/chesscom.test.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const { load, toGame } = createRequire(import.meta.url)('../assets/chesscom.js');

const g = (url, w, b, wres, bres, extra = {}) => ({
  url,
  end_time: 1765000000,
  rated: true,
  time_class: 'blitz',
  rules: 'chess',
  time_control: '300',
  white: { username: w, rating: 1200, result: wres },
  black: { username: b, rating: 1250, result: bres },
  ...extra,
});

const members = ['alice', 'Bob', 'carol'];
const memberSet = new Set(members.map((m) => m.toLowerCase()));

// --- toGame
assert.equal(toGame(g('u1', 'Alice', 'bob', 'win', 'resigned'), memberSet).result, '1-0');
assert.equal(toGame(g('u2', 'alice', 'BOB', 'timeout', 'win'), memberSet).result, '0-1');
assert.equal(toGame(g('u3', 'alice', 'bob', 'agreed', 'agreed'), memberSet).result, '1/2-1/2');
assert.equal(toGame(g('u4', 'alice', 'stranger', 'win', 'resigned'), memberSet), null, 'non-member');
assert.equal(toGame(g('u5', 'alice', 'alice', 'win', 'resigned'), memberSet), null, 'same account');
assert.equal(toGame(g('u6', 'alice', 'bob', 'win', 'x', { rules: 'chess960' }), memberSet).type, 'chess960');
assert.equal(toGame(g('u7', 'alice', 'bob', 'win', 'x', { time_class: 'daily' }), memberSet).type, 'daily');

// --- load, with a fake API
const API = 'https://api.chess.com/pub/player/';
const calls = [];
const month = {
  [`${API}alice/games/2026/11`]: [g('G1', 'alice', 'bob', 'win', 'resigned'), g('X', 'alice', 'zed', 'win', 'x')],
  [`${API}alice/games/2026/12`]: [g('G2', 'carol', 'alice', 'checkmated', 'win', { time_class: 'rapid' })],
  [`${API}bob/games/2026/11`]: [g('G1', 'alice', 'bob', 'win', 'resigned')], // same game, other side
  [`${API}bob/games/2025/01`]: [g('OLD', 'bob', 'carol', 'win', 'x')],
  [`${API}carol/games/2026/12`]: [g('G2', 'carol', 'alice', 'checkmated', 'win', { time_class: 'rapid' })],
};
const archives = {
  [`${API}alice/games/archives`]: ['2026/11', '2026/12'],
  [`${API}bob/games/archives`]: ['2025/01', '2026/11'],
  [`${API}carol/games/archives`]: ['2026/12'],
};
const fetchJson = async (url) => {
  calls.push(url);
  if (archives[url]) return { archives: archives[url].map((m) => `${API}${url.split('/')[5]}/games/${m}`) };
  if (month[url]) return { games: month[url] };
  const e = new Error('nope');
  e.status = 404;
  throw e;
};
const store = new Map();
const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
const now = () => new Date('2026-12-06T00:00:00Z');

let updates = 0;
const first = await load({
  members, since: '2026-01', fetchJson, storage, now, onUpdate: () => updates++,
});
assert.deepEqual(first.games.map((x) => x.url).sort(), ['G1', 'G2'], 'members only, deduped, respects since');
assert.equal(first.failed, 0);
assert.ok(updates > 0);
assert.ok(!calls.some((u) => u.endsWith('2025/01')), '2025 month skipped by since');

// second load: the final month (2026-11) comes from cache, the current month (2026-12) is fetched again
calls.length = 0;
const second = await load({ members, since: '2026-01', fetchJson, storage, now });
assert.deepEqual(second.games.map((x) => x.url).sort(), ['G1', 'G2']);
assert.ok(!calls.some((u) => u.endsWith('/2026/11')), 'finished month served from cache');
assert.ok(calls.some((u) => u.endsWith('/2026/12')), 'current month refetched');

// a changed member list invalidates the cache
calls.length = 0;
await load({ members: [...members, 'dave'], since: '2026-01', fetchJson, storage, now });
assert.ok(calls.some((u) => u.endsWith('alice/games/2026/11')), 'cache ignored after member change');

// unknown account (404) is skipped, other errors are counted
const flaky = async (url) => {
  if (url.includes('/dave/')) { const e = new Error('x'); e.status = 404; throw e; }
  if (url.includes('/carol/games/2026/12')) { const e = new Error('x'); e.status = 500; throw e; }
  return fetchJson(url);
};
const third = await load({ members: [...members, 'dave'], since: '2026-01', fetchJson: flaky, now });
assert.equal(third.failed, 1, 'only the 500 counts as a failure');
assert.ok(third.games.some((x) => x.url === 'G2'), 'game still found via the other player');

// refuses to follow archive links that point to another host
const evil = async (url) =>
  url.endsWith('/archives') ? { archives: ['https://evil.example/pub/player/alice/games/2026/11'] } : { games: [] };
const guarded = await load({ members: ['alice', 'bob'], fetchJson: evil, now });
assert.equal(guarded.failed, 2, 'off-host archive URLs are rejected');

console.log('chesscom loader: all tests passed');

// --- ranking by chess.com's own ratings
const { rankByRating, loadStats } = createRequire(import.meta.url)('../assets/chesscom.js');
const rg = (type, w, b, result, wr, br, t) => ({ type, white: w, black: b, result, whiteRating: wr, blackRating: br, endTime: t });
const mem = [
  { key: 'alice', handle: 'alice', membership: 'full' },
  { key: 'bob', handle: 'Bob', membership: 'full' },
  { key: 'carol', handle: 'carol', membership: 'extended' },
  { key: 'dave', handle: 'dave', membership: 'full' },
];
const stats = new Map([
  ['alice', { chess_rapid: { last: { rating: 900 } } }],
  ['bob', { chess_rapid: { last: { rating: 1000 } } }],
  ['carol', { chess_rapid: { last: { rating: 1100 } } }],
]);
const games = [
  rg('rapid', 'alice', 'Bob', '1-0', 850, 1010, 1),
  rg('rapid', 'Bob', 'alice', '1/2-1/2', 1005, 860, 2),
  rg('chess960', 'alice', 'dave', '0-1', 700, 650, 3),
  rg('chess960', 'dave', 'alice', '0-1', 655, 705, 4),
];
let rank = rankByRating('rapid', games, mem, stats);
assert.deepEqual(rank.map((p) => [p.handle, p.rating, p.rank]), [['carol', 1100, null], ['Bob', 1000, 1], ['alice', 900, 2]],
  'uses the current chess.com rating; extended member listed without a rank; dave has no rapid rating');
assert.equal(rank.find((p) => p.handle === 'alice').source, 'profile');
assert.deepEqual(
  (({ games, wins, draws, losses }) => [games, wins, draws, losses])(rank.find((p) => p.handle === 'alice')),
  [2, 1, 1, 0], 'club record counts games between members only');
assert.equal(rank.find((p) => p.handle === 'carol').games, 0, 'rated but no club games is still listed');

// no /stats entry for the type (variants): latest rating from a club game of that type
rank = rankByRating('chess960', games, mem, stats);
assert.deepEqual(rank.map((p) => [p.handle, p.rating, p.source]), [['alice', 705, 'game'], ['dave', 655, 'game']]);
// /stats unavailable altogether: same fallback, never a calculated number
rank = rankByRating('rapid', games, mem, new Map());
assert.deepEqual(rank.map((p) => [p.handle, p.rating]), [['Bob', 1005], ['alice', 860]]);

// loadStats leaves out failed players
const st = await loadStats({
  members: ['alice', 'bob'],
  fetchJson: async (u) => { if (u.includes('/bob/')) throw new Error('x'); return { chess_rapid: { last: { rating: 1 } } }; },
});
assert.deepEqual([...st.keys()], ['alice']);
console.log('chesscom ranking: all tests passed');
