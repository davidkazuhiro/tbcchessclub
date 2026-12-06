# TBC Chess Club

Match results for the TBC Chess Club, published at
<https://david.somers-harris.com/tbcchessclub/>.

The site lists every game found in [`pgn/`](pgn/), showing the winner and loser
for each. Players are matched to their chess.com accounts through the PGN
`White` and `Black` tags.

**Adding games:** see [CONTRIBUTING.md](CONTRIBUTING.md).

## How it works

```
pgn/*.pgn  ──►  scripts/build.mjs  ──►  _site/data/games.json  ──►  index.html + assets/app.js
```

- `scripts/build.mjs` reads every PGN, validates the tags, and writes
  `games.json`. It has no dependencies beyond Node.
- `.github/workflows/pages.yml` runs the build on every push and pull request.
  On `main` it also deploys to GitHub Pages.
- The page itself is plain HTML, CSS and JavaScript with relative URLs, so it
  works under the `/tbcchessclub/` path.

## chess.com history

Games between club members are kept in two places, so visitors only load the current month:

- **Archive (in this repository):** `archive/chesscom/YYYY-MM.pgn` holds every chess.com game
  where both players are club members, from the start of their histories to the end of last
  month. `archive/chesscom/manifest.json` records how far it goes. The build turns it into
  `data/chesscom.json`.
- **Live (in the visitor's browser):** `assets/chesscom.js` asks chess.com's public API only
  for the months after the archive. Finished months are cached in the browser.

Each archived game is the PGN chess.com provides, plus three tags: `TimeClass` (bullet, blitz,
rapid, daily), `Rules` (`chess`, `chess960`, ...) and `EndUnix` (when it ended). The page
filters by these, together with OTB.

**Keeping the archive current** (`.github/workflows/sync-chesscom.yml`): it runs on the 2nd
of every month, whenever `players.json` changes (a new member has older games to fetch), and
on demand from the Actions tab. It commits any changes and redeploys the site. To run it by
hand: `node scripts/sync-chesscom.mjs`.

Until the monthly sync runs, the live part covers the extra month, so nothing goes missing.
`config.json` → `chesscomSince` is only used when there is no archive.

## Lichess

Lichess games are loaded live in the visitor's browser (`assets/lichess.js`), with no archive in
the repository. For every pair of members who have `accounts.lichess` in `players.json`, it asks
Lichess for the games between those two (one request at a time, as Lichess asks). Lichess's
current ratings come from its public profile API, fetched the first time a Lichess type is
opened. If the volume of games grows, an archive like the chess.com one can be added.

## Game viewer

Each match has a **View** button that opens the game on the page, with move list, clocks, keyboard
navigation and a menu entry for analysis on Lichess. It uses
[lichess-pgn-viewer](https://github.com/lichess-org/pgn-viewer) 2.4.5 (GPL-3.0), copied unmodified into
`assets/vendor/lichess-pgn-viewer/` and loaded only when a game is first opened. OTB and archived chess.com
games carry their PGN in the built data; current-month chess.com games use the PGN from the chess.com API;
Lichess games are fetched from Lichess when opened. The ↗ link opens the game on its own site.

## Stockfish analysis

Inside an open game, **Analyse game** runs Stockfish 19 (lite, single-threaded WebAssembly, GPL-3.0) in a
Web Worker in the visitor's browser. The engine files are copied unmodified into
`assets/vendor/stockfish/` and load only when the button is pressed (about 1.9 MB, then cached by the
browser). Every position is searched to depth 13, capped at one second, which takes roughly 10 to 30 seconds
for a typical game. The result is an evaluation bar and the best move (drawn as an arrow) for the position
on the board, an evaluation graph (tap to jump), accuracy per player and the list of mistakes and blunders.
Mistakes use Lichess's thresholds, measured in win chance: 10 points is an inaccuracy, 20 a mistake, 30 a
blunder. Accuracy is the plain mean of the move accuracies, so it will not match Lichess's own figure
exactly. The pure calculations are in `assets/analysis.js` and are tested in `test/analysis.test.mjs`, which
also runs the engine itself. The multi-threaded engines are not used because GitHub Pages cannot send the
headers they need.

## Rankings

The page has OTB, Chess.com and Lichess tabs with a sub-tab for each category. The Club Ranking follows the open category: club Elo for OTB (calculated, `assets/rating.js`),
and the platform's own ratings for the chess.com and Lichess types (read from the public APIs, not calculated).

Tests: `node test/chesscom.test.mjs`, `node test/sync.test.mjs` and `node test/rating.test.mjs` and `node test/lichess.test.mjs`.

## One-time setup

1. Create the repository `tbcchessclub` and push this folder to `main`.
2. In the repository, open **Settings → Pages** and set **Source** to
   **GitHub Actions**.
3. The custom domain is inherited from your user site. If `david.somers-harris.com`
   is the custom domain of your `<username>.github.io` repository, this project
   is served at `david.somers-harris.com/tbcchessclub` with no further DNS work.
   Do not add a `CNAME` file to this repository.

## Local preview

```sh
node scripts/build.mjs
cd _site && python3 -m http.server 8000
```
