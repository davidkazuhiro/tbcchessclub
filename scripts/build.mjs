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
  for (const line of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const m = line.match(/^\s*\[(\w+)\s+"((?:[^"\\]|\\.)*)"\s*\]\s*$/);
    if (m) {
      if (!cur || cur.hasMoves) {
        cur = { tags: {}, hasMoves: false };
        games.push(cur);
      }
      cur.tags[m[1]] = m[2].replace(/\\(["\\])/g, '$1');
    } else if (line.trim() && cur) {
      cur.hasMoves = true;
    }
  }
  return games;
}

const num = (v) => (v && /^\d+$/.test(v) ? Number(v) : null);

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
    playerMap[handle.toLowerCase()] = {
      name: info.name || handle,
      chesscom: info.chesscom === null ? null : (info.chesscom || handle),
    };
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
      if (t.Link) {
        if (seenLinks.has(t.Link)) fail(label, `duplicate of ${seenLinks.get(t.Link)} (same [Link])`);
        else seenLinks.set(t.Link, label);
      }
      if (!t.White || !t.Black || !RESULTS.has(t.Result || '')) return;

      const winner = t.Result === '1-0' ? t.White : t.Result === '0-1' ? t.Black : null;
      const loser = t.Result === '1-0' ? t.Black : t.Result === '0-1' ? t.White : null;
      games.push({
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

  if (errors.length) {
    console.error(`\n${errors.length} problem(s) found:\n`);
    for (const e of errors) console.error(`  - ${e}`);
    console.error('\nSee CONTRIBUTING.md for the PGN format.\n');
    process.exit(1);
  }

  games.sort((a, b) => b.date.localeCompare(a.date) || a.file.localeCompare(b.file));

  await rm(OUT, { recursive: true, force: true });
  await mkdir(path.join(OUT, 'data'), { recursive: true });
  await cp(path.join(ROOT, 'index.html'), path.join(OUT, 'index.html'));
  await cp(path.join(ROOT, 'robots.txt'), path.join(OUT, 'robots.txt'));
  await cp(path.join(ROOT, 'assets'), path.join(OUT, 'assets'), { recursive: true });
  await writeFile(
    path.join(OUT, 'data', 'games.json'),
    JSON.stringify({ generated: new Date().toISOString(), players: playerMap, games }, null, 2),
  );
  console.log(`Built ${games.length} game(s) from ${files.length} file(s) into _site/`);
}

main();
