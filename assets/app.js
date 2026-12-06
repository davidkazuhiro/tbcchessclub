(async function () {
  const $ = (id) => document.getElementById(id);
  const summary = $('summary');
  const status = $('status');
  const tabsEl = $('tabs');
  const subtabsEl = $('subtabs');
  const rtable = $('ratings');
  const rbody = rtable.querySelector('tbody');
  const table = $('matches');
  const tbody = table.querySelector('tbody');
  const empty = $('empty');
  const moreBtn = $('more');
  const PAGE = 200;

  let data;
  try {
    const res = await fetch('data/games.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error(res.status);
    data = await res.json();
  } catch (e) {
    summary.textContent = 'Could not load the match list.';
    return;
  }

  const players = data.players || {};

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }

  // Only http(s) links are used, whatever a PGN tag or API response contains.
  function safeUrl(u) {
    return /^https?:\/\//i.test(u || '') ? u : '';
  }

  // ---- Players: find a member from a chess.com or Lichess account name ----
  const index = {};
  for (const [k, p] of Object.entries(players)) {
    index[k] = p;
    if (p.chesscom) index[p.chesscom.toLowerCase()] = p;
    const li = p.accounts && p.accounts.lichess;
    if (li) index['li:' + li.toLowerCase()] = p;
  }
  const infoOf = (handle, platform) =>
    (platform === 'lichess' && index['li:' + handle.toLowerCase()]) || index[handle.toLowerCase()] || null;
  const lichessName = (handle) => {
    const i = infoOf(handle, 'lichess');
    return (i && i.accounts && i.accounts.lichess) || handle;
  };

  // A player cell, linked to their profile on the platform the game was played on.
  function playerNode(handle, cls, platform) {
    const wrap = el('span', cls);
    if (platform === 'lichess') {
      const name = lichessName(handle);
      const a = el('a', 'player-link', name);
      a.href = 'https://lichess.org/@/' + encodeURIComponent(name);
      a.target = '_blank';
      a.rel = 'noopener';
      wrap.appendChild(a);
      return wrap;
    }
    const info = infoOf(handle, 'chesscom') || { name: handle, chesscom: handle };
    if (info.chesscom) {
      const a = el('a', 'player-link', info.name);
      a.href = 'https://www.chess.com/member/' + encodeURIComponent(info.chesscom);
      a.target = '_blank';
      a.rel = 'noopener';
      wrap.appendChild(a);
    } else {
      wrap.textContent = info.name;
    }
    return wrap;
  }

  function nameOf(handle, platform) {
    if (platform === 'lichess') return lichessName(handle);
    const i = infoOf(handle, 'chesscom');
    return i ? i.name : handle;
  }

  // ---- State ----
  // Three source tabs (OTB, Chess.com, Lichess); each has sub-tabs for its categories.
  // One category is open at a time. A selection looks like 'otb:noclock', 'chesscom:rapid', 'lichess:blitz'.
  const otbGames = [...data.games].sort((a, b) => a.date.localeCompare(b.date) || a.file.localeCompare(b.file));
  let online = []; // chess.com games between members
  let lichessGames = []; // Lichess games between members
  let source = 'otb';
  const subs = { otb: 'noclock', chesscom: null, lichess: null }; // open sub-tab per source
  let selected = 'otb:noclock';
  let refocus = null; // keeps keyboard focus on a tab list after it is rebuilt
  let shown = PAGE;
  let chesscomState = 'idle'; // idle | loading | done
  let lichessState = 'idle';
  let stats = null; // current chess.com ratings, loaded when a chess.com type is first opened
  let statsState = 'idle';
  let profiles = null; // current Lichess ratings, loaded when a Lichess type is first opened
  let profilesState = 'idle';

  const parse = (key) => {
    const i = key.indexOf(':');
    return { source: key.slice(0, i), type: key.slice(i + 1) };
  };
  const platformOf = (src) => (src === 'lichess' ? 'lichess' : 'chesscom');

  const SRC_LABEL = { otb: 'OTB', chesscom: 'Chess.com', lichess: 'Lichess' };
  const CC_ORDER = ['bullet', 'blitz', 'rapid', 'daily'];
  const OTB_ORDER = ['noclock', 'clock'];
  const ccLabel = (t) => (t === 'chess960' ? 'Chess960' : t.charAt(0).toUpperCase() + t.slice(1));
  const labelOf = (key) => {
    const { source: src, type } = parse(key);
    if (!type) return '';
    if (src === 'otb') return type === 'clock' ? 'With Clock' : 'No Clock';
    return src === 'lichess' ? window.TBCLichess.perfLabel(type) : ccLabel(type);
  };
  const longLabel = (key) => `${SRC_LABEL[parse(key).source]} ${labelOf(key)}`.trim();

  // OTB games are split by whether a clock was used: TimeControl "-" (or none) means no clock.
  const clockType = (g) => (g.timeControl && g.timeControl !== '-' && g.timeControl !== '?' ? 'clock' : 'noclock');

  const lichessMembers = Object.values(players)
    .filter((p) => p.accounts && p.accounts.lichess && (p.membership === 'full' || p.membership === 'extended'))
    .map((p) => ({ key: p.accounts.lichess.toLowerCase(), handle: p.accounts.lichess, membership: p.membership }));
  const chesscomMembers = Object.values(players)
    .filter((p) => p.chesscom && (p.membership === 'full' || p.membership === 'extended'))
    .map((p) => ({ key: p.chesscom.toLowerCase(), handle: p.chesscom, membership: p.membership }));

  // ---- Matches ----
  function matchEntries(key) {
    const { source, type } = parse(key);
    if (!type) return [];
    if (source === 'otb') {
      return data.games.filter((g) => clockType(g) === type).map((g) => ({
        date: g.date.replace(/-\?\?/g, ''),
        sort: 0,
        white: g.white,
        black: g.black,
        result: g.result,
        winner: g.winner,
        loser: g.loser,
        link: safeUrl(g.link),
        pgn: g.pgn || '',
      }));
    }
    return (source === 'lichess' ? lichessGames : online)
      .filter((g) => g.type === type)
      .map((g) => {
        const draw = g.result === '1/2-1/2';
        return {
          date: new Date(g.endTime * 1000).toLocaleDateString('sv-SE'),
          sort: g.endTime,
          white: g.white,
          black: g.black,
          result: g.result,
          winner: draw ? null : g.result === '1-0' ? g.white : g.black,
          loser: draw ? null : g.result === '1-0' ? g.black : g.white,
          link: safeUrl(g.url),
          pgn: g.pgn || '',
          lichessId: g.source === 'lichess' ? lichessIdOf(g.url) : '',
        };
      });
  }

  // ---- In-page game viewer (lichess-pgn-viewer, loaded the first time a game is opened) ----
  const VIEWER_DIR = 'assets/vendor/lichess-pgn-viewer/';
  let viewerLib = null;
  function loadViewer() {
    if (!viewerLib) {
      const css = document.createElement('link');
      css.rel = 'stylesheet';
      css.href = VIEWER_DIR + 'lichess-pgn-viewer.css';
      document.head.appendChild(css);
      viewerLib = import('./vendor/lichess-pgn-viewer/lichess-pgn-viewer.min.js').then((m) => m.default);
      viewerLib.catch(() => { viewerLib = null; });
    }
    return viewerLib;
  }

  const lichessIdOf = (url) => {
    const m = /^https:\/\/lichess\.org\/([A-Za-z0-9]{8,12})\/?$/.exec(String(url || ''));
    return m ? m[1] : '';
  };

  async function pgnFor(e) {
    if (e.pgn) return e.pgn;
    if (!e.lichessId) throw new Error('no pgn');
    const res = await fetch(`https://lichess.org/game/export/${encodeURIComponent(e.lichessId)}?clocks=true&evals=false&opening=true`, {
      headers: { Accept: 'application/x-chess-pgn' },
    });
    if (!res.ok) throw new Error(res.status);
    return res.text();
  }

  // Open viewers survive a re-render of the table (online games keep arriving in the background).
  const openViewers = new Map(); // entry key -> viewer <tr>
  const entryKey = (e) => e.link || `${e.date}|${e.white}|${e.black}|${e.sort}`;

  function toggleViewer(tr, btn, e) {
    const key = entryKey(e);
    const open = openViewers.get(key);
    if (open) {
      open.remove();
      openViewers.delete(key);
      btn.textContent = 'View';
      btn.setAttribute('aria-expanded', 'false');
      return;
    }
    const vr = el('tr', 'viewer-row');
    const td = el('td');
    td.colSpan = 6;
    const box = el('div', 'viewer-box');
    const msg = el('p', 'muted', 'Loading game…');
    box.appendChild(msg);
    td.appendChild(box);
    vr.appendChild(td);
    tr.after(vr);
    openViewers.set(key, vr);
    btn.textContent = 'Hide';
    btn.setAttribute('aria-expanded', 'true');
    Promise.all([loadViewer(), pgnFor(e)])
      .then(([LPV, pgn]) => {
        if (!vr.isConnected) return;
        const board = el('div', 'lpv-host');
        box.replaceChildren(board);
        const lpv = LPV(board, { pgn, showPlayers: true, showClocks: true, lichess: false, orientation: 'white' });
        if (window.TBCAnalysisUI) window.TBCAnalysisUI.attach(box, lpv);
      })
      .catch(() => {
        if (vr.isConnected) msg.textContent = 'Could not load this game. Use the ↗ link to open it on its own site.';
      });
  }

  function row(e, platform) {
    const tr = el('tr');
    tr.appendChild(el('td', 'muted', e.date));
    const draw = e.result === '1/2-1/2';
    const winTd = el('td');
    const loseTd = el('td');
    if (draw) {
      winTd.appendChild(playerNode(e.white, 'draw', platform));
      loseTd.appendChild(playerNode(e.black, 'draw', platform));
    } else {
      winTd.appendChild(playerNode(e.winner, 'win', platform));
      loseTd.appendChild(playerNode(e.loser, 'loss', platform));
    }
    tr.append(winTd, loseTd);
    tr.appendChild(el('td', 'result', draw ? 'Draw ½–½' : e.result.replace('-', '–')));
    tr.appendChild(el('td', 'colours', `${nameOf(e.white, platform)} (W) v ${nameOf(e.black, platform)} (B)`));
    const linkTd = el('td', 'actions');
    if (e.pgn || e.lichessId) {
      const b = el('button', 'view-btn', 'View');
      b.type = 'button';
      b.setAttribute('aria-expanded', 'false');
      b.addEventListener('click', () => toggleViewer(tr, b, e));
      if (openViewers.has(entryKey(e))) {
        b.textContent = 'Hide';
        b.setAttribute('aria-expanded', 'true');
      }
      linkTd.appendChild(b);
    }
    if (e.link) {
      const a = el('a', 'ext-link', e.pgn || e.lichessId ? '↗' : 'Open');
      a.href = e.link;
      a.target = '_blank';
      a.rel = 'noopener';
      a.title = 'Open the game page';
      a.setAttribute('aria-label', 'Open the game page in a new tab');
      linkTd.appendChild(a);
    }
    tr.appendChild(linkTd);
    return tr;
  }

  function renderMatches() {
    const { source } = parse(selected);
    const platform = platformOf(source);
    const entries = matchEntries(selected).sort((a, b) => b.date.localeCompare(a.date) || b.sort - a.sort);
    const nodes = [];
    const visible = new Set();
    for (const e of entries.slice(0, shown)) {
      const key = entryKey(e);
      visible.add(key);
      nodes.push(row(e, platform));
      if (openViewers.has(key)) nodes.push(openViewers.get(key));
    }
    for (const key of [...openViewers.keys()]) if (!visible.has(key)) openViewers.delete(key);
    tbody.replaceChildren(...nodes);
    moreBtn.hidden = entries.length <= shown;
    moreBtn.textContent = `Show more (${entries.length - shown} left)`;
    table.hidden = entries.length === 0;
    const loading = (source === 'chesscom' && chesscomState === 'loading') || (source === 'lichess' && lichessState === 'loading');
    empty.hidden = !(entries.length === 0 && !loading);
    summary.textContent = entries.length
      ? `${entries.length} ${longLabel(selected)} match${entries.length === 1 ? '' : 'es'}, newest first`
      : '';
  }

  // ---- Club Ranking ----
  // OTB: club Elo calculated from the PGN games. chess.com and Lichess: the platform's own ratings.
  function ranking() {
    const { source, type } = parse(selected);
    if (!type) return [];
    if (source === 'otb') {
      return window.TBCRating.computeRatings(
        otbGames.filter((g) => clockType(g) === type).map((g) => ({ white: g.white, black: g.black, result: g.result })),
        players,
        { listAllFull: true },
      );
    }
    if (source === 'lichess') {
      return window.TBCLichess.rankByRating(type, lichessGames, lichessMembers, profiles);
    }
    return window.TBCChesscom.rankByRating(type, online, chesscomMembers, stats);
  }

  function renderRanking() {
    const { source } = parse(selected);
    const platform = platformOf(source);
    $('ranking-title').textContent = 'Club Ranking: ' + longLabel(selected);
    $('rating-head').textContent = source === 'otb' ? 'Elo' : (source === 'lichess' ? 'Lichess' : 'Chess.com') + ' rating';
    const list = ranking();
    rbody.replaceChildren();
    let lastGame = false;
    for (const p of list) {
      const tr = el('tr');
      tr.appendChild(el('td', 'muted', p.rank ? String(p.rank) : '–'));
      const td = el('td');
      td.appendChild(playerNode(p.handle, '', platform));
      if (p.membership === 'extended') td.appendChild(el('span', 'elo', ' extended'));
      tr.appendChild(td);
      const rt = el('td', 'num', String(p.rating));
      if (p.source === 'game') {
        lastGame = true;
        rt.appendChild(el('span', 'elo', ' last game'));
      }
      tr.appendChild(rt);
      tr.appendChild(el('td', 'num', String(p.games)));
      tr.appendChild(el('td', 'num muted', `${p.wins}-${p.draws}-${p.losses}`));
      rbody.appendChild(tr);
    }
    rtable.hidden = list.length === 0;
    $('ranking-empty').hidden = list.length > 0;

    const loadingRatings =
      (source === 'chesscom' && statsState === 'loading') || (source === 'lichess' && profilesState === 'loading');
    let note;
    if (source === 'otb') {
      note =
        'Club Elo calculated from the OTB games in the PGN files (each clock setting is rated on its own): everyone starts on 1500, with FIDE K-factors ' +
        '(40 for a player\'s first 30 games, 20 after that, 10 once 2400 has been reached). ' +
        'Full members who have not played yet are listed on 1500 without a rank. Only full members are ranked; ' +
        'extended members show a rating once they have played.';
    } else {
      const name = source === 'lichess' ? 'Lichess' : 'Chess.com';
      note =
        `These are the players' own ${name} ratings for this game type, not calculated by the club. ` +
        'Played and W-D-L count games between club members only. Only full members are ranked.' +
        (source === 'lichess' ? ' Only members with a Lichess account listed in players.json appear.' : '') +
        (loadingRatings ? ' Loading current ratings…' : '') +
        (lastGame
          ? ` "last game" means ${name} shows no current rating for this type, so the rating from the player's latest club game is used.`
          : '');
    }
    $('ranking-note').textContent = note;
  }

  // ---- Tabs: source on top, categories below ----
  function typeCounts(src) {
    const c = {};
    if (src === 'otb') {
      c.noclock = 0;
      for (const g of data.games) c[clockType(g)] = (c[clockType(g)] || 0) + 1;
    } else if (src === 'chesscom') {
      for (const g of online) c[g.type] = (c[g.type] || 0) + 1;
    } else {
      for (const t of window.TBCLichess.STANDARD) c[t] = 0; // always offered, even with no club games
      for (const g of lichessGames) c[g.type] = (c[g.type] || 0) + 1;
    }
    return c;
  }
  function sortedTypes(src, counts) {
    const order = src === 'otb' ? OTB_ORDER : src === 'chesscom' ? CC_ORDER : window.TBCLichess.ORDER;
    return Object.keys(counts).sort((a, b) => {
      const ia = order.indexOf(a);
      const ib = order.indexOf(b);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b);
    });
  }
  const sources = () => ['otb', 'chesscom', ...(lichessMembers.length && window.TBCLichess ? ['lichess'] : [])];

  // Arrow keys move between tabs, as in a normal tab list.
  function arrowKeys(box, which) {
    box.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      const list = [...box.querySelectorAll('[role="tab"]')];
      const i = list.indexOf(document.activeElement);
      if (i < 0) return;
      e.preventDefault();
      refocus = which;
      list[(i + (e.key === 'ArrowRight' ? 1 : list.length - 1)) % list.length].click();
    });
  }
  arrowKeys(tabsEl, 'tabs');
  arrowKeys(subtabsEl, 'subtabs');

  function tabButton(cls, text, isSelected, onClick) {
    const btn = el('button', cls, text);
    btn.type = 'button';
    btn.setAttribute('role', 'tab');
    btn.setAttribute('aria-selected', String(isSelected));
    btn.tabIndex = isSelected ? 0 : -1;
    btn.addEventListener('click', onClick);
    return btn;
  }

  function renderTabs() {
    tabsEl.replaceChildren();
    for (const src of sources()) {
      const total = Object.values(typeCounts(src)).reduce((a, b) => a + b, 0);
      tabsEl.appendChild(tabButton('tab', `${SRC_LABEL[src]} ${total}`, src === source, () => {
        if (src === source) return;
        source = src;
        shown = PAGE;
        render();
        ensureRatings();
      }));
    }
    tabsEl.hidden = false;

    const counts = typeCounts(source);
    subtabsEl.setAttribute('aria-label', `${SRC_LABEL[source]} categories`);
    subtabsEl.replaceChildren();
    for (const t of sortedTypes(source, counts)) {
      const key = `${source}:${t}`;
      subtabsEl.appendChild(tabButton('chip', `${labelOf(key)} ${counts[t]}`, key === selected, () => {
        if (subs[source] === t) return;
        subs[source] = t;
        shown = PAGE;
        render();
        ensureRatings();
      }));
    }
    subtabsEl.hidden = !subtabsEl.children.length;

    if (refocus) {
      const box = refocus === 'tabs' ? tabsEl : subtabsEl;
      const on = box.querySelector('[aria-selected="true"]');
      if (on) on.focus();
      refocus = null;
    }
  }

  function render() {
    // Open the first category of a tab once there is one (chess.com categories arrive after load).
    if (!subs[source]) {
      const first = sortedTypes(source, typeCounts(source))[0];
      if (first) subs[source] = first;
    }
    const next = `${source}:${subs[source] || ''}`;
    if (next !== selected) openViewers.clear();
    selected = next;
    renderTabs();
    renderRanking();
    renderMatches();
  }

  moreBtn.addEventListener('click', () => {
    shown += PAGE;
    renderMatches();
  });

  let timer = null;
  const renderSoon = () => {
    if (!timer) timer = setTimeout(() => { timer = null; render(); }, 250);
  };

  // ---- Fetch helpers ----
  const httpError = (res) => Object.assign(new Error('HTTP ' + res.status), { status: res.status });
  const fetchJson = async (url) => {
    const res = await fetch(url);
    if (!res.ok) throw httpError(res);
    return res.json();
  };
  const fetchNdjson = async (url) => {
    const res = await fetch(url, { headers: { Accept: 'application/x-ndjson' } });
    if (!res.ok) throw httpError(res);
    return res.text();
  };

  // Current platform ratings: fetched once, the first time a type from that platform is opened.
  async function ensureRatings() {
    const { source } = parse(selected);
    if (source === 'chesscom' && statsState === 'idle' && window.TBCChesscom && chesscomMembers.length) {
      statsState = 'loading';
      renderRanking();
      stats = await window.TBCChesscom.loadStats({ members: chesscomMembers.map((m) => m.handle), fetchJson });
      statsState = 'done';
      renderRanking();
    } else if (source === 'lichess' && profilesState === 'idle' && window.TBCLichess && lichessMembers.length) {
      profilesState = 'loading';
      renderRanking();
      profiles = await window.TBCLichess.loadProfiles({ members: lichessMembers.map((m) => m.handle), fetchJson });
      profilesState = 'done';
      renderRanking();
    }
  }

  // ---- Status line ----
  const statusParts = { chesscom: '', lichess: '' };
  function setStatus(which, text) {
    statusParts[which] = text;
    const all = [statusParts.chesscom, statusParts.lichess].filter(Boolean).join(' ');
    status.hidden = !all;
    status.textContent = all;
  }

  render();

  // ---- chess.com history ----
  // Games up to the end of last month come from the archive in this repository. Only the
  // months after it are requested from chess.com, live.
  const configSince = (data.config && data.config.chesscomSince) || null;
  let archived = [];
  let through = null;
  try {
    const res = await fetch('data/chesscom.json', { cache: 'no-cache' });
    if (res.ok) {
      const a = await res.json();
      archived = a.games || [];
      through = a.through || null;
    }
  } catch (e) { /* no archive yet: everything is loaded live */ }

  const nextMonth = (ym) => {
    const [y, m] = ym.split('-').map(Number);
    return new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 7);
  };
  const liveSince = through ? nextMonth(through) : configSince;
  const mergeOnline = (live) => {
    const byUrl = new Map();
    for (const g of archived) byUrl.set(g.url, g);
    for (const g of live) byUrl.set(g.url, g);
    return [...byUrl.values()];
  };

  online = mergeOnline([]);
  render();

  const describeChesscom = (count) =>
    `Chess.com: ${count} game${count === 1 ? '' : 's'} between members` +
    (through ? ` (archived through ${through}, live since ${liveSince}).` : liveSince ? ` since ${liveSince}.` : '.');

  async function loadChesscom() {
    if (!chesscomMembers.length || !window.TBCChesscom) {
      chesscomState = 'done';
      if (archived.length) setStatus('chesscom', describeChesscom(online.length));
      return;
    }
    chesscomState = 'loading';
    setStatus('chesscom', 'Loading the latest chess.com games…');
    let storage = null;
    try { storage = window.localStorage; } catch (e) { /* blocked: no cache */ }
    const result = await window.TBCChesscom.load({
      members: chesscomMembers.map((m) => m.handle),
      since: liveSince,
      fetchJson,
      storage,
      onUpdate: (u) => {
        online = mergeOnline(u.games);
        setStatus('chesscom', u.total
          ? `Loading the latest chess.com games… ${u.done}/${u.total} months`
          : 'Loading the latest chess.com games…');
        renderSoon();
      },
    });
    online = mergeOnline(result.games);
    chesscomState = 'done';
    const failed = result.failed
      ? ` ${result.failed} request${result.failed === 1 ? '' : 's'} failed; reload to retry.`
      : '';
    setStatus('chesscom', describeChesscom(online.length) + failed);
  }

  // ---- Lichess history: loaded live, one request per pair of members ----
  async function loadLichess() {
    if (lichessMembers.length < 2 || !window.TBCLichess) {
      lichessState = 'done';
      return;
    }
    lichessState = 'loading';
    setStatus('lichess', 'Loading Lichess games…');
    const result = await window.TBCLichess.load({
      members: lichessMembers.map((m) => m.handle),
      fetchText: fetchNdjson,
      onUpdate: (u) => {
        lichessGames = u.games;
        setStatus('lichess', `Loading Lichess games… ${u.done}/${u.total} pairs`);
        renderSoon();
      },
    });
    lichessGames = result.games;
    lichessState = 'done';
    const failed = result.failed
      ? ` ${result.failed} request${result.failed === 1 ? '' : 's'} failed; reload to retry.`
      : '';
    setStatus('lichess', `Lichess: ${lichessGames.length} game${lichessGames.length === 1 ? '' : 's'} between members.` + failed);
  }

  await Promise.all([loadChesscom(), loadLichess()]);
  render();
})();
