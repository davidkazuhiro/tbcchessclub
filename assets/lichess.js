// Lichess games between club members, plus Lichess's own ratings for the ranking.
// Works in the browser (window.TBCLichess) and in Node (tests).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./rating.js'));
  else root.TBCLichess = factory(root.TBCRating);
})(typeof self !== 'undefined' ? self : this, function (Rating) {
  'use strict';

  const API = 'https://lichess.org/';

  // Categories always offered in the selector. Others (UltraBullet, variants) appear once a
  // club game exists in them.
  const STANDARD = ['bullet', 'blitz', 'rapid', 'classical', 'correspondence'];
  const ORDER = ['ultraBullet', ...STANDARD];
  const LABELS = {
    ultraBullet: 'UltraBullet',
    chess960: 'Chess960',
    kingOfTheHill: 'King of the Hill',
    racingKings: 'Racing Kings',
    threeCheck: 'Three-check',
  };
  const perfLabel = (p) => LABELS[p] || p.charAt(0).toUpperCase() + p.slice(1);

  // Games that were never played to a result.
  const UNFINISHED = new Set(['created', 'started', 'aborted', 'noStart']);

  // Returns a game object, or null when it is not a finished game between two different members.
  function toGame(raw, memberSet) {
    const w = raw && raw.players && raw.players.white;
    const b = raw && raw.players && raw.players.black;
    const wn = w && w.user && w.user.name;
    const bn = b && b.user && b.user.name;
    if (!raw.id || !wn || !bn || UNFINISHED.has(raw.status)) return null;
    const wl = String(wn).toLowerCase();
    const bl = String(bn).toLowerCase();
    if (wl === bl || !memberSet.has(wl) || !memberSet.has(bl)) return null;
    return {
      source: 'lichess',
      // perf is the speed (blitz, rapid, ...) for standard chess and the variant name otherwise
      type: raw.perf || raw.speed || 'unknown',
      url: API + encodeURIComponent(raw.id),
      endTime: Math.floor((raw.lastMoveAt || raw.createdAt || 0) / 1000),
      white: wn,
      black: bn,
      result: raw.winner === 'white' ? '1-0' : raw.winner === 'black' ? '0-1' : '1/2-1/2',
      whiteRating: w.rating || null,
      blackRating: b.rating || null,
      rated: !!raw.rated,
    };
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // opts: { members: [lichess usernames], fetchText(url) -> Promise<string>, retryMs, onUpdate }
  // One request per pair of members, one at a time (Lichess asks for that), asking only for
  // games between the two.
  async function load(opts) {
    const members = [];
    const seen = new Set();
    for (const m of opts.members.filter(Boolean)) {
      if (!seen.has(m.toLowerCase())) { seen.add(m.toLowerCase()); members.push(m); }
    }
    const memberSet = new Set(seen);
    const pairs = [];
    for (let i = 0; i < members.length; i++) {
      for (let j = i + 1; j < members.length; j++) pairs.push([members[i], members[j]]);
    }
    const found = new Map();
    const state = { done: 0, total: pairs.length, failed: 0 };
    const emit = () => opts.onUpdate && opts.onUpdate({ games: [...found.values()], ...state });
    emit();

    async function fetchWithRetry(url) {
      try {
        return await opts.fetchText(url);
      } catch (e) {
        if (e && e.status === 429) {
          await sleep(opts.retryMs ?? 60000); // Lichess: wait a full minute after a 429
          return opts.fetchText(url);
        }
        throw e;
      }
    }

    for (const [a, b] of pairs) {
      const url =
        `${API}api/games/user/${encodeURIComponent(a.toLowerCase())}` +
        `?vs=${encodeURIComponent(b.toLowerCase())}&finished=true&moves=false&tags=false&clocks=false&opening=false`;
      try {
        const text = await fetchWithRetry(url);
        for (const line of String(text).split('\n')) {
          if (!line.trim()) continue;
          let raw;
          try { raw = JSON.parse(line); } catch (e) { continue; }
          const g = toGame(raw, memberSet);
          if (g) found.set(g.url, g);
        }
      } catch (e) {
        if (!(e && e.status === 404)) state.failed += 1; // 404: an account that does not exist
      }
      state.done += 1;
      emit();
    }
    return { games: [...found.values()], ...state };
  }

  // Current Lichess profiles: Map(lower-case username -> /api/user JSON). Failures are left out.
  async function loadProfiles(opts) {
    const out = new Map();
    const members = [...new Set(opts.members.filter(Boolean))];
    await Promise.all(
      members.map(async (user) => {
        try {
          out.set(user.toLowerCase(), await opts.fetchJson(`${API}api/user/${encodeURIComponent(user.toLowerCase())}`));
        } catch (e) {
          /* leave out: the ranking falls back to the rating in their latest club game */
        }
      }),
    );
    return out;
  }

  // Ranking by Lichess's own ratings for one category; nothing is calculated here.
  // A profile rating counts once the player has played at least one rated game in the category.
  function rankByRating(perf, games, members, profiles) {
    return Rating.rankObserved(
      games.filter((g) => g.type === perf),
      members,
      (key) => {
        const p = profiles && profiles.get(key);
        const pf = p && p.perfs && p.perfs[perf];
        return pf && pf.games > 0 && pf.rating ? pf.rating : null;
      },
    );
  }

  return { load, loadProfiles, toGame, rankByRating, perfLabel, STANDARD, ORDER };
});
