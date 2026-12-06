// Downloads every chess.com game between club members, from the start of their
// histories up to the end of last month, into archive/chesscom/YYYY-MM.pgn.
// The page then only has to load the current month live.
//
//   node scripts/sync-chesscom.mjs              # through the end of last month (UTC)
//   node scripts/sync-chesscom.mjs --through 2026-11
//
// It rebuilds the archive from scratch each run, and writes nothing if any request fails.
// Test hooks: TBC_ROOT (repo folder) and CHESSCOM_API_BASE (API address).

import { readFile, writeFile, mkdir, readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = process.env.TBC_ROOT || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const API = (process.env.CHESSCOM_API_BASE || 'https://api.chess.com/').replace(/\/?$/, '/');
const OUT = path.join(ROOT, 'archive', 'chesscom');
const UA = 'tbcchessclub-sync (https://github.com/davidkazuhiro/tbcchessclub)';

const { toGame } = createRequire(import.meta.url)('../assets/chesscom.js');

const RETRY_MS = Number(process.env.SYNC_RETRY_MS ?? 3000);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getJson(url) {
  for (let attempt = 0; ; attempt++) {
    let res;
    try {
      res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' } });
    } catch (e) {
      if (attempt < 3) { await sleep(RETRY_MS * (attempt + 1)); continue; }
      throw new Error(`${url}: ${e.message}`);
    }
    if (res.ok) return res.json();
    if (res.status === 404) return null;
    if ((res.status === 429 || res.status >= 500) && attempt < 3) {
      await sleep(RETRY_MS * (attempt + 1));
      continue;
    }
    throw new Error(`${url}: HTTP ${res.status}`);
  }
}

// chess.com files a game under its own month boundary, which is not midnight UTC (a game that
// ended at 00:42 UTC on 1 December sits in November). So "last month" only counts as finished
// a day after the month turns.
function previousMonth(now = new Date(Date.now() - 24 * 3600 * 1000)) {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  return d.toISOString().slice(0, 7);
}

// Adds our own tags after the last header line of a chess.com PGN.
function withTags(game, raw) {
  const lines = String(raw.pgn || '').replace(/\r\n/g, '\n').trimEnd().split('\n');
  let lastTag = -1;
  lines.forEach((l, i) => { if (/^\[\w+ ".*"\]\s*$/.test(l)) lastTag = i; });
  const has = (name) => lines.some((l) => l.startsWith(`[${name} `));
  const extra = [];
  if (!has('Link')) extra.push(`[Link "${game.url}"]`);
  extra.push(`[TimeClass "${raw.time_class || 'unknown'}"]`);
  extra.push(`[Rules "${raw.rules || 'chess'}"]`);
  extra.push(`[EndUnix "${game.endTime}"]`);
  if (lastTag === -1) {
    // No headers in the PGN: build the minimum ourselves.
    const result = game.result;
    return [
      `[White "${game.white}"]`, `[Black "${game.black}"]`, `[Result "${result}"]`,
      ...extra, '', lines.join(' '),
    ].join('\n');
  }
  lines.splice(lastTag + 1, 0, ...extra);
  return lines.join('\n');
}

async function main() {
  const args = process.argv.slice(2);
  const ti = args.indexOf('--through');
  const through = ti >= 0 ? args[ti + 1] : previousMonth();
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(through || '')) throw new Error('--through must look like 2026-11');

  const players = JSON.parse(await readFile(path.join(ROOT, 'players.json'), 'utf8'));

  const members = Object.entries(players)
    .filter(([k]) => !k.startsWith('_'))
    .map(([k, p]) => {
      const a = p.accounts || {};
      const c = a.chesscom !== undefined ? a.chesscom : p.chesscom;
      return c === null ? null : (c || k);
    })
    .filter(Boolean);
  const memberSet = new Set(members.map((m) => m.toLowerCase()));
  if (!memberSet.size) throw new Error('no chess.com members in players.json');

  // month -> url -> {game, raw}
  const byMonth = new Map();
  let requests = 0;
  for (const user of members) {
    const list = await getJson(`${API}pub/player/${encodeURIComponent(user.toLowerCase())}/games/archives`);
    requests += 1;
    if (!list) { console.warn(`  ${user}: no chess.com account found, skipped`); continue; }
    for (const url of list.archives || []) {
      const m = /\/games\/(\d{4})\/(\d{2})\/?$/.exec(url);
      if (!m) continue;
      const ym = `${m[1]}-${m[2]}`;
      if (ym > through) continue;
      // Re-point at our API base so tests and the real API behave the same.
      const data = await getJson(`${API}pub/player/${encodeURIComponent(user.toLowerCase())}/games/${m[1]}/${m[2]}`);
      requests += 1;
      await sleep(Number(process.env.SYNC_DELAY_MS ?? 300));
      for (const raw of (data && data.games) || []) {
        const game = toGame(raw, memberSet);
        if (!game) continue;
        if (!byMonth.has(ym)) byMonth.set(ym, new Map());
        byMonth.get(ym).set(game.url, { game, raw });
      }
    }
  }

  // Only now touch the archive, so a failed run leaves the old one intact.
  await rm(OUT, { recursive: true, force: true });
  await mkdir(OUT, { recursive: true });
  let total = 0;
  for (const ym of [...byMonth.keys()].sort()) {
    const games = [...byMonth.get(ym).values()].sort((a, b) => a.game.endTime - b.game.endTime);
    total += games.length;
    await writeFile(path.join(OUT, `${ym}.pgn`), games.map(({ game, raw }) => withTags(game, raw)).join('\n\n') + '\n');
  }
  const manifest = {
    through,
    members: [...memberSet].sort(),
    games: total,
    months: [...byMonth.keys()].sort(),
  };
  await writeFile(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  console.log(`Archived ${total} game(s) in ${byMonth.size} month(s), through ${through} (${requests} requests)`);
}

main().catch((e) => {
  console.error('Sync failed, archive left unchanged:', e.message);
  process.exit(1);
});
