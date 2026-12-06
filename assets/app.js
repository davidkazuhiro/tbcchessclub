(async function () {
  const summary = document.getElementById('summary');
  const table = document.getElementById('matches');
  const empty = document.getElementById('empty');
  const tbody = table.querySelector('tbody');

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

  const rtable = document.getElementById('ratings');
  const rbody = rtable.querySelector('tbody');
  (data.ratings || []).forEach((p, i) => {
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

  if (!data.games.length) {
    summary.textContent = '';
    empty.hidden = false;
    return;
  }

  for (const g of data.games) {
    const tr = el('tr');
    tr.appendChild(el('td', 'muted', g.date.replace(/-\?\?/g, '')));

    const draw = g.result === '1/2-1/2';
    const winTd = el('td');
    const loseTd = el('td');
    if (draw) {
      winTd.appendChild(playerNode(g.white, 'draw'));
      loseTd.appendChild(playerNode(g.black, 'draw'));
    } else {
      winTd.appendChild(playerNode(g.winner, 'win'));
      loseTd.appendChild(playerNode(g.loser, 'loss'));
    }
    tr.append(winTd, loseTd);

    tr.appendChild(el('td', 'result', draw ? 'Draw ½–½' : g.result.replace('-', '–')));
    tr.appendChild(el('td', 'colours', `${nameOf(g.white)} (W) v ${nameOf(g.black)} (B)`));

    const linkTd = el('td');
    if (g.link) {
      const a = el('a', null, 'View');
      a.href = g.link;
      a.target = '_blank';
      a.rel = 'noopener';
      linkTd.appendChild(a);
    }
    tr.appendChild(linkTd);
    tbody.appendChild(tr);
  }

  table.hidden = false;
  summary.textContent = `${data.games.length} match${data.games.length === 1 ? '' : 'es'}, newest first`;
})();
