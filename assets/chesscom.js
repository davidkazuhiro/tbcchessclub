// Loads game history from chess.com's public API and keeps only games played
// between club members. Works in the browser (window.TBCChesscom) and in Node (tests).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./rating.js'));
  else root.TBCChesscom = factory(root.TBCRating);
})(typeof self !== 'undefined' ? self : this, function (Rating) {
  'use strict';

  const API = 'https://api.chess.com/';
  const CACHE_PREFIX = 'tbc:chesscom:v2:';

  // Standard chess is split by time class (bullet, blitz, rapid, daily).
  // Variants (chess960, kingofthehill, ...) are their own type.
  function gameType(raw) {
    return raw.rules && raw.rules !== 'chess' ? raw.rules : raw.time_class;
  }

  // Returns a game object, or null when the game is not between two different members.
  function toGame(raw, memberSet) {
    const w = raw && raw.white;
    const b = raw && raw.black;
    if (!w || !b || !raw.url || !w.username || !b.username) return null;
    const wu = String(w.username).toLowerCase();
    const bu = String(b.username).toLowerCase();
    if (wu === bu || !memberSet.has(wu) || !memberSet.has(bu)) return null;
    return {
      source: 'chesscom',
      type: gameType(raw) || 'unknown',
      url: raw.url,
      endTime: raw.end_time || 0,
      white: w.username,
      black: b.username,
      result: w.result === 'win' ? '1-0' : b.result === 'win' ? '0-1' : '1/2-1/2',
      whiteRating: w.rating || null,
      blackRating: b.rating || null,
      timeControl: raw.time_control || '',
      rated: !!raw.rated,
      pgn: typeof raw.pgn === 'string' ? raw.pgn : '',
    };
  }

  const ymOf = (archiveUrl) => {
    const m = /\/games\/(\d{4})\/(\d{2})\/?$/.exec(archiveUrl);
    return m ? `${m[1]}-${m[2]}` : null;
  };

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // opts: { members: ['name', ...], since: 'YYYY-MM' | null, fetchJson, storage, now,
  //         concurrency, onUpdate({games, done, total, failed}) }
  async function load(opts) {
    const members = [...new Set(opts.members.filter(Boolean))];
    const memberSet = new Set(members.map((m) => m.toLowerCase()));
    const signature = [...memberSet].sort().join(',');
    const now = opts.now ? opts.now() : new Date();
    // A month counts as finished a day after it ends: chess.com's month boundary is not UTC midnight.
    const settledYm = new Date(now.getTime() - 24 * 3600 * 1000).toISOString().slice(0, 7);
    const concurrency = opts.concurrency || 4;
    const storage = opts.storage || null;

    const found = new Map(); // game url -> game, so a game seen from both players counts once
    const state = { done: 0, total: 0, failed: 0 };
    const emit = () => opts.onUpdate && opts.onUpdate({ games: [...found.values()], ...state });

    async function fetchWithRetry(url) {
      if (!url.startsWith(API)) throw new Error('unexpected host');
      for (let attempt = 0; ; attempt++) {
        try {
          return await opts.fetchJson(url);
        } catch (e) {
          if (e && e.status === 429 && attempt < 2) {
            await sleep(2000 * (attempt + 1));
            continue;
          }
          throw e;
        }
      }
    }

    const readCache = (key) => {
      try {
        const v = storage && JSON.parse(storage.getItem(CACHE_PREFIX + key));
        return v && v.sig === signature && v.final ? v.games : null;
      } catch (e) {
        return null;
      }
    };
    const writeCache = (key, games, final) => {
      try {
        if (storage) storage.setItem(CACHE_PREFIX + key, JSON.stringify({ sig: signature, final, games }));
      } catch (e) {
        /* storage full or blocked: carry on without cache */
      }
    };

    // 1. each member's list of monthly archives
    const tasks = [];
    await runPool(members, concurrency, async (user) => {
      try {
        const data = await fetchWithRetry(`${API}pub/player/${encodeURIComponent(user.toLowerCase())}/games/archives`);
        for (const url of data.archives || []) {
          const ym = ymOf(url);
          if (!ym || (opts.since && ym < opts.since)) continue;
          tasks.push({ user, ym, url });
        }
      } catch (e) {
        if (!(e && e.status === 404)) state.failed += 1; // 404: no such account, nothing to load
      }
    });

    // 2. each month, from cache when it is final
    state.total = tasks.length;
    emit();
    await runPool(tasks, concurrency, async (t) => {
      const key = `${t.user.toLowerCase()}:${t.ym}`;
      let games = readCache(key);
      if (!games) {
        try {
          const data = await fetchWithRetry(t.url);
          games = (data.games || []).map((g) => toGame(g, memberSet)).filter(Boolean);
          writeCache(key, games, t.ym < settledYm);
        } catch (e) {
          state.failed += 1;
          games = [];
        }
      }
      for (const g of games) found.set(g.url, g);
      state.done += 1;
      emit();
    });

    return { games: [...found.values()], ...state };
  }

  async function runPool(items, limit, worker) {
    let next = 0;
    const lanes = Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) await worker(items[next++]);
    });
    await Promise.all(lanes);
  }


  // ---- Current chess.com ratings (for the ranking) ----

  // Types that chess.com publishes a current rating for. Variants have no entry in /stats.
  const STATS_KEYS = { bullet: 'chess_bullet', blitz: 'chess_blitz', rapid: 'chess_rapid', daily: 'chess_daily' };

  // Returns Map(lower-case username -> /stats JSON). Players whose request fails are left out.
  async function loadStats(opts) {
    const stats = new Map();
    const members = [...new Set(opts.members.filter(Boolean))];
    await runPool(members, opts.concurrency || 4, async (user) => {
      try {
        const data = await opts.fetchJson(`${API}pub/player/${encodeURIComponent(user.toLowerCase())}/stats`);
        stats.set(user.toLowerCase(), data || {});
      } catch (e) {
        /* leave out: the ranking falls back to the rating in their latest club game */
      }
    });
    return stats;
  }

  // Ranking by chess.com's own ratings; nothing is calculated here (see TBCRating.rankObserved).
  // The current rating comes from /stats where chess.com publishes one for the type.
  function rankByRating(type, games, members, stats) {
    const statsKey = STATS_KEYS[type];
    return Rating.rankObserved(
      games.filter((g) => g.type === type),
      members,
      (key) => {
        const s = stats && stats.get(key);
        return (statsKey && s && s[statsKey] && s[statsKey].last && s[statsKey].last.rating) || null;
      },
    );
  }

  return { load, toGame, gameType, loadStats, rankByRating, STATS_KEYS };
});
