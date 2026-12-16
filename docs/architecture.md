# Architecture

```mermaid
flowchart LR
  G["GRID data<br/>../grid-data<br/>(.jsonl.zst + meta CSVs, licensed, never committed)"] --> I["pipeline/ingest.py<br/>read once, validate maps"]
  I --> D[("pipeline/out/recon.duckdb<br/>DuckDB: series, games, rounds,<br/>kills, damage, casts, economy...<br/>(git-ignored)")]
  D --> T["build_teams.py"]
  D --> U["build_utility.py"]
  D --> S["build_stats.py"]
  D --> M["build_match.py"]
  D -. "SQL" .-> J["DataGrip / PyCharm<br/>Database tool window"]
  T --> P["public-data/<br/>aggregates (git-ignored,<br/>built by make data)"]
  U --> P
  S --> P
  U --> L["web/local-data/<br/>per-event points (git-ignored)"]
  S --> L
  M --> L
  P -->|"import.meta.glob ('@data' alias)"| W["web/ (React + TypeScript, Vite)"]
  L -->|"/local/* - npm run dev only"| W
```

1. **Ingest** (`pipeline/ingest.py`) reads every GRID match file once (in parallel), checks each map is complete
   (see [methodology.md](methodology.md)) and loads everything into one DuckDB database,
   `pipeline/out/recon.duckdb`: series, maps, teams, rosters, rounds, per-team economy, per-player loadouts and box
   scores, every kill, damage event, ability cast (main feed + ability supplement) and spike event, plus the
   validation log. Skipped maps stay in the database, flagged. Re-runs only read new or changed matches.
   Schema, diagram and example SQL: [database.md](database.md). `feed.py` replays a feed round by round
   (with GRID's undo events applied); `db.py` holds the schema.
2. **Build** scripts query the database (SQL for the joins / counts, Python for the rest) and write small JSON
   files: team overviews, utility setups, player / first contact / weapon (Operator, Odin, ...) stats, Match Viewer
   files. Shared helpers: `common.py` (paths, zstd reading, timestamps), `geometry.py` (minimap coordinate
   conversion, callouts, agent names), `grid_events.py` (positions, weapons, damage inside GRID events),
   `economy.py` (round types). `run_all.py` runs every step in order.
3. **Website** (`web/`) bundles the locally built `public-data/` at build time (no data yet: it shows a "run make
   data first" page) and loads each team's files on demand. Per-event views
   (dots, pinpoints, Match Viewer) read `web/local-data/` through a dev-only server route, so they never reach the public
   build.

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
`titleVersion` from the feed and falls back to `meta/games.csv` (column `patch`). The public files then store, next
to the usual numbers, **summable per-patch slices** (`by_patch` in `teams/{id}.json` and `stats/{id}.json`: only
counts, rounds, heatmap bins, zone counts, time histograms) and every per-game utility cell has its game's patch.

`TeamPage` reads `?patches=`, and `lib/patchViews.ts` rebuilds the team file and stats file for that selection by
adding up the slices and working out every % / rate in the browser (Python-style rounding, `lib/round.ts`). With
"All patches" the pipeline's own files are used unchanged. Tabs just receive the filtered `team` / `stats`;
the Utility tab adds up per-game cells of games on the selected patches (`utilityScope.ts`). New stats tabs
(e.g. a generic Weapons tab) get filtering for free if they read from `stats` (or add their own counts to
`patch_slice()` in `build_stats.py` and sum them in `combineStats()`).

Check: `cd web && npm run check:patches` adds up every patch for every team and compares with the All numbers
(3.1 M values; must print OK).