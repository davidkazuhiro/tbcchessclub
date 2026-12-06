// Pure helpers for game analysis (no DOM), shared by the page and the tests.
//
//  - parseInfo: reads a UCI "info ..." line from the engine.
//  - Scores are kept from White's point of view; a forced mate is a very large value.
//  - winPercent / moveAccuracy / classify use the same formulas and thresholds as Lichess:
//    a move is judged by how many win-chance percentage points it gives away.
//    The accuracy shown for a player is the plain mean of their move accuracies, which is simpler
//    than Lichess's own weighting, so the two numbers will not match exactly.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TBCAnalysis = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const MATE = 100000;

  // "info depth 12 seldepth 18 multipv 1 score cp 31 nodes ... pv e2e4 e7e5" -> object, or null.
  function parseInfo(line) {
    if (typeof line !== 'string' || !/^info\b/.test(line)) return null;
    const score = /\bscore (cp|mate) (-?\d+)/.exec(line);
    if (!score) return null;
    if (/\b(lowerbound|upperbound)\b/.test(line)) return null;
    const depth = /\bdepth (\d+)/.exec(line);
    const pv = /\bpv (.+)$/.exec(line);
    return {
      depth: depth ? Number(depth[1]) : 0,
      kind: score[1],
      value: Number(score[2]),
      pv: pv ? pv[1].trim().split(/\s+/) : [],
    };
  }

  // Score from the side to move's point of view -> centipawns from White's point of view.
  // A mate in n is MATE - n (so a quicker mate is a bigger number).
  function toWhiteCp(kind, value, turn) {
    let cp;
    if (kind === 'mate') cp = value === 0 ? -MATE : Math.sign(value) * (MATE - Math.abs(value));
    else cp = value;
    return turn === 'black' ? -cp : cp;
  }

  // Win chance for White (0-100) from a centipawn score (Lichess's curve).
  function winPercent(cp) {
    const c = Math.max(-1000, Math.min(1000, cp));
    return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * c)) - 1);
  }

  // Accuracy (0-100) of one move, given the mover's win chance before and after it.
  function moveAccuracy(before, after) {
    const a = 103.1668 * Math.exp(-0.04354 * (before - after)) - 3.1669;
    return Math.max(0, Math.min(100, a + 1));
  }

  // 'blunder' | 'mistake' | 'inaccuracy' | null for a loss in win chance (percentage points).
  function classify(loss) {
    if (loss >= 30) return 'blunder';
    if (loss >= 20) return 'mistake';
    if (loss >= 10) return 'inaccuracy';
    return null;
  }

  // evals[i] = White-POV centipawns of the position after i plies (evals[0] = start).
  // Returns one entry per ply (1-based ply = index + 1) and a summary per colour.
  function review(evals) {
    const moves = [];
    const sums = { white: { n: 0, acc: 0 }, black: { n: 0, acc: 0 } };
    const counts = {
      white: { inaccuracy: 0, mistake: 0, blunder: 0 },
      black: { inaccuracy: 0, mistake: 0, blunder: 0 },
    };
    for (let i = 1; i < evals.length; i++) {
      const color = i % 2 === 1 ? 'white' : 'black';
      const sign = color === 'white' ? 1 : -1;
      const before = color === 'white' ? winPercent(evals[i - 1]) : 100 - winPercent(evals[i - 1]);
      const after = color === 'white' ? winPercent(evals[i]) : 100 - winPercent(evals[i]);
      const loss = Math.max(0, before - after);
      const label = classify(loss);
      const accuracy = moveAccuracy(before, after);
      moves.push({ ply: i, color, loss, label, accuracy, cpChange: sign * (evals[i] - evals[i - 1]) });
      sums[color].n += 1;
      sums[color].acc += accuracy;
      if (label) counts[color][label] += 1;
    }
    const side = (c) => ({
      accuracy: sums[c].n ? sums[c].acc / sums[c].n : null,
      ...counts[c],
    });
    return { moves, white: side('white'), black: side('black') };
  }

  // "+0.35", "-1.20", "M3" / "-M3" for display.
  function formatEval(cp) {
    if (Math.abs(cp) >= MATE - 1000) {
      const n = MATE - Math.abs(cp);
      return `${cp < 0 ? '-' : ''}M${n}`;
    }
    const v = cp / 100;
    return `${v > 0 ? '+' : ''}${v.toFixed(2)}`;
  }

  return { MATE, parseInfo, toWhiteCp, winPercent, moveAccuracy, classify, review, formatEval };
});
