(async function () {
  const summary = document.getElementById('summary');
  const status = document.getElementById('status');
  const table = document.getElementById('matches');
  const empty = document.getElementById('empty');
  const tbody = table.querySelector('tbody');
  const filters = document.getElementById('filters');
  const moreBtn = document.getElementById('more');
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

  // ---- Ratings (from the PGN files only) ----
  const rtable = document.getElementById('ratings');
  const rbody = rtable.querySelector('tbody');
  (data.ratings || []).forEach((p) => {
    const tr = el('tr');
    tr.appendChild(el('td', 'muted', p.rank ? String(p.rank) : '–'));
    const td = el('td');
    td.appendChild(playerNode(p.handle, ''));
    if (p.membership === 'extended') td.appendChild(el('span', 'elo', ' extended'));
    tr.appendChild(td);
    tr.appendChild(el('td', 'num', String(p.rating)));
    tr.appendChild(el('td', 'num', String(p.games)));
    tr.appendChild(el('td', 'num muted', `${p.wins}-${p.draws}-${p.losses}`));
    rbody.appendChild(tr);
  });
  rtable.hidden = !(data.ratings || []).length;

  // ---- Matches: OTB games from the PGN files, plus chess.com games between members ----
  const otb = data.games.map((g) => ({
    type: 'otb',
    date: g.date.replace(/-\?\?/g, ''),
    sort: 0,
    white: g.white,
    black: g.black,
    result: g.result,
    winner: g.winner,
    loser: g.loser,
    link: safeUrl(g.link),
  }));
  let online = [];
  const inactive = new Set(); // types the visitor has switched off
  let shown = PAGE;
  let chesscomState = 'idle'; // idle | loading | done

  const TYPE_ORDER = ['otb', 'bullet', 'blitz', 'rapid', 'daily'];
  const typeLabel = (t) =>
    t === 'otb' ? 'OTB' : t === 'chess960' ? 'Chess960' : t.charAt(0).toUpperCase() + t.slice(1);

  function fromChesscom(g) {
    const d = new Date(g.endTime * 1000);
    const draw = g.result === '1/2-1/2';
    return {
      type: g.type,
      date: d.toLocaleDateString('sv-SE'),
      sort: g.endTime,
      white: g.white,
      black: g.black,
      result: g.result,
      winner: draw ? null : g.result === '1-0' ? g.white : g.black,
      loser: draw ? null : g.result === '1-0' ? g.black : g.white,
      link: safeUrl(g.url),
    };
  }

  function allEntries() {
    return otb.concat(online).sort((a, b) => b.date.localeCompare(a.date) || b.sort - a.sort);
  }

  function renderFilters(entries) {
    const counts = {};
    for (const e of entries) counts[e.type] = (counts[e.type] || 0) + 1;
    const types = Object.keys(counts).sort((a, b) => {
      const ia = TYPE_ORDER.indexOf(a);
      const ib = TYPE_ORDER.indexOf(b);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b);
    });
    filters.replaceChildren();
    for (const t of types) {
      const btn = el('button', 'chip', `${typeLabel(t)} ${counts[t]}`);
      btn.type = 'button';
      btn.setAttribute('aria-pressed', String(!inactive.has(t)));
      btn.addEventListener('click', () => {
        if (inactive.has(t)) inactive.delete(t);
        else inactive.add(t);
        shown = PAGE;
        render();
      });
      filters.appendChild(btn);
    }
    filters.hidden = types.length < 2;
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
    tr.appendChild(el('td', 'colours', typeLabel(e.type)));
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

  function render() {
    const entries = allEntries();
    renderFilters(entries);
    const visible = entries.filter((e) => !inactive.has(e.type));
    tbody.replaceChildren(...visible.slice(0, shown).map(row));
    moreBtn.hidden = visible.length <= shown;
    moreBtn.textContent = `Show more (${visible.length - shown} left)`;
    table.hidden = visible.length === 0;
    empty.hidden = !(entries.length === 0 && chesscomState !== 'loading');
    summary.textContent = entries.length
      ? `${visible.length} of ${entries.length} match${entries.length === 1 ? '' : 'es'}, newest first`
      : '';
  }

  moreBtn.addEventListener('click', () => {
    shown += PAGE;
    render();
  });

  let timer = null;
  const renderSoon = () => {
    if (!timer) timer = setTimeout(() => { timer = null; render(); }, 250);
  };

  render();

  // ---- chess.com history ----
  const members = Object.values(players)
    .map((p) => p.chesscom)
    .filter(Boolean);
  const since = (data.config && data.config.chesscomSince) || null;

  if (!members.length || !window.TBCChesscom) return;

  chesscomState = 'loading';
  status.hidden = false;
  status.textContent = 'Loading chess.com games…';

  const fetchJson = async (url) => {
    const res = await fetch(url);
    if (!res.ok) {
      const err = new Error('HTTP ' + res.status);
      err.status = res.status;
      throw err;
    }
    return res.json();
  };
  let storage = null;
  try { storage = window.localStorage; } catch (e) { /* blocked: no cache */ }

  const result = await window.TBCChesscom.load({
    members,
    since,
    fetchJson,
    storage,
    onUpdate: (u) => {
      online = u.games.map(fromChesscom);
      status.textContent = u.total
        ? `Loading chess.com games… ${u.done}/${u.total} months`
        : 'Loading chess.com games…';
      renderSoon();
    },
  });

  online = result.games.map(fromChesscom);
  chesscomState = 'done';
  const failed = result.failed
    ? ` ${result.failed} request${result.failed === 1 ? '' : 's'} failed; reload to retry.`
    : '';
  status.textContent =
    `chess.com: ${online.length} game${online.length === 1 ? '' : 's'} between members` +
    (since ? ` since ${since}` : '') + '.' + failed;
  render();
})();
