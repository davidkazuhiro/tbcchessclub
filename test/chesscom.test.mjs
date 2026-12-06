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
