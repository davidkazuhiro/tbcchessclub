// Stockfish analysis for the game viewer.
//
// The engine (Stockfish 19, lite, single-threaded WebAssembly) is loaded the first time someone
// presses "Analyse game" and runs in a Web Worker. Every position of the game is searched to a
// fixed depth; the page then shows an evaluation bar and the engine's best move for the position
// on the board, an evaluation graph, accuracy per player and the mistakes.
(function () {
  'use strict';
  const A = window.TBCAnalysis;
  const ENGINE_URL = 'assets/vendor/stockfish/stockfish-19-lite-single.js';
  const DEPTH = 13;
  const MOVETIME_MS = 1000; // upper bound per position, for slow phones

  // ---- Engine ----
  let enginePromise = null;

  function startEngine() {
    return new Promise((resolve, reject) => {
      let worker;
      try {
        worker = new Worker(ENGINE_URL);
      } catch (e) {
        reject(e);
        return;
      }
      let waiting = null; // { test(line), done() }
      let job = null;
      const fail = (err) => {
        enginePromise = null;
        if (job) job.reject(err);
        if (waiting) waiting.fail(err);
        job = waiting = null;
        reject(err);
        worker.terminate();
      };
      worker.onerror = (e) => fail(new Error(e.message || 'engine error'));
      worker.onmessage = (ev) => {
        const line = typeof ev.data === 'string' ? ev.data : String(ev.data);
        if (waiting && waiting.test(line)) {
          const w = waiting;
          waiting = null;
          w.done();
          return;
        }
        if (!job) return;
        const info = A.parseInfo(line);
        if (info && (!job.info || info.depth >= job.info.depth)) job.info = info;
        const bm = /^bestmove (\S+)/.exec(line);
        if (bm) {
          const j = job;
          job = null;
          j.resolve({ info: j.info, best: bm[1] === '(none)' || bm[1] === '0000' ? null : bm[1] });
        }
      };
      const send = (cmd) => worker.postMessage(cmd);
      const expect = (cmd, test) =>
        new Promise((res, rej) => {
          waiting = { test, done: res, fail: rej };
          send(cmd);
        });

      expect('uci', (l) => l === 'uciok')
        .then(() => {
          send('setoption name Hash value 16');
          return expect('isready', (l) => l === 'readyok');
        })
        .then(() => {
          // One search at a time; callers wait their turn.
          let chain = Promise.resolve();
          resolve({
            search(fen) {
              const run = () =>
                new Promise((res, rej) => {
                  job = { resolve: res, reject: rej, info: null };
                  send('position fen ' + fen);
                  send(`go depth ${DEPTH} movetime ${MOVETIME_MS}`);
                });
              const p = chain.then(run, run);
              chain = p.catch(() => {});
              return p;
            },
            stop() {
              send('stop');
            },
          });
        })
        .catch(fail);
    });
  }

  function getEngine() {
    if (!enginePromise) enginePromise = startEngine();
    return enginePromise;
  }

  // ---- Panel ----
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  };
  const svgEl = (tag, attrs) => {
    const n = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const k in attrs) n.setAttribute(k, attrs[k]);
    return n;
  };

  function attach(box, lpv) {
    const game = lpv.game;
    const mainline = game.mainline;
    const panel = el('div', 'analysis');
    const btn = el('button', 'analyse-btn', 'Analyse game');
    btn.type = 'button';
    const status = el('p', 'muted analysis-status');
    status.setAttribute('role', 'status');
    const out = el('div', 'analysis-out');
    out.hidden = true;
    panel.append(btn, status, out);
    box.appendChild(panel);

    if (!mainline.length) {
      btn.hidden = true;
      return;
    }

    let running = false;
    let cancelled = false;
    let result = null; // { evals, best, review }
    let timer = null;
    let shownPath = null;
    let shownGround = null;

    const alive = () => box.isConnected;

    async function run() {
      running = true;
      cancelled = false;
      btn.textContent = 'Stop';
      out.hidden = true;
      status.textContent = 'Loading the engine…';
      let engine;
      try {
        engine = await getEngine();
      } catch (e) {
        status.textContent = 'Could not start the engine in this browser.';
        btn.textContent = 'Analyse game';
        running = false;
        return;
      }
      const evals = [];
      const best = [];
      const positions = [{ fen: game.initial.fen, turn: game.initial.turn, check: false }, ...mainline];
      try {
        for (let i = 0; i < positions.length; i++) {
          if (cancelled || !alive()) break;
          status.textContent = `Analysing position ${i + 1} of ${positions.length}…`;
          const p = positions[i];
          const r = await engine.search(p.fen);
          if (cancelled || !alive()) break;
          if (r.info) {
            evals.push(A.toWhiteCp(r.info.kind, r.info.value, p.turn));
            best.push(r.best);
          } else {
            // No legal moves: checkmate (side to move has lost) or stalemate.
            evals.push(p.check ? A.toWhiteCp('mate', 0, p.turn) : 0);
            best.push(null);
          }
        }
      } catch (e) {
        status.textContent = 'The engine stopped unexpectedly. Try again.';
        btn.textContent = 'Analyse game';
        running = false;
        return;
      }
      running = false;
      btn.textContent = 'Analyse game';
      if (cancelled || !alive()) {
        if (alive()) status.textContent = '';
        return;
      }
      result = { evals, best, review: A.review(evals) };
      status.textContent = `Stockfish 19 lite, depth ${DEPTH}. Evaluations are from White's side.`;
      render();
      startFollowing();
    }

    btn.addEventListener('click', () => {
      if (running) {
        cancelled = true;
        getEngine().then((e) => e.stop(), () => {});
        status.textContent = 'Stopping…';
      } else {
        run();
      }
    });

    function goToPly(ply) {
      if (ply <= 0) lpv.goTo('first');
      else lpv.toPath(mainline[Math.min(ply, mainline.length) - 1].path);
    }

    const plyLabel = (ply) => `${Math.ceil(ply / 2)}${ply % 2 ? '.' : '...'} ${mainline[ply - 1].san}`;

    function render() {
      out.replaceChildren();
      out.hidden = false;
      const { evals, review } = result;

      // Evaluation bar for the position on the board
      const bar = el('div', 'eval-bar');
      const white = el('div', 'eval-white');
      const barText = el('span', 'eval-text');
      bar.append(white, barText);
      const bestLine = el('p', 'muted best-line');
      out.append(bar, bestLine);

      // Graph
      const W = 300;
      const H = 70;
      const n = evals.length - 1;
      const x = (i) => (n ? (i / n) * W : 0);
      const y = (cp) => H - (A.winPercent(cp) / 100) * H;
      const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, class: 'eval-graph', role: 'img', preserveAspectRatio: 'none' });
      svg.setAttribute('aria-label', 'Evaluation graph. Tap to jump to a move.');
      svg.appendChild(svgEl('rect', { x: 0, y: 0, width: W, height: H, class: 'g-bg' }));
      const pts = evals.map((cp, i) => `${x(i).toFixed(1)},${y(cp).toFixed(1)}`);
      svg.appendChild(svgEl('polygon', { points: `0,${H} ${pts.join(' ')} ${W},${H}`, class: 'g-area' }));
      svg.appendChild(svgEl('line', { x1: 0, x2: W, y1: H / 2, y2: H / 2, class: 'g-mid' }));
      svg.appendChild(svgEl('polyline', { points: pts.join(' '), class: 'g-line' }));
      for (const m of review.moves) {
        if (m.label === 'mistake' || m.label === 'blunder') {
          svg.appendChild(svgEl('circle', { cx: x(m.ply).toFixed(1), cy: y(evals[m.ply]).toFixed(1), r: 2.6, class: 'g-dot g-' + m.label }));
        }
      }
      const cursor = svgEl('line', { x1: 0, x2: 0, y1: 0, y2: H, class: 'g-cursor' });
      svg.appendChild(cursor);
      svg.addEventListener('click', (e) => {
        const r = svg.getBoundingClientRect();
        goToPly(Math.round(((e.clientX - r.left) / r.width) * n));
      });
      out.appendChild(svg);

      // Accuracy and counts
      const table = el('table', 'analysis-table');
      const head = el('tr');
      head.append(el('th'), el('th', null, game.players.white.name || 'White'), el('th', null, game.players.black.name || 'Black'));
      table.appendChild(head);
      const addRow = (label, w, b) => {
        const tr = el('tr');
        tr.append(el('th', null, label), el('td', 'num', w), el('td', 'num', b));
        table.appendChild(tr);
      };
      const pct = (v) => (v === null ? '–' : `${v.toFixed(1)}%`);
      addRow('Accuracy', pct(review.white.accuracy), pct(review.black.accuracy));
      addRow('Inaccuracies', review.white.inaccuracy, review.black.inaccuracy);
      addRow('Mistakes', review.white.mistake, review.black.mistake);
      addRow('Blunders', review.white.blunder, review.black.blunder);
      out.appendChild(table);

      // Mistake list
      const bad = review.moves.filter((m) => m.label === 'mistake' || m.label === 'blunder');
      const list = el('div', 'mistakes');
      if (!bad.length) list.appendChild(el('p', 'muted', 'No mistakes or blunders found.'));
      for (const m of bad) {
        const b = el('button', 'mistake-btn');
        b.type = 'button';
        b.append(el('span', 'm-label m-' + m.label, m.label === 'blunder' ? '??' : '?'), ` ${plyLabel(m.ply)}  `, el('span', 'muted', A.formatEval(evals[m.ply])));
        b.addEventListener('click', () => goToPly(m.ply));
        list.appendChild(b);
      }
      out.appendChild(list);

      result.ui = { white, barText, bestLine, cursor, x };
    }

    // Keep the bar, the arrow and the graph cursor in step with the position on the board.
    function showPosition() {
      if (!result || !result.ui) return;
      const ply = lpv.path.size();
      const { evals, best } = result;
      if (ply >= evals.length) return;
      const ui = result.ui;
      ui.white.style.width = `${A.winPercent(evals[ply]).toFixed(1)}%`;
      ui.barText.textContent = A.formatEval(evals[ply]);
      ui.cursor.setAttribute('x1', ui.x(ply).toFixed(1));
      ui.cursor.setAttribute('x2', ui.x(ply).toFixed(1));
      const uci = best[ply];
      ui.bestLine.textContent = uci ? `Best move here: ${uci.slice(0, 2)}–${uci.slice(2, 4)}${uci.length > 4 ? '=' + uci[4].toUpperCase() : ''}` : '';
      const g = lpv.ground;
      if (g && typeof g.setAutoShapes === 'function') {
        g.setAutoShapes(uci ? [{ orig: uci.slice(0, 2), dest: uci.slice(2, 4), brush: 'green' }] : []);
      }
    }

    function startFollowing() {
      if (timer) clearInterval(timer);
      shownPath = null;
      shownGround = null;
      timer = setInterval(() => {
        if (!alive()) {
          clearInterval(timer);
          timer = null;
          return;
        }
        const p = lpv.path.path;
        if (p !== shownPath || lpv.ground !== shownGround) {
          shownPath = p;
          shownGround = lpv.ground;
          showPosition();
        }
      }, 150);
      showPosition();
    }
  }

  window.TBCAnalysisUI = { attach };
})();
