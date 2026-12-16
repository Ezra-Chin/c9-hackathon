# Data: what is used and where it lives (nothing derived from GRID is committed)

## Licence
The GRID data licence forbids making the data "or any part or derivative of it" available to third parties,
including by committing it to a public or shared repository, and asks projects to load the data from the official
starter repo rather than bundle it. So **nothing in this repo comes from the GRID data**: no raw files, no database, no
generated JSON. `make db` loads a local clone of the starter repo (`../grid-data` next to this folder, or wherever
`GRID_DATA_DIR` points; see the README's "Quick start for judges") into one database on your own machine.
Screenshots and charts in `docs/` are outputs of the project, which the licence allows showing to judges.

What exists locally (all git-ignored, all under `pipeline/out/`):
- `recon.duckdb`: the DuckDB database (every validated match, round and event: see [database.md](database.md)).
- `uploads/{series id}/`: match files a coach added with **⬆ Upload match** (kept so `make db` can rebuild them).
- `validation_report.md` / `.json`: valid / skipped maps and why.

Nothing else is generated. There are no pre-built JSON files any more: every page is worked out from the database
when it is asked for, by the local API, and only sent to the browser on the same computer (the API listens on
127.0.0.1 only; `web/dist/` holds no data).

## How the website gets the data
`web/src/lib/data.ts` fetches everything from `/api/...` (Vite passes it on to the local API, `pipeline/api.py`):
- at start-up `/api/meta`: the team list and the map + agent reference;
- when a team is opened: its overview (`/api/teams/{id}`), stats (`/api/stats/{id}`), utility index
  (`/api/utility/{id}`) and, per click, one utility summary, the Dots points, the Weapons pinpoints or a Match Viewer
  game.

Answers are cached by the API (per data version) and by the page (until the next upload), so a second visit is
instant. Endpoint list: [architecture.md](architecture.md#endpoints).

## What each answer holds

| Endpoint | Worked out by | What's in it |
|---|---|---|
| `/api/meta` | `queries/teams.py` | the team list for the sidebar and "+ Add team" (id, name, league, region, maps, series, record) and slim copies of the valorant-api.com reference in `pipeline/ref/` (map art + minimap URLs and callouts; agent names, roles and icons) |
| `/api/teams/{id}` | `queries/teams.py` | overview: record, attack/defense round win %, map pool + comps, roster, match history (patch per map), `patches` played and `by_patch` summable slices |
| `/api/utility/{id}` | `queries/utility.py` | which map + agent combos exist for the team, with cast counts and maps per patch |
| `/api/utility/{id}/{map}_{agent}.json` | `queries/utility.py` | per ability and side: counts, setup %, spots, 40x40 heatmap, per round type, and per-game cells (with each game's patch) for the match-scope and patch filters |
| `/api/stats/{id}` | `queries/stats.py` | players (K/D/A, ADR, ACS estimate, first kills/deaths, Op), first contact zones per map, `weapons.{gun}` blocks + count cubes (operator, odin, outlaw, marshal), `by_patch` summable slices (incl. each gun's cube as `w.{gun}`) |
| `/api/utility/.../points`, `/api/weapons/{gun}/{id}`, `/api/match/...` | `queries/utility.py`, `stats.py`, `match.py` | per-event data: cast positions for the Dots view, kill positions per gun for Pinpoint (each with its patch), round-by-round Match Viewer games |

**Patch slices.** For the patch filter, the team and stats answers also hold `by_patch`: the same numbers split per
game patch, as counts only (rounds, kills, heatmap bins, zone counts with coarse centres: a zone centre from fewer
than 3 events is snapped to a 5% grid, like every other zone). The website adds them up and works out the percentages.
