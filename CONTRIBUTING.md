# Contributing games

Every game lives in a PGN file under [`pgn/`](pgn/). When you add one, the site
rebuilds and the match appears in the list with the winner and loser shown.

The site matches players to chess.com through the **`White` and `Black` tags**.
Those two tags must hold each player's **chess.com username**. Everything else
follows from that.

## Quick path (games played on chess.com)

1. Open the finished game on chess.com.
2. Click **Share** (the share icon under the board), then the **PGN** tab.
3. Click **Copy** or **Download**.
4. Save it as `pgn/YYYY/YYYY-MM-DD_white_vs_black.pgn`
   (for example `pgn/2026/2026-12-06_alice_vs_bob.pgn`).
5. Open a pull request, or commit directly if you have write access.

chess.com's export already contains the right tags, so for most games you only
need to check the table below and add an `Event` tag if you want the game grouped
under a club event.

## Required tags

| Tag | Format | Notes |
| --- | --- | --- |
| `Date` | `YYYY.MM.DD` | Use `??` for an unknown month or day, e.g. `2026.12.??` |
| `White` | chess.com username | Exactly as on chess.com; case does not matter |
| `Black` | chess.com username | Exactly as on chess.com; case does not matter |
| `Result` | `1-0`, `0-1` or `1/2-1/2` | White won, Black won, draw. `*` (unfinished) is rejected |

The build fails, and the pull request shows a red cross, if any of these is
missing or malformed. The error names the file and the problem.

## Recommended tags

| Tag | Example | Why |
| --- | --- | --- |
| `Link` | `https://www.chess.com/game/live/123456789` | Adds a "View" link on the site. Also used to catch duplicate submissions |
| `Event` | `TBC Chess Club - Winter Ladder` | Groups games by event |
| `Site` | `Chess.com` | |
| `WhiteElo`, `BlackElo` | `1500` | Rating at the time |
| `TimeControl` | `600` or `180+2` | |
| `Termination` | `alice won by checkmate` | |

## Example

```pgn
[Event "TBC Chess Club - Winter Ladder"]
[Site "Chess.com"]
[Date "2026.12.06"]
[White "alice_chess"]
[Black "bob_the_knight"]
[Result "1-0"]
[WhiteElo "1500"]
[BlackElo "1480"]
[TimeControl "600"]
[Link "https://www.chess.com/game/live/123456789"]

1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 1-0
```

A file can hold several games. Put a blank line between them and start each with
its own tag block.

## Club members (players.json)

Every club member is listed in [`players.json`](players.json) with the accounts they play
on. The key is the handle used in the PGN, in lower-case, and chess.com is the only
platform recorded so far:

```json
{
  "davidkazuhiro": {
    "membership": "full",
    "accounts": { "chesscom": "davidkazuhiro" }
  }
}
```

- `membership` is `"full"` or `"extended"`. Full members are ranked: in the Ratings table
  they get a rank number (#1, #2, ...) in order of rating. Extended members, who no longer
  attend TBC, get a rating as soon as they play a game and are listed in rating order with
  everyone else, but have no rank number and do not take up a rank. A player with no
  `membership` is left out of the Ratings table; their games still show in the match list.
- `accounts.chesscom` is the chess.com username. The site shows it as the player's name and
  links it to their chess.com profile. Use the capitalisation chess.com shows.
- `accounts.lichess` is the Lichess username, if the member has one. Members with a Lichess
  username appear in the Lichess part of the game-type selector. We do not store real names.
  Other platforms or attributes can be added next to these later.
- For a player with no chess.com account, set `"accounts": { "chesscom": null }`; the handle is shown
  without a link.
- A player missing from the file still works: the handle from the PGN is shown and linked
  to chess.com. Add them so the profile link and capitalisation are right.

## Rules of thumb

- One game per `Link`. Submitting the same chess.com game twice fails the build.
- File and folder names starting with `_` or `.` are ignored by the site. Use
  `_template.pgn`-style names for drafts. `pgn/_example.pgn` is a reference file
  and does not appear on the site.
- Keep the file extension lower-case `.pgn`.
- Comments, variations and annotations inside the movetext are fine; the site
  only reads the tags.

## Check your file before you push

You need Node 18 or later.

```sh
node scripts/build.mjs
```

It prints how many games were found, or lists each problem. To look at the site
locally afterwards:

```sh
cd _site && python3 -m http.server 8000
# then open http://localhost:8000
```

## How the Club Ranking works

The page has three tabs at the top (OTB, Chess.com, Lichess). Each tab has sub-tabs for its
categories, and only one category is open at a time. The Club Ranking and the match list both
follow the open category. Full members get a rank number; extended members are listed without one.

- **OTB sub-tabs:** games are split by the `TimeControl` tag. `-` (or no tag) is **No Clock**;
  any real time control, such as `600` or `180+2`, goes under **With Clock**, which only appears
  once such a game exists. Each is rated on its own.
- **Chess.com sub-tabs:** Bullet, Blitz, Rapid, Daily and variants such as Chess960.
- **Lichess sub-tabs:** Bullet, Blitz, Rapid, Classical, Correspondence, plus UltraBullet and
  variants once a club game exists in them.

- **OTB:** a club Elo, calculated from the PGN files in `pgn/`. The site replays every game in
  date order. Everyone starts on 1500. K-factors follow FIDE: 40 for a player's first 30 games,
  20 afterwards, and 10 once the player has reached 2400. Rating differences are capped at 400
  points. FIDE's under-18 rule is not applied, since the PGNs carry no age. Every full member is
  listed, those with no OTB games yet on 1500 without a rank at the bottom; extended members
  appear once they have played.
- **Lichess types:** the same idea with Lichess's own ratings (Bullet, Blitz, Rapid, Classical,
  Correspondence, plus UltraBullet and variants once a club game exists in them). Only members
  with `accounts.lichess` in `players.json` appear. A rating shows once the player has played a
  rated game in that category on Lichess.
- **chess.com types:** the players' own chess.com ratings, shown as they are. Nothing is
  calculated by the club. The rating is the player's current chess.com rating for that game
  type. Chess.com publishes none for variants such as Chess960, so there the rating from the
  player's latest club game of that type is used and marked "last game". Played and W-D-L count
  games between club members only.

Games on the same date are applied in file-name order, so putting the date first in the
file name (`YYYY-MM-DD_...`) keeps results predictable. Use a full `Date` rather than
`2026.12.??` where you can.

### Rating tags in the PGN files

Maintainers can write each player's club rating from before the game into the PGN as
`[WhiteClubElo "1520"]` and `[BlackClubElo "1500"]`. The same command adds
`[Termination "<winner> won by checkmate"]` when the last move ends in `#` and the game has
no `Termination` tag yet. Other endings (resignation, time, agreed draw) cannot be read from
the moves, so add those tags by hand; an existing `Termination` is never overwritten:

```sh
node scripts/build.mjs --stamp
```

Contributors do not need to add these tags. The site works them out from the results, and
it ignores the tags when calculating, so a wrong value cannot skew the ratings. The tags
are separate from `WhiteElo` / `BlackElo`, which keep the rating chess.com reports. If a
game is added with an earlier date than existing ones, run the command again to refresh
the tags on later games.
