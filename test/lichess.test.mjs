// Run with: node test/lichess.test.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const { load, loadProfiles, toGame, rankByRating, perfLabel } = createRequire(import.meta.url)('../assets/lichess.js');

const raw = (id, w, b, winner, extra = {}) => ({
  id, rated: true, variant: 'standard', speed: 'blitz', perf: 'blitz', status: 'resign',
  createdAt: 1790000000000, lastMoveAt: 1790000300000,
  players: { white: { user: { name: w }, rating: 1500 }, black: { user: { name: b }, rating: 1600 } },
  ...(winner ? { winner } : {}),
  ...extra,
});
const set = new Set(['alice', 'bob', 'carol']);

// --- toGame
assert.equal(toGame(raw('a1', 'Alice', 'bob', 'white'), set).result, '1-0');
assert.equal(toGame(raw('a2', 'Alice', 'bob', 'black'), set).result, '0-1');
assert.equal(toGame(raw('a3', 'Alice', 'bob', null, { status: 'draw' }), set).result, '1/2-1/2');
assert.equal(toGame(raw('a4', 'Alice', 'bob', 'white'), set).endTime, 1790000300);
assert.equal(toGame(raw('a5', 'Alice', 'bob', 'white', { perf: 'chess960', variant: 'chess960' }), set).type, 'chess960');
assert.equal(toGame(raw('a6', 'Alice', 'stranger', 'white'), set), null, 'non-member');
assert.equal(toGame(raw('a7', 'Alice', 'bob', null, { status: 'aborted' }), set), null, 'aborted');
assert.equal(toGame(raw('a8', 'Alice', 'bob', null, { status: 'started' }), set), null, 'still in progress');
assert.equal(toGame({ ...raw('a9', 'Alice', 'bob', 'white'), players: { white: { aiLevel: 3 }, black: { user: { name: 'bob' } } } }, set), null, 'computer opponent');
assert.equal(toGame(raw('x/y', 'Alice', 'bob', 'white'), set).url, 'https://lichess.org/x%2Fy', 'id is escaped in the link');

// --- load: one request per pair of members, one at a time
const calls = [];
let inFlight = 0;
let maxInFlight = 0;
const ndjson = (...games) => games.map((g) => JSON.stringify(g)).join('\n') + '\n';
const data = {
  'alice|bob': ndjson(raw('G1', 'alice', 'bob', 'white'), raw('G2', 'bob', 'alice', null, { status: 'draw', speed: 'rapid', perf: 'rapid' })),
  'alice|carol': ndjson(raw('G3', 'carol', 'alice', 'black'), 'not json'),
  'bob|carol': ndjson(raw('G1', 'alice', 'bob', 'white')), // same game id seen again
};
const fetchText = async (url) => {
  calls.push(url);
  inFlight++;
  maxInFlight = Math.max(maxInFlight, inFlight);
  await new Promise((r) => setTimeout(r, 2));
  inFlight--;
  const u = new URL(url);
  const a = decodeURIComponent(u.pathname.split('/').pop());
  const key = `${a}|${u.searchParams.get('vs')}`;
  assert.equal(u.searchParams.get('moves'), 'false');
  if (!(key in data)) throw Object.assign(new Error('x'), { status: 404 });
  return data[key];
};
let updates = 0;
const res = await load({ members: ['Alice', 'Bob', 'Carol', 'alice'], fetchText, onUpdate: () => updates++ });
assert.equal(calls.length, 3, '3 members -> 3 pairs, duplicates ignored');
assert.equal(maxInFlight, 1, 'one request at a time');
assert.deepEqual(res.games.map((g) => g.url.split('/').pop()).sort(), ['G1', 'G2', 'G3']);
assert.equal(res.failed, 0);
assert.ok(updates >= 4);

// one member only: nothing to ask
calls.length = 0;
assert.equal((await load({ members: ['alice'], fetchText })).games.length, 0);
assert.equal(calls.length, 0);

// 429: waits and retries once; other errors are counted
let n = 0;
const limited = async () => {
  if (n++ === 0) throw Object.assign(new Error('x'), { status: 429 });
  return ndjson(raw('R1', 'alice', 'bob', 'white'));
};
const r2 = await load({ members: ['alice', 'bob'], fetchText: limited, retryMs: 1 });
assert.equal(r2.games.length, 1);
assert.equal(r2.failed, 0);
const broken = async () => { throw Object.assign(new Error('x'), { status: 500 }); };
assert.equal((await load({ members: ['alice', 'bob'], fetchText: broken })).failed, 1);

// --- profiles and ranking
const profiles = await loadProfiles({
  members: ['alice', 'bob', 'dave'],
  fetchJson: async (u) => {
    if (u.endsWith('/dave')) throw new Error('x');
    return u.endsWith('/alice')
      ? { perfs: { blitz: { rating: 1693, games: 1 }, rapid: { rating: 1500, games: 0 } } }
      : { perfs: { blitz: { rating: 1400, games: 12 } } };
  },
});
assert.deepEqual([...profiles.keys()].sort(), ['alice', 'bob']);
const members = [
  { key: 'alice', handle: 'Alice', membership: 'full' },
  { key: 'bob', handle: 'Bob', membership: 'extended' },
  { key: 'dave', handle: 'Dave', membership: 'full' },
];
const g = res.games;
let rank = rankByRating('blitz', g, members, profiles);
assert.deepEqual(rank.map((p) => [p.handle, p.rating, p.rank, p.source]), [['Alice', 1693, 1, 'profile'], ['Bob', 1400, null, 'profile']]);
rank = rankByRating('rapid', g, members, profiles);
assert.deepEqual(rank.map((p) => [p.handle, p.source]), [['Bob', 'game'], ['Alice', 'game']].sort(), 'no rated rapid games on the profile -> latest club game');
assert.deepEqual(rankByRating('bullet', g, members, profiles), [], 'nobody has a bullet rating');

assert.equal(perfLabel('kingOfTheHill'), 'King of the Hill');
assert.equal(perfLabel('blitz'), 'Blitz');

console.log('lichess: all tests passed');
