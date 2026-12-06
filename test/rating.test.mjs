// Run with: node test/rating.test.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const { computeRatings } = createRequire(import.meta.url)('../assets/rating.js');

const players = {
  alice: { membership: 'full' },
  bob: { membership: 'full' },
  carol: { membership: 'extended' },
  dave: { membership: 'full' },
};
const row = (list, h) => list.find((p) => p.handle.toLowerCase() === h);

// A win between two new players is worth K/2 = 20 points.
let list = computeRatings([{ white: 'alice', black: 'bob', result: '1-0' }], players);
assert.equal(row(list, 'alice').rating, 1520);
assert.equal(row(list, 'bob').rating, 1480);

// A draw between equals changes nothing.
list = computeRatings([{ white: 'alice', black: 'bob', result: '1/2-1/2' }], players);
assert.equal(row(list, 'alice').rating, 1500);

// Annotation records the rating before each game, and the change.
const games = [
  { white: 'alice', black: 'bob', result: '1-0' },
  { white: 'bob', black: 'alice', result: '0-1' },
];
computeRatings(games, players, { annotate: true });
assert.equal(games[0].whiteBefore, 1500);
assert.equal(games[0].whiteDelta, 20);
assert.equal(games[1].blackBefore, 1520);
assert.ok(games[1].blackDelta > 0 && games[1].blackDelta < 20, 'beating an equal-or-weaker opponent pays less');

// Only players who have played are listed. Full members are ranked; extended members are not,
// and do not use up a rank.
list = computeRatings(
  [
    { white: 'carol', black: 'alice', result: '1-0' },
    { white: 'bob', black: 'alice', result: '1/2-1/2' },
  ],
  players,
);
assert.deepEqual(list.map((p) => p.handle), ['carol', 'bob', 'alice']);
assert.deepEqual(list.map((p) => p.rank), [null, 1, 2]);
assert.ok(!row(list, 'dave'), 'no games, not listed');

// Opponents outside the member list count for the rating but are not listed.
list = computeRatings([{ white: 'alice', black: 'stranger', result: '1-0' }], players);
assert.deepEqual(list.map((p) => p.handle), ['alice']);
assert.equal(list[0].rating, 1520);

// K drops from 40 to 20 after a player's 30th game.
const many = Array.from({ length: 31 }, (_, i) => ({ white: 'alice', black: i % 2 ? 'bob' : 'carol', result: '1/2-1/2' }));
many.push({ white: 'alice', black: 'bob', result: '1-0' });
many.push({ white: 'dave', black: 'bob', result: '1-0' });
const k = [];
computeRatings(many, players, { annotate: true });
k.push(many[31].whiteDelta); // alice's 32nd game: K = 20
k.push(many[32].whiteDelta); // dave's first game: K = 40
assert.ok(k[0] < k[1], `veteran K (${k[0]}) should be smaller than new-player K (${k[1]})`);

// Rating pools are independent: the same games in two calls do not affect each other.
const a = computeRatings([{ white: 'alice', black: 'bob', result: '1-0' }], players);
const b = computeRatings([{ white: 'bob', black: 'alice', result: '1-0' }], players);
assert.equal(row(a, 'alice').rating, 1520);
assert.equal(row(b, 'alice').rating, 1480);

// listAllFull: unplayed full members appear at the bottom on 1500 with no rank
list = computeRatings([{ white: 'alice', black: 'carol', result: '1-0' }], players, { listAllFull: true });
assert.deepEqual(list.map((p) => [p.handle, p.rating, p.rank, p.games]), [
  ['alice', 1520, 1, 1], ['bob', 1500, null, 0], ['dave', 1500, null, 0], ['carol', 1480, null, 1],
].sort((x, y) => (y[3] > 0) - (x[3] > 0) || y[1] - x[1] || x[0].localeCompare(y[0])));
assert.ok(!row(computeRatings([], players, { listAllFull: true }), 'carol'), 'extended members only once played');

console.log('rating: all tests passed');
