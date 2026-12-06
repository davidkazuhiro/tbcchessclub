// Club Elo, shared by the build (PGN stamping) and the page (rankings per game type).
//
//  - Elo with FIDE K-factors: K = 40 for a player's first 30 games, 20 afterwards, and 10 once
//    the player has reached 2400. Rating differences are capped at 400 points, as FIDE does.
//  - Everyone starts on 1500. FIDE's under-18 rule is not applied: there is no age data.
//  - Each call is one rating pool, so every game type is rated on its own.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TBCRating = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const START_RATING = 1500;

  // games: { white, black, result: '1-0' | '0-1' | '1/2-1/2' }, in the order they were played.
  // playerMap: lower-case handle -> { membership: 'full' | 'extended' | null }.
  // opts.annotate: also write whiteBefore/blackBefore/whiteDelta/blackDelta onto each game.
  // opts.listAllFull: also list every full member who has not played yet, on 1500 at the bottom.
  //
  // Returns the players who have played, in rating order. Full members get a rank number
  // (#1, #2, ...); extended members are listed in the same order without one. Players not in
  // playerMap still count as opponents but are not listed.
  function computeRatings(games, playerMap, opts) {
    const annotate = !!(opts && opts.annotate);
    const table = {};
    const get = (h) =>
      (table[h.toLowerCase()] ??= {
        handle: h, rating: START_RATING, peak: START_RATING,
        games: 0, wins: 0, draws: 0, losses: 0,
      });
    if (opts && opts.listAllFull) {
      for (const [key, info] of Object.entries(playerMap)) {
        if (info && info.membership === 'full') get(info.chesscom || key);
      }
    }
    const kFor = (p) => (p.peak >= 2400 ? 10 : p.games < 30 ? 40 : 20);
    const clamp = (x) => Math.max(-400, Math.min(400, x));

    for (const g of games) {
      const w = get(g.white);
      const b = get(g.black);
      const ew = 1 / (1 + 10 ** (clamp(b.rating - w.rating) / 400));
      const sw = g.result === '1-0' ? 1 : g.result === '0-1' ? 0 : 0.5;
      const dw = kFor(w) * (sw - ew);
      const db = kFor(b) * (1 - sw - (1 - ew));
      if (annotate) {
        g.whiteBefore = Math.round(w.rating);
        g.blackBefore = Math.round(b.rating);
        g.whiteDelta = Math.round(dw * 10) / 10;
        g.blackDelta = Math.round(db * 10) / 10;
      }
      w.rating += dw;
      b.rating += db;
      for (const [p, s] of [[w, sw], [b, 1 - sw]]) {
        p.games += 1;
        if (s === 1) p.wins += 1; else if (s === 0) p.losses += 1; else p.draws += 1;
        p.peak = Math.max(p.peak, p.rating);
      }
    }

    const list = Object.entries(table)
      .filter(([key]) => {
        const m = playerMap[key] && playerMap[key].membership;
        return m === 'full' || m === 'extended';
      })
      .map(([key, p]) => ({
        ...p,
        membership: playerMap[key].membership,
        rating: Math.round(p.rating),
        peak: Math.round(p.peak),
      }))
      .sort(
        (a, b) =>
          (b.games > 0) - (a.games > 0) ||
          b.rating - a.rating ||
          b.games - a.games ||
          a.handle.localeCompare(b.handle),
      );
    let rank = 0;
    for (const p of list) p.rank = p.membership === 'full' && p.games > 0 ? ++rank : null;
    return list;
  }

  // Ranking by a platform's own ratings (chess.com, Lichess); nothing is calculated.
  //  games: finished games of ONE type: { white, black, result, whiteRating, blackRating, endTime }.
  //  members: [{ key, handle, membership }] where key is the lower-case account name on the platform.
  //  currentFn(key): the player's current platform rating for this type, or null.
  //  rating = currentFn(key) when there is one, otherwise the rating in their latest game of this type
  //  between members (source 'game'). Members with neither are not listed.
  //  games/wins/draws/losses count games between members only. Full members get a rank number.
  function rankObserved(games, members, currentFn) {
    const latest = {};
    const rec = {};
    const bump = (u, s) => {
      const r = (rec[u] = rec[u] || { games: 0, wins: 0, draws: 0, losses: 0 });
      r.games += 1;
      if (s === 1) r.wins += 1; else if (s === 0) r.losses += 1; else r.draws += 1;
    };
    for (const g of [...games].sort((a, b) => a.endTime - b.endTime)) {
      const w = g.white.toLowerCase();
      const b = g.black.toLowerCase();
      if (g.whiteRating) latest[w] = g.whiteRating;
      if (g.blackRating) latest[b] = g.blackRating;
      const sw = g.result === '1-0' ? 1 : g.result === '0-1' ? 0 : 0.5;
      bump(w, sw);
      bump(b, 1 - sw);
    }
    const list = [];
    for (const m of members) {
      const current = currentFn(m.key);
      const rating = current || latest[m.key] || null;
      if (!rating) continue;
      list.push({
        handle: m.handle,
        membership: m.membership,
        rating,
        source: current ? 'profile' : 'game',
        ...(rec[m.key] || { games: 0, wins: 0, draws: 0, losses: 0 }),
      });
    }
    list.sort((a, b) => b.rating - a.rating || b.games - a.games || a.handle.localeCompare(b.handle));
    let rank = 0;
    for (const p of list) p.rank = p.membership === 'full' ? ++rank : null;
    return list;
  }

  return { computeRatings, rankObserved, START_RATING };
});
