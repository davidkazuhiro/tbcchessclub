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
