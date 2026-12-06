// Builds the static site into _site/.
//  - copies index.html and assets/
//  - parses every .pgn under pgn/ (skipping names that start with "_" or ".")
//  - validates required tags and writes _site/data/games.json
// Exits with status 1 if any PGN is invalid, so pull requests get feedback.

import { readdir, readFile, writeFile, mkdir, cp, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PGN_DIR = path.join(ROOT, 'pgn');
const OUT = path.join(ROOT, '_site');

const MEMBERSHIPS = new Set(['full', 'extended']);
const RESULTS = new Set(['1-0', '0-1', '1/2-1/2']);
const DATE_RE = /^\d{4}\.(\d{2}|\?\?)\.(\d{2}|\?\?)$/;
const REQUIRED = ['Date', 'White', 'Black', 'Result'];

const errors = [];
const fail = (file, msg) => errors.push(`${file}: ${msg}`);

async function walk(dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('_') || entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await walk(full)));
    else if (entry.name.toLowerCase().endsWith('.pgn')) out.push(full);
  }
  return out;
}

// A new game starts at the first tag line that follows movetext.
function splitGames(text) {
  const games = [];
  let cur = null;
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const m = line.match(/^\s*\[(\w+)\s+"((?:[^"\\]|\\.)*)"\s*\]\s*$/);
    if (m) {
      if (!cur || cur.hasMoves) {
        cur = { tags: {}, hasMoves: false, start: i, end: i };
        games.push(cur);
      }
      cur.tags[m[1]] = m[2].replace(/\\(["\\])/g, '$1');
      cur.end = i;
    } else if (line.trim() && cur) {
      cur.hasMoves = true;
    }
  }
  return games;
}

const num = (v) => (v && /^\d+$/.test(v) ? Number(v) : null);

// Club ratings: Elo with FIDE K-factors, replayed in date order.
//  K = 40 for a player's first 30 games, 20 afterwards, 10 once they have reached 2400.
//  Rating differences are capped at 400 points, as FIDE does. Everyone starts on 1500.
//  FIDE's under-18 rule is not applied because the PGNs carry no age.
const START_RATING = 1500;

function computeRatings(games, playerMap) {
  const table = {};
  const get = (h) =>
    (table[h.toLowerCase()] ??= {
      handle: h, rating: START_RATING, peak: START_RATING,
      games: 0, wins: 0, draws: 0, losses: 0,
    });
  // Every full member is ranked, even before their first game.
  for (const [key, info] of Object.entries(playerMap)) {
    if (info.membership === 'full') get(info.chesscom || key);
  }
  const kFor = (p) => (p.peak >= 2400 ? 10 : p.games < 30 ? 40 : 20);
  const clamp = (x) => Math.max(-400, Math.min(400, x));

  const ordered = [...games].sort((a, b) => a.date.localeCompare(b.date) || a.file.localeCompare(b.file));
  for (const g of ordered) {
    const w = get(g.white);
    const b = get(g.black);
    const ew = 1 / (1 + 10 ** (clamp(b.rating - w.rating) / 400));
    const sw = g.result === '1-0' ? 1 : g.result === '0-1' ? 0 : 0.5;
    g.whiteBefore = Math.round(w.rating);
    g.blackBefore = Math.round(b.rating);
    const dw = kFor(w) * (sw - ew);
    const db = kFor(b) * (1 - sw - (1 - ew));
    w.rating += dw;
    b.rating += db;
    for (const [p, s] of [[w, sw], [b, 1 - sw]]) {
      p.games += 1;
      if (s === 1) p.wins += 1; else if (s === 0) p.losses += 1; else p.draws += 1;
      p.peak = Math.max(p.peak, p.rating);
    }
    g.whiteDelta = Math.round(dw * 10) / 10;
    g.blackDelta = Math.round(db * 10) / 10;
  }
  // Full members are always listed. Extended members are listed once they have played.
  // Rank numbers go to full members only, in rating order.
  const list = Object.entries(table)
    .filter(([key, p]) => {
      const m = playerMap[key]?.membership;
      return m === 'full' || (m === 'extended' && p.games > 0);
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

// Writes [WhiteClubElo] / [BlackClubElo] (rating before the game) into each PGN, and
// [Termination "<winner> won by checkmate"] where the game ends in mate and has no Termination yet.
// Run with: node scripts/build.mjs --stamp
function endsInCheckmate(moveLines) {
  let t = moveLines.map((l) => l.replace(/;.*$/, '')).join(' ');
  t = t.replace(/\{[^}]*\}/g, ' ');
  let prev;
  do { prev = t; t = t.replace(/\([^()]*\)/g, ' '); } while (t !== prev);
  const tokens = t.split(/\s+/).filter((x) => x && !/^(1-0|0-1|1\/2-1\/2|\*)$/.test(x));
  return tokens.length > 0 && tokens[tokens.length - 1].endsWith('#');
}

async function stampPgns(games) {
  const byFile = new Map();
  for (const g of games) {
    if (!byFile.has(g._src.abs)) byFile.set(g._src.abs, []);
    byFile.get(g._src.abs).push(g);
  }
  let changed = 0;
  for (const [abs, list] of byFile) {
    const raw = await readFile(abs, 'utf8');
    const eol = raw.includes('\r\n') ? '\r\n' : '\n';
    const lines = raw.replace(/^\uFEFF/, '').split(/\r?\n/);
    // Work from the bottom so earlier line numbers stay valid.
    const asc = [...list].sort((a, b) => a._src.start - b._src.start);
    for (let i = asc.length - 1; i >= 0; i--) {
      const g = asc[i];
      const { start, end } = g._src;
      const nextStart = i + 1 < asc.length ? asc[i + 1]._src.start : lines.length;
      const block = lines.slice(start, end + 1);
      const setTag = (name, value) => {
        const at = block.findIndex((l) => new RegExp(`^\\s*\\[${name}\\s+"`).test(l));
        const line = `[${name} "${value}"]`;
        if (at >= 0) block[at] = line;
        else block.push(line);
      };
      setTag('WhiteClubElo', g.whiteBefore);
      setTag('BlackClubElo', g.blackBefore);
      // Only checkmate can be read from the moves; other endings need a person to say.
      if (!g.termination && g.winner && endsInCheckmate(lines.slice(end + 1, nextStart))) {
        g.termination = `${g.winner} won by checkmate`;
        setTag('Termination', g.termination);
      }
      lines.splice(start, end + 1 - start, ...block);
    }
    const next = lines.join(eol);
    if (next !== raw) {
      await writeFile(abs, next);
      changed += 1;
    }
  }
  console.log(`Stamped club ratings into ${changed} file(s)`);
}

// Reads archive/chesscom/*.pgn (written by scripts/sync-chesscom.mjs) into compact game records.
async function loadArchive() {
  const dir = path.join(ROOT, 'archive', 'chesscom');
  let files = [];
  try {
    files = (await readdir(dir)).filter((f) => f.endsWith('.pgn')).sort();
  } catch {
    return { through: null, games: [] };
  }
  let manifest = {};
  try {
    manifest = JSON.parse(await readFile(path.join(dir, 'manifest.json'), 'utf8'));
  } catch {
    /* no manifest: the page then falls back to config.json */
  }
  const out = [];
  for (const f of files) {
    const rel = `archive/chesscom/${f}`;
    const parsed = splitGames(await readFile(path.join(dir, f), 'utf8'));
    parsed.forEach((g, i) => {
      const label = `${rel} (game ${i + 1})`;
      const t = g.tags;
      for (const tag of ['White', 'Black', 'Result', 'Link', 'EndUnix']) {
        if (!t[tag]) fail(label, `missing tag [${tag}]`);
      }
      if (t.Result && !RESULTS.has(t.Result)) fail(label, `[Result "${t.Result}"] is not 1-0, 0-1 or 1/2-1/2`);
      if (t.Link && !/^https?:\/\//i.test(t.Link)) fail(label, '[Link] must start with http:// or https://');
      if (!t.White || !t.Black || !t.Link || !t.EndUnix || !RESULTS.has(t.Result || '')) return;
      out.push({
        source: 'chesscom',
        type: t.Rules && t.Rules !== 'chess' ? t.Rules : t.TimeClass || 'unknown',
        url: t.Link,
        endTime: Number(t.EndUnix) || 0,
        white: t.White,
        black: t.Black,
        result: t.Result,
        whiteRating: num(t.WhiteElo),
        blackRating: num(t.BlackElo),
        timeControl: t.TimeControl || '',
      });
    });
  }
  out.sort((a, b) => b.endTime - a.endTime);
  return { through: manifest.through || null, games: out };
}

async function main() {
  let files = [];
  try {
    files = (await walk(PGN_DIR)).sort();
  } catch {
    fail('pgn/', 'folder is missing');
  }

  let players = {};
  try {
    players = JSON.parse(await readFile(path.join(ROOT, 'players.json'), 'utf8'));
  } catch (e) {
    fail('players.json', `cannot be read as JSON (${e.message})`);
  }
  const playerMap = {};
  for (const [handle, info] of Object.entries(players)) {
    if (handle.startsWith('_')) continue;
    // Accounts on other platforms live under "accounts". The old flat "chesscom" key still works.
    const accounts = info.accounts || {};
    const chesscom = accounts.chesscom !== undefined ? accounts.chesscom : info.chesscom;
    if (info.membership !== undefined && !MEMBERSHIPS.has(info.membership)) {
      fail('players.json', `${handle}: membership must be "full" or "extended"`);
    }
    playerMap[handle.toLowerCase()] = {
      name: info.name || chesscom || handle,
      membership: info.membership || null,
      chesscom: chesscom === null ? null : (chesscom || handle),
      accounts,
    };
  }

  let config = {};
  try {
    config = JSON.parse(await readFile(path.join(ROOT, 'config.json'), 'utf8'));
  } catch (e) {
    fail('config.json', `cannot be read as JSON (${e.message})`);
  }
  if (config.chesscomSince != null && !/^\d{4}-(0[1-9]|1[0-2])$/.test(config.chesscomSince)) {
    fail('config.json', '"chesscomSince" must look like 2026-01, or be null for all history');
  }

  const games = [];
  const seenLinks = new Map();

  for (const file of files) {
    const rel = path.relative(ROOT, file).split(path.sep).join('/');
    const parsed = splitGames(await readFile(file, 'utf8'));
    if (parsed.length === 0) {
      fail(rel, 'no games found (is the file empty or missing [Tag "value"] header lines?)');
      continue;
    }
    parsed.forEach((g, i) => {
      const label = parsed.length > 1 ? `${rel} (game ${i + 1})` : rel;
      const t = g.tags;
      for (const tag of REQUIRED) if (!t[tag]) fail(label, `missing required tag [${tag}]`);
      if (t.Date && !DATE_RE.test(t.Date)) fail(label, `[Date "${t.Date}"] must look like YYYY.MM.DD`);
      if (t.Result && !RESULTS.has(t.Result)) {
        fail(label, `[Result "${t.Result}"] must be 1-0, 0-1 or 1/2-1/2`);
      }
      if (t.White && t.Black && t.White.toLowerCase() === t.Black.toLowerCase()) {
        fail(label, 'White and Black are the same account');
      }
      if (t.Link && !/^https?:\/\//i.test(t.Link)) fail(label, '[Link] must start with http:// or https://');
      if (t.Link) {
        if (seenLinks.has(t.Link)) fail(label, `duplicate of ${seenLinks.get(t.Link)} (same [Link])`);
        else seenLinks.set(t.Link, label);
      }
      if (!t.White || !t.Black || !RESULTS.has(t.Result || '')) return;

      const winner = t.Result === '1-0' ? t.White : t.Result === '0-1' ? t.Black : null;
      const loser = t.Result === '1-0' ? t.Black : t.Result === '0-1' ? t.White : null;
      games.push({
        _src: { abs: file, start: g.start, end: g.end },
        file: rel,
        date: (t.Date || '').replace(/\./g, '-'),
        event: t.Event || '',
        white: t.White,
        black: t.Black,
        result: t.Result,
        winner,
        loser,
        link: t.Link || '',
        whiteElo: num(t.WhiteElo),
        blackElo: num(t.BlackElo),
        timeControl: t.TimeControl || '',
        termination: t.Termination || '',
      });
    });
  }

  const archive = await loadArchive();

  if (errors.length) {
    console.error(`\n${errors.length} problem(s) found:\n`);
    for (const e of errors) console.error(`  - ${e}`);
    console.error('\nSee CONTRIBUTING.md for the PGN format.\n');
    process.exit(1);
  }

  const ratings = computeRatings(games, playerMap);
  if (process.argv.includes('--stamp')) await stampPgns(games);
  games.sort((a, b) => b.date.localeCompare(a.date) || a.file.localeCompare(b.file));

  await rm(OUT, { recursive: true, force: true });
  await mkdir(path.join(OUT, 'data'), { recursive: true });
  await cp(path.join(ROOT, 'index.html'), path.join(OUT, 'index.html'));
  await cp(path.join(ROOT, 'robots.txt'), path.join(OUT, 'robots.txt'));
  await cp(path.join(ROOT, 'assets'), path.join(OUT, 'assets'), { recursive: true });
  await writeFile(
    path.join(OUT, 'data', 'games.json'),
    JSON.stringify({ generated: new Date().toISOString(), players: playerMap, ratings, config: { chesscomSince: config.chesscomSince ?? null }, games }, (k, v) => (k === '_src' ? undefined : v), 2),
  );
  await writeFile(path.join(OUT, 'data', 'chesscom.json'), JSON.stringify(archive));
  console.log(`Built ${games.length} game(s) from ${files.length} file(s) and ${archive.games.length} archived chess.com game(s) into _site/`);
}

main();
