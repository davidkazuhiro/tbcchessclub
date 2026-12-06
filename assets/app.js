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

  // A player cell: display name, linked to their chess.com profile when known.
  function playerNode(handle, cls) {
    const info = players[handle.toLowerCase()] || { name: handle, chesscom: handle };
    const wrap = el('span', cls);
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

  function nameOf(handle) {
    return (players[handle.toLowerCase()] || { name: handle }).name;
  }

  // ---- State ----
  const otbGames = [...data.games].sort((a, b) => a.date.localeCompare(b.date) || a.file.localeCompare(b.file));
  let online = []; // chess.com games between members: { type, url, endTime, white, black, result, ... }
  let selected = 'otb'; // one game type at a time
  let shown = PAGE;
  let chesscomState = 'idle'; // idle | loading | done
  let stats = null; // Map of current chess.com ratings, loaded when a chess.com type is first opened
  let statsState = 'idle'; // idle | loading | done

  const TYPE_ORDER = ['otb', 'bullet', 'blitz', 'rapid', 'daily'];
  const typeLabel = (t) =>
    t === 'otb' ? 'OTB' : t === 'chess960' ? 'Chess960' : t.charAt(0).toUpperCase() + t.slice(1);

  // ---- Matches ----
  function matchEntries(type) {
    if (type === 'otb') {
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
    return online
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

  function row(e) {
    const tr = el('tr');
    tr.appendChild(el('td', 'muted', e.date));
    const draw = e.result === '1/2-1/2';
    const winTd = el('td');
    const loseTd = el('td');
    if (draw) {
      winTd.appendChild(playerNode(e.white, 'draw'));
      loseTd.appendChild(playerNode(e.black, 'draw'));
    } else {
      winTd.appendChild(playerNode(e.winner, 'win'));
      loseTd.appendChild(playerNode(e.loser, 'loss'));
    }
    tr.append(winTd, loseTd);
    tr.appendChild(el('td', 'result', draw ? 'Draw ½–½' : e.result.replace('-', '–')));
    tr.appendChild(el('td', 'colours', `${nameOf(e.white)} (W) v ${nameOf(e.black)} (B)`));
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
    const entries = matchEntries(selected).sort((a, b) => b.date.localeCompare(a.date) || b.sort - a.sort);
    tbody.replaceChildren(...entries.slice(0, shown).map(row));
    moreBtn.hidden = entries.length <= shown;
    moreBtn.textContent = `Show more (${entries.length - shown} left)`;
    table.hidden = entries.length === 0;
    empty.hidden = !(entries.length === 0 && (selected === 'otb' || chesscomState !== 'loading'));
    summary.textContent = entries.length
      ? `${entries.length} ${selected === 'otb' ? 'OTB' : 'chess.com ' + typeLabel(selected)} match${entries.length === 1 ? '' : 'es'}, newest first`
      : '';
  }

  // ---- Club Ranking ----
  // OTB: club Elo calculated from the PGN games. chess.com types: chess.com's own ratings.
  function ranking() {
    if (selected === 'otb') {
      return window.TBCRating.computeRatings(
        otbGames.map((g) => ({ white: g.white, black: g.black, result: g.result })),
        players,
        { listAllFull: true },
      );
    }
    const members = Object.values(players)
      .filter((p) => p.chesscom && (p.membership === 'full' || p.membership === 'extended'))
      .map((p) => ({ key: p.chesscom.toLowerCase(), handle: p.chesscom, membership: p.membership }));
    return window.TBCChesscom.rankByRating(selected, online, members, stats);
  }

  function renderRanking() {
    const otb = selected === 'otb';
    $('ranking-title').textContent = 'Club Ranking: ' + (otb ? 'OTB' : 'chess.com ' + typeLabel(selected));
    $('rating-head').textContent = otb ? 'Elo' : 'chess.com rating';
    const list = ranking();
    rbody.replaceChildren();
    let lastGame = false;
    for (const p of list) {
      const tr = el('tr');
      tr.appendChild(el('td', 'muted', p.rank ? String(p.rank) : '–'));
      const td = el('td');
      td.appendChild(playerNode(p.handle, ''));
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

    $('ranking-note').textContent = otb
      ? 'Club Elo calculated from the OTB games in the PGN files: everyone starts on 1500, with FIDE K-factors ' +
        '(40 for a player\'s first 30 games, 20 after that, 10 once 2400 has been reached). ' +
        'Full members who have not played yet are listed on 1500 without a rank. Only full members are ranked; extended members show a rating once they have played.'
      : 'These are the players\' own chess.com ratings for this game type, not calculated by the club. ' +
        'Played and W-D-L count games between club members only. Only full members are ranked.' +
        (statsState === 'loading' ? ' Loading current ratings…' : '') +
        (lastGame ? ' "last game" means chess.com shows no current rating for this type, so the rating from the player\'s latest club game is used.' : '');
  }

  // ---- Filters: one game type at a time ----
  function renderFilters() {
    const counts = { otb: data.games.length };
    for (const g of online) counts[g.type] = (counts[g.type] || 0) + 1;
    const types = Object.keys(counts).sort((a, b) => {
      const ia = TYPE_ORDER.indexOf(a);
      const ib = TYPE_ORDER.indexOf(b);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b);
    });
    filters.replaceChildren();
    for (const t of types) {
      const btn = el('button', 'chip', `${typeLabel(t)} ${counts[t]}`);
      btn.type = 'button';
      btn.setAttribute('role', 'radio');
      btn.setAttribute('aria-checked', String(t === selected));
      btn.addEventListener('click', () => {
        if (selected === t) return;
        selected = t;
        shown = PAGE;
        render();
        if (t !== 'otb') ensureStats();
      });
      filters.appendChild(btn);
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

  // Current chess.com ratings, fetched once, the first time a chess.com type is opened.
  const members = Object.values(players).map((p) => p.chesscom).filter(Boolean);
  const fetchJson = async (url) => {
    const res = await fetch(url);
    if (!res.ok) {
      const err = new Error('HTTP ' + res.status);
      err.status = res.status;
      throw err;
    }
    return res.json();
  };
  async function ensureStats() {
    if (statsState !== 'idle' || !window.TBCChesscom || !members.length) return;
    statsState = 'loading';
    renderRanking();
    stats = await window.TBCChesscom.loadStats({ members, fetchJson });
    statsState = 'done';
    renderRanking();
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

  const describe = (count) =>
    `chess.com: ${count} game${count === 1 ? '' : 's'} between members` +
    (through ? ` (archived through ${through}, live since ${liveSince}).` : liveSince ? ` since ${liveSince}.` : '.');

  if (!members.length || !window.TBCChesscom) {
    chesscomState = 'done';
    if (archived.length) { status.hidden = false; status.textContent = describe(online.length); }
    render();
    return;
  }

  chesscomState = 'loading';
  status.hidden = false;
  status.textContent = 'Loading the latest chess.com games…';

  let storage = null;
  try { storage = window.localStorage; } catch (e) { /* blocked: no cache */ }

  const result = await window.TBCChesscom.load({
    members,
    since: liveSince,
    fetchJson,
    storage,
    onUpdate: (u) => {
      online = mergeOnline(u.games);
      status.textContent = u.total
        ? `Loading the latest chess.com games… ${u.done}/${u.total} months`
        : 'Loading the latest chess.com games…';
      renderSoon();
    },
  });

  online = mergeOnline(result.games);
  chesscomState = 'done';
  const failed = result.failed
    ? ` ${result.failed} request${result.failed === 1 ? '' : 's'} failed; reload to retry.`
    : '';
  status.textContent = describe(online.length) + failed;
  render();
})();
