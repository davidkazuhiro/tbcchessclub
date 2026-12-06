// Run with: node test/sync.test.mjs
import assert from 'node:assert/strict';
import http from 'node:http';
import { execFile } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const script = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../scripts/sync-chesscom.mjs');

const pgn = (w, b, res, link) =>
  `[Event "Live Chess"]\n[Site "Chess.com"]\n[Date "2026.10.30"]\n[White "${w}"]\n[Black "${b}"]\n[Result "${res}"]\n` +
  `[Link "${link}"]\n\n1. e4 e5 ${res}`;
const game = (link, w, b, wres, bres, extra = {}) => ({
  url: link, end_time: 1790000000, rated: true, time_class: 'blitz', rules: 'chess', time_control: '300',
  white: { username: w, rating: 1200, result: wres }, black: { username: b, rating: 1300, result: bres },
  pgn: pgn(w, b, wres === 'win' ? '1-0' : bres === 'win' ? '0-1' : '1/2-1/2', link), ...extra,
});

let failMonth = false;
const server = http.createServer((req, res) => {
  const send = (code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
  const u = req.url;
  if (u === '/pub/player/alice/games/archives' || u === '/pub/player/bob/games/archives') {
    const who = u.split('/')[3];
    return send(200, { archives: [
      `http://x/pub/player/${who}/games/2026/09`, `http://x/pub/player/${who}/games/2026/10`, `http://x/pub/player/${who}/games/2026/12`,
    ] });
  }
  if (u === '/pub/player/ghost/games/archives') return send(404, {});
  if (/\/games\/2026\/09$/.test(u)) return send(200, { games: [game('https://www.chess.com/game/live/1', 'alice', 'bob', 'win', 'resigned')] });
  if (/\/games\/2026\/10$/.test(u)) {
    if (failMonth) return send(500, {});
    return send(200, { games: [
      game('https://www.chess.com/game/live/2', 'bob', 'alice', 'agreed', 'agreed', { time_class: 'rapid' }),
      game('https://www.chess.com/game/live/3', 'alice', 'stranger', 'win', 'resigned'),
    ] });
  }
  send(200, { games: [game('https://www.chess.com/game/live/9', 'alice', 'bob', 'win', 'resigned')] }); // 2026/12: after --through
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}/`;

const root = mkdtempSync(path.join(tmpdir(), 'tbc-'));
writeFileSync(path.join(root, 'players.json'), JSON.stringify({
  alice: { accounts: { chesscom: 'alice' } },
  bob: { accounts: { chesscom: 'Bob' } },
  ghost: { accounts: { chesscom: 'ghost' } },
  guest: { accounts: { chesscom: null } },
}));
writeFileSync(path.join(root, 'config.json'), '{}');
// Async on purpose: this process also serves the mock API, so it must not block.
const run = () =>
  new Promise((resolve) =>
    execFile('node', [script, '--through', '2026-11'], {
      env: { ...process.env, TBC_ROOT: root, CHESSCOM_API_BASE: base, SYNC_DELAY_MS: '0', SYNC_RETRY_MS: '1' },
      encoding: 'utf8',
    }, (err, stdout, stderr) => resolve({ status: err ? err.code : 0, stdout, stderr })));

const ok = await run();
assert.equal(ok.status, 0, ok.stderr);
const dir = path.join(root, 'archive', 'chesscom');
assert.deepEqual(readdirSync(dir).sort(), ['2026-09.pgn', '2026-10.pgn', 'manifest.json']);
const oct = readFileSync(path.join(dir, '2026-10.pgn'), 'utf8');
assert.ok(oct.includes('[TimeClass "rapid"]') && oct.includes('[Rules "chess"]') && oct.includes('[EndUnix "1790000000"]'));
assert.ok(!oct.includes('stranger'), 'only games between members');
assert.equal((oct.match(/\[Link /g) || []).length, 1, 'one game, not duplicated by both players');
const manifest = JSON.parse(readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
assert.equal(manifest.through, '2026-11');
assert.equal(manifest.games, 2);
assert.ok(!readFileSync(path.join(dir, '2026-09.pgn'), 'utf8').includes('live/9'), 'months after --through are left to the live loader');

// a failing month must leave the existing archive untouched
failMonth = true;
const bad = await run();
assert.equal(bad.status, 1);
assert.ok(bad.stderr.includes('archive left unchanged'));
assert.ok(existsSync(path.join(dir, '2026-10.pgn')), 'old archive kept');

server.close();
console.log('chess.com sync: all tests passed');
