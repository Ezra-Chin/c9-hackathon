# Data: what is used, what is committed, what stays local

## Licence
The GRID data is NOT in this repo (its license forbids sharing it). Clone it next to this folder:
`git clone https://github.com/cloud9esports/stl-hackathon-2026-grid-starter.git ../grid-data`

What gets committed vs. not:
- `public-data/` (committed): only aggregates, i.e. counts, percentages, box-score stats, match results, spot / zone
  centres and a coarse 40x40 heatmap grid. `teams/` = overview + match history, `utility/` = utility setups,
  `stats/` = players, first contact and weapons (Operator, Odin, ...).
- `pipeline/out/` (git-ignored): the DuckDB database `recon.duckdb` (every validated match, round and event: see
  [database.md](database.md)) and the validation report.
- `web/local-data/` (git-ignored): per-event data: the individual cast positions for the "Dots" view, the kill
  positions per gun for the Weapons "Pinpoint" view (`weapons/{gun}/{teamId}.json`, written by `build_stats.py`) and the
  round-by-round Match Viewer files. They are served only by `npm run dev` and are never copied into
  `npm run build`, so the public site shows the heatmap / a "runs locally" message instead.

## How the website gets the data
`web/src/lib/data.ts` uses Vite's `import.meta.glob` on `public-data/` (the `@data` alias in `web/vite.config.ts`
points at `../public-data`):
- the team list, map and agent reference are bundled into the site;
- each team's overview, utility index (`public-data/utility/{teamId}/index.json`, which maps + agents exist) and
  utility files are emitted as separate JSON files and fetched only when that team is opened.

The dots are fetched from `/local/utility/{teamId}/...`, which a small dev-only plugin in `vite.config.ts` serves
from `web/local-data/`. If that file is missing the page falls back to the heatmap.

## `public-data/` file layout

| Path | Written by | What's in it |
|---|---|---|
| `teams/index.json` | `build_teams.py` | the team list for the sidebar and "+ Add team" (id, name, league, region, maps, series, record) |
| `teams/{teamId}.json` | `build_teams.py` | overview: record, attack/defense round win %, map pool + comps, roster, match history (patch per map), `patches` played and `by_patch` summable slices |
| `maps.json`, `agents.json` | `build_teams.py` | slim copies of the valorant-api.com reference in `pipeline/ref/` (map art + minimap URLs and callouts; agent names, roles and icons) |
| `utility/{teamId}/index.json` | `build_utility.py` | which map + agent combos exist for the team, with cast counts and maps per patch |
| `utility/{teamId}/{map}_{agent}.json` | `build_utility.py` | per ability and side: counts, setup %, spots, 40x40 heatmap, per round type, and per-game cells (with each game's patch) for the match-scope and patch filters |
| `stats/{teamId}.json` | `build_stats.py` | players (K/D/A, ADR, ACS estimate, first kills/deaths, Op), first contact zones per map, `weapons.{gun}` blocks + count cubes (operator, odin, outlaw, marshal), `by_patch` summable slices (incl. each gun's cube as `w.{gun}`) |

Git-ignored, never published: `pipeline/out/` (DuckDB database, validation report), `web/local-data/utility/` (cast positions for the Dots view), `web/local-data/weapons/{gun}/` (kill positions per gun for Pinpoint, each with its patch) and `web/local-data/match/` (round-by-round Match Viewer files). Only `npm run dev` serves `web/local-data/`; `npm run build` never copies it.

**Patch slices.** For the patch filter, `teams/` and `stats/` also hold `by_patch`: the same numbers split per game
patch, as counts only (rounds, kills, heatmap bins, zone counts with coarse centres: a zone centre from fewer than 3
events is snapped to a 5% grid, like every other zone). The website adds them up and works out the percentages.
This added about 9 MB: `public-data/` was ~117 MB (stats 19.6, teams 3.2, utility 94.2) vs ~108 MB before. With
the Weapons tab (four guns, each with its own per-patch cube) stats is now ~27.4 MB, so `public-data/` is ~125 MB.
