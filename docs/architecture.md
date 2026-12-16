# Architecture

Everything runs on one computer and nothing is online: the browser talks to a small local Python API, which works
every number out **live** from one DuckDB database file. One command (`make dev`) starts both.

```mermaid
flowchart LR
  G["GRID data<br/>../grid-data<br/>(.jsonl.zst + meta CSVs, licensed, never committed)"] -->|"make db"| I["pipeline/ingest.py<br/>read once, validate maps"]
  UP["Coach: ⬆ Upload match<br/>(events file + optional<br/>ability supplement)"] -->|"POST /api/upload"| A
  A -->|"ingest.load_one()<br/>same validation"| I
  I --> D[("pipeline/out/recon.duckdb<br/>DuckDB: series, games, rounds,<br/>kills, damage, casts, economy...<br/>(git-ignored)")]
  D -->|"SQL, read-only"| Q["pipeline/queries/<br/>teams · stats · utility · match"]
  Q --> A["pipeline/api.py<br/>FastAPI on 127.0.0.1:8787<br/>in-memory cache per data version"]
  A -->|"/api/... JSON"| V["Vite dev server<br/>localhost:5173<br/>(proxies /api)"]
  V --> W["Browser: web/ (React + TypeScript)"]
  D -. "SQL, read-only" .-> J["DataGrip / PyCharm<br/>Database tool window"]
  subgraph one["this computer (nothing online)"]
    I
    D
    Q
    A
    V
    W
    J
  end
```

    browser  --/api/...-->  Vite (localhost:5173)  --proxy-->  API (127.0.0.1:8787)  --SQL-->  recon.duckdb
                                                               ^ upload: validate + load one match (ingest.load_one)

