# Architecture

```mermaid
flowchart LR
  G["GRID data<br/>../grid-data<br/>(.jsonl.zst, licensed, never committed)"] --> I["pipeline/ingest.py<br/>validate maps"]
  I --> O["pipeline/out/<br/>cache + validation report<br/>(git-ignored)"]
  O --> T["build_teams.py"]
  O --> U["build_utility.py"]
  O --> S["build_stats.py"]
  G --> M["build_match.py"]
  T --> P["public-data/<br/>aggregates (committed)"]
  U --> P
  S --> P
  U --> L["web/local-data/<br/>per-event points (git-ignored)"]
  S --> L
  M --> L
  P -->|"import.meta.glob ('@data' alias)"| W["web/ (React + TypeScript, Vite)"]
  L -->|"/local/* - npm run dev only"| W
```

1. **Ingest** (`pipeline/ingest.py`) reads every GRID series once, checks each map is complete (see
   [methodology.md](methodology.md)) and caches a summary per series in `pipeline/out/`.
2. **Build** scripts turn the cache into small JSON files: team overviews, utility setups, player / first contact /
   weapon (Operator, Odin, ...) stats. Shared helpers: `common.py` (paths, zstd / CSV reading, timestamps), `geometry.py` (minimap
   coordinate conversion, callouts, agent names), `grid_events.py` (positions, weapons, damage inside GRID events),
   `economy.py` (round types). `run_all.py` runs every step in order.
3. **Website** (`web/`) bundles `public-data/` at build time and loads each team's files on demand. Per-event views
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

## Code map (`web/src/`)
| Folder | What's in it |
|---|---|
| `lib/` | data loading (`data.ts`), URL routing + saved teams (`state.ts`), round types (`economy.ts`), callout label layout |
| `components/` | shared UI: sidebar, minimap, heatmap, map card, callout labels, round-type filter |
| `features/<tab>/` | one folder per top-nav tab: `team` (page shell, Overview, habits), `matches` (incl. Match Viewer), `maps`, `players`, `utility`, `weapons` |
| `styles/` | global styles |
