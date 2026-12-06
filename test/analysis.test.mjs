// Run with: node test/analysis.test.mjs
// Unit tests for assets/analysis.js, plus a run of the vendored Stockfish engine to check that
// the parser understands the engine's real output.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const A = createRequire(import.meta.url)('../assets/analysis.js');

// parseInfo
assert.deepEqual(
  A.parseInfo('info depth 12 seldepth 18 multipv 1 score cp 31 nodes 5000 nps 100000 pv e2e4 e7e5 g1f3'),
  { depth: 12, kind: 'cp', value: 31, pv: ['e2e4', 'e7e5', 'g1f3'] },
);
assert.equal(A.parseInfo('info depth 5 score mate -3 pv a1a2').value, -3);
assert.equal(A.parseInfo('info depth 5 score cp 10 lowerbound pv a1a2'), null);
assert.equal(A.parseInfo('info string NNUE evaluation using nn.nnue'), null);
assert.equal(A.parseInfo('bestmove e2e4'), null);

// Scores are turned into White's point of view
assert.equal(A.toWhiteCp('cp', 50, 'white'), 50);
assert.equal(A.toWhiteCp('cp', 50, 'black'), -50);
assert.equal(A.toWhiteCp('mate', 2, 'white'), A.MATE - 2);
assert.equal(A.toWhiteCp('mate', 2, 'black'), -(A.MATE - 2));
assert.equal(A.toWhiteCp('mate', 0, 'white'), -A.MATE); // White to move and checkmated
assert.equal(A.toWhiteCp('mate', 0, 'black'), A.MATE);

// Win chance and move accuracy
assert.equal(Math.round(A.winPercent(0)), 50);
assert.ok(A.winPercent(300) > 70 && A.winPercent(300) < 80);
assert.ok(A.winPercent(-300) < 30);
assert.ok(A.moveAccuracy(50, 50) > 99);
assert.ok(A.moveAccuracy(80, 20) < 15);
assert.equal(A.classify(5), null);
assert.equal(A.classify(12), 'inaccuracy');
assert.equal(A.classify(25), 'mistake');
assert.equal(A.classify(45), 'blunder');

// review: White plays well, Black hangs the queen on ply 2 (eval swings to White), White converts.
let r = A.review([20, 25, 900, 910]);
assert.equal(r.moves.length, 3);
assert.equal(r.moves[1].color, 'black');
assert.equal(r.moves[1].label, 'blunder');
assert.equal(r.black.blunder, 1);
assert.equal(r.white.blunder, 0);
assert.ok(r.white.accuracy > 95);
assert.ok(r.black.accuracy < 50);
// An empty or one-position game has no moves and no accuracy
r = A.review([0]);
assert.equal(r.white.accuracy, null);

assert.equal(A.formatEval(35), '+0.35');
assert.equal(A.formatEval(-120), '-1.20');
assert.equal(A.formatEval(A.MATE - 3), 'M3');
assert.equal(A.formatEval(-(A.MATE - 3)), '-M3');

// The vendored engine speaks UCI over stdin/stdout in Node.
const enginePath = path.join(path.dirname(fileURLToPath(import.meta.url)), '../assets/vendor/stockfish/stockfish-19-lite-single.js');
const result = await new Promise((resolve, reject) => {
  const child = spawn(process.execPath, [enginePath], { stdio: ['pipe', 'pipe', 'inherit'] });
  const timer = setTimeout(() => { child.kill(); reject(new Error('engine timed out')); }, 60000);
  let buf = '';
  let best = null;
  let info = null;
  child.stdout.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (line === 'uciok') child.stdin.write('isready\n');
      else if (line === 'readyok') child.stdin.write('position startpos moves f2f3 e7e5 g2g4\ngo depth 8\n');
      const p = A.parseInfo(line);
      if (p && (!info || p.depth >= info.depth)) info = p;
      const bm = /^bestmove (\S+)/.exec(line);
      if (bm) { best = bm[1]; clearTimeout(timer); child.stdin.write('quit\n'); resolve({ best, info }); }
    }
  });
  child.on('error', reject);
  child.stdin.write('uci\n');
});
// Black can mate at once (the fool's mate): d8h4.
assert.equal(result.best, 'd8h4');
assert.equal(result.info.kind, 'mate');
assert.equal(result.info.value, 1);
console.log('analysis tests passed');
