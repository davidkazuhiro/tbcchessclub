(async function () {
  const $ = (id) => document.getElementById(id);
  const summary = $('summary');
  const status = $('status');
  const filters = $('filters');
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
  // Game types are chosen one at a time. A selection is 'otb', 'chesscom:<type>' or 'lichess:<type>'.
  const otbGames = [...data.games].sort((a, b) => a.date.localeCompare(b.date) || a.file.localeCompare(b.file));
  let online = []; // chess.com games between members
  let lichessGames = []; // Lichess games between members
  let selected = 'otb';
  let shown = PAGE;
  let chesscomState = 'idle'; // idle | loading | done
  let lichessState = 'idle';
  let stats = null; // current chess.com ratings, loaded when a chess.com type is first opened
  let statsState = 'idle';
  let profiles = null; // current Lichess ratings, loaded when a Lichess type is first opened
  let profilesState = 'idle';

  const parse = (key) => (key === 'otb' ? { source: 'otb', type: 'otb' } : { source: key.split(':')[0], type: key.slice(key.indexOf(':') + 1) });
  const platformOf = (source) => (source === 'lichess' ? 'lichess' : 'chesscom');

  const CC_ORDER = ['bullet', 'blitz', 'rapid', 'daily'];
  const ccLabel = (t) => (t === 'chess960' ? 'Chess960' : t.charAt(0).toUpperCase() + t.slice(1));
  const labelOf = (key) => {
    const { source, type } = parse(key);
    if (source === 'otb') return 'OTB';
    return source === 'lichess' ? window.TBCLichess.perfLabel(type) : ccLabel(type);
  };
  const longLabel = (key) => {
    const { source } = parse(key);
    return source === 'otb' ? 'OTB' : (source === 'lichess' ? 'Lichess ' : 'chess.com ') + labelOf(key);
  };

  const lichessMembers = Object.values(players)
    .filter((p) => p.accounts && p.accounts.lichess && (p.membership === 'full' || p.membership === 'extended'))
    .map((p) => ({ key: p.accounts.lichess.toLowerCase(), handle: p.accounts.lichess, membership: p.membership }));
  const chesscomMembers = Object.values(players)
    .filter((p) => p.chesscom && (p.membership === 'full' || p.membership === 'extended'))
    .map((p) => ({ key: p.chesscom.toLowerCase(), handle: p.chesscom, membership: p.membership }));

  // ---- Matches ----
  function matchEntries(key) {
    const { source, type } = parse(key);
    if (source === 'otb') {
      return data.games.map((g) => ({
        date: g.date.replace(/-\?\?/g, ''),
        sort: 0,
        white: g.white,
        black: g.black,
        result: g.result,
        winner: g.winner,
        loser: g.loser,
        link: safeUrl(g.link),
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
        };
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
    const linkTd = el('td');
    if (e.link) {
      const a = el('a', null, 'View');
      a.href = e.link;
      a.target = '_blank';
      a.rel = 'noopener';
      linkTd.appendChild(a);
    }
    tr.appendChild(linkTd);
    return tr;
  }

  function renderMatches() {
    const { source } = parse(selected);
    const platform = platformOf(source);
    const entries = matchEntries(selected).sort((a, b) => b.date.localeCompare(a.date) || b.sort - a.sort);
    tbody.replaceChildren(...entries.slice(0, shown).map((e) => row(e, platform)));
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
    if (source === 'otb') {
      return window.TBCRating.computeRatings(
        otbGames.map((g) => ({ white: g.white, black: g.black, result: g.result })),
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
    $('rating-head').textContent = source === 'otb' ? 'Elo' : (source === 'lichess' ? 'Lichess' : 'chess.com') + ' rating';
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
        'Club Elo calculated from the OTB games in the PGN files: everyone starts on 1500, with FIDE K-factors ' +
        '(40 for a player\'s first 30 games, 20 after that, 10 once 2400 has been reached). ' +
        'Full members who have not played yet are listed on 1500 without a rank. Only full members are ranked; ' +
        'extended members show a rating once they have played.';
    } else {
      const name = source === 'lichess' ? 'Lichess' : 'chess.com';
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

  // ---- Filters: one game type at a time, in groups ----
  function renderFilters() {
    const ccCounts = {};
    for (const g of online) ccCounts[g.type] = (ccCounts[g.type] || 0) + 1;
    const liCounts = {};
    for (const g of lichessGames) liCounts[g.type] = (liCounts[g.type] || 0) + 1;

    const ccTypes = Object.keys(ccCounts).sort((a, b) => {
      const ia = CC_ORDER.indexOf(a);
      const ib = CC_ORDER.indexOf(b);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b);
    });
    let liTypes = [];
    if (lichessMembers.length && window.TBCLichess) {
      const { STANDARD, ORDER } = window.TBCLichess;
      liTypes = [...new Set([...STANDARD, ...Object.keys(liCounts)])].sort((a, b) => {
        const ia = ORDER.indexOf(a);
        const ib = ORDER.indexOf(b);
        return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b);
      });
    }

    const groups = [
      { label: '', items: [['otb', data.games.length]] },
      { label: 'chess.com', items: ccTypes.map((t) => ['chesscom:' + t, ccCounts[t]]) },
      { label: 'Lichess', items: liTypes.map((t) => ['lichess:' + t, liCounts[t] || 0]) },
    ].filter((g) => g.items.length);

    filters.replaceChildren();
    for (const g of groups) {
      const box = el('div', 'chip-group');
      box.setAttribute('role', 'group');
      if (g.label) {
        box.setAttribute('aria-label', g.label);
        box.appendChild(el('span', 'chip-label', g.label));
      }
      for (const [key, count] of g.items) {
        const btn = el('button', 'chip', `${labelOf(key)} ${count}`);
        btn.type = 'button';
        btn.setAttribute('role', 'radio');
        btn.setAttribute('aria-checked', String(key === selected));
        btn.addEventListener('click', () => {
          if (selected === key) return;
          selected = key;
          shown = PAGE;
          render();
          ensureRatings();
        });
        box.appendChild(btn);
      }
      filters.appendChild(box);
    }
    filters.hidden = false;
  }

  function render() {
    renderFilters();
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
    `chess.com: ${count} game${count === 1 ? '' : 's'} between members` +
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