1. **Ingest** (`pipeline/ingest.py`, `make db`) reads every GRID match file once (in parallel), checks each map is
   complete (see [methodology.md](methodology.md)) and loads everything into one DuckDB database,
   `pipeline/out/recon.duckdb`: series, maps, teams, rosters, rounds, per-team economy, per-player loadouts and box
   scores, every kill, damage event, ability cast (main feed + ability supplement) and spike event, plus the
   validation log. Skipped maps stay in the database, flagged. Re-runs only read new or changed matches (and the
   coach's uploads in `pipeline/out/uploads/`, so a rebuilt database keeps them). Schema, diagram and example SQL:
   [database.md](database.md). `feed.py` replays a feed round by round (with GRID's undo events applied); `db.py`
   holds the schema.
2. **Local API** (`pipeline/api.py`, FastAPI + uvicorn, bound to 127.0.0.1 only) answers every request the website
   makes by querying the database (SQL for the joins / counts, Python for the rest) through `pipeline/queries/`:
   `teams.py` (team list, overviews, match history, per-patch slices), `stats.py` (players, first contact, Weapons tab,
   pinpoints), `utility.py` (utility spots per map + agent, dots), `match.py` (Match Viewer). Shared helpers:
   `common.py` (paths, zstd reading, timestamps), `geometry.py` (minimap coordinate conversion, callouts, agent names),
   `grid_events.py` (positions, weapons, damage inside GRID events), `economy.py` (round types).
   - It holds **one read-only connection**, so DataGrip can stay connected read-only at the same time. An upload
     closes it, opens the file read-write just for the load, and reopens read-only ([database.md](database.md)).
   - Results are cached in memory, keyed by a **data version** that goes up on every upload, so pages are instant
     after the first visit and a new match / team / patch shows up immediately. Cloud9 and Cloud9 GC are worked out
     right after start.
   - `POST /api/upload` saves the files to `pipeline/out/uploads/{series}/`, runs the same reader + validation as
     `make db` (`ingest.load_one`), replaces the series if it was already loaded (the app asks first) and answers
     with a report: teams (new ones flagged), maps loaded vs skipped with reasons, patch, rounds.
3. **Website** (`web/`) loads `/api/meta` (team list + map / agent reference) at start, then each team's files when a
   coach opens it (`src/lib/data.ts`). Vite passes `/api` on to the API (`vite.config.ts`). If the API isn't running
   the site shows "Start Recon with make dev". After an upload it reloads the team list, forgets its cache and
   re-renders, without reloading the page. `web/scripts/dev.mjs` starts the API and Vite together (Ctrl+C stops both);
   `make dev`, `npm run dev` and PyCharm's run configurations all use it (or the "Recon: app" compound).

### Endpoints
| Endpoint | What |
|---|---|
| `GET /api/meta` | team list, map + agent reference, data version |
| `GET /api/teams/{team}` | overview, map pool, roster, match history, `patches` + `by_patch` slices |
| `GET /api/stats/{team}` | players, first contact, `weapons.{gun}` blocks + count cubes, `by_patch` slices |
| `GET /api/utility/{team}` | which map + agent utility summaries exist (`entries`) |
| `GET /api/utility/{team}/{map}_{agent}.json` | one utility summary (per ability / side / round type, per-game cells) |
| `GET /api/utility/{team}/{map}_{agent}.json/points` | the raw cast points for the Dots view |
| `GET /api/weapons/{gun}/{team}` | every kill with that gun, both positions (Pinpoint view) |
| `GET /api/match/index` | every game the Match Viewer can open |
| `GET /api/match/{series}_{game}.json` | one game, round by round |
| `POST /api/upload` | multipart: `events` (required), `supplement` (optional), `replace` (true/false) |
| `GET /api/health`, `/api/docs` | is it up; interactive API docs |

The JSON shapes are exactly the ones the old pre-built JSON files had: when the API replaced them, every file of a
full build (9,518 of them: all 160 teams' overviews and stats, all 3,158 utility summaries + dot files, 640 pinpoint
files, 2,078 Match Viewer games and the indexes) was compared with the API's answer and was JSON-identical, also after
deleting a match from the database and uploading it again through the app.

## Web app routes
Every view has its own hash URL, so back/forward, reload and sharing a link all work:

    #/team/3429/overview                         team overview + top habits
    #/team/3429/matches                          match history
    #/team/3429/matches/2972936/2?r=7            match page, map 2, round 7
    #/team/3429/matches/2972936/2/utility        all utility in that map
    #/team/3429/maps/haven                       one map (add ?side=attacker / defender)
    #/team/3429/players/174466                   one player
    #/team/3429/utility?map=haven&agent=cypher   utility tab, prefiltered
    #/team/3429/utility?map=haven&agent=cypher&scope=last            only the last game on Haven
    #/team/3429/utility?map=haven&agent=cypher&games=2972924_2,2972883_1   a custom pick of games
    #/team/3429/weapons?map=lotus                Weapons tab (Operator) on one map
    #/team/3429/weapons?gun=odin&map=lotus       same for the Odin (gun=operator|odin|outlaw|marshal)
    #/team/3429/weapons?fb=1&view=heat&pos=victim    first kills only, heatmap of where the victims were
    #/team/3429/operator                         old link, still works (opens Weapons)
    #/team/3429/maps?patches=12.07,12.08         any team view, counting only those patches (kept on every link)

## Code map (`web/src/`)
| Folder | What's in it |
|---|---|
| `lib/` | data loading (`data.ts`), URL routing + saved teams (`state.ts`), round types (`economy.ts`), callout label layout, patch filter (`patch.ts` selection + labels, `patchContext.ts` shared state, `patchViews.ts` adds up per-patch slices incl. every gun's weapon block, `round.ts` Python-style rounding) |
| `components/` | shared UI: sidebar, minimap, heatmap, map card, callout labels, round-type filter, patch picker |
| `features/<tab>/` | one folder per top-nav tab: `team` (page shell, Overview, habits), `matches` (incl. Match Viewer), `maps`, `players`, `utility`, `weapons` |
| `styles/` | global styles |

## Patch filter (how it works)
Every map record carries its game patch (`patch` "12.07", `patch_major` "12"): `ingest.py` reads GRID's
`titleVersion` from the feed and falls back to `meta/games.csv` (column `patch`). The API's team and stats answers
then hold, next to the usual numbers, **summable per-patch slices** (`by_patch` in `/api/teams/{id}` and
`/api/stats/{id}`: only counts, rounds, heatmap bins, zone counts, time histograms) and every per-game utility cell
has its game's patch.

`TeamPage` reads `?patches=`, and `lib/patchViews.ts` rebuilds the team file and stats file for that selection by
adding up the slices and working out every % / rate in the browser (Python-style rounding, `lib/round.ts`). With
"All patches" the API's answers are used unchanged. Tabs just receive the filtered `team` / `stats`;
the Utility tab adds up per-game cells of games on the selected patches (`utilityScope.ts`). New stats tabs
(e.g. a generic Weapons tab) get filtering for free if they read from `stats` (or add their own counts to
`patch_slice()` in `pipeline/queries/stats.py` and sum them in `combineStats()`).

Check: with Recon running, `make check-patches` (`cd web && npm run check:patches`) asks the API for every team,
adds up every patch and compares with the All numbers (3.4 M values; must print OK).