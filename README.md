# Recon: VALORANT scouting tool for Cloud9

Recon turns GRID's official VALORANT match data into a scouting report a coach can click through: how a team plays each
map, where its sentinels and controllers set up, who opens rounds, where the Operator sits, and what happened round by
round. Built for the Cloud9 x JetBrains "Sky's The Limit" Hackathon 2026, Category 1 (VALORANT).

![Cloud9 GC overview: record, top habits and map pool](docs/screenshots/overview.png)

| Utility: where Cypher sets up on Haven | Match Viewer: round by round |
|---|---|
| ![Utility tab](docs/screenshots/utility.png) | ![Match Viewer](docs/screenshots/match-viewer.png) |
| **Weapons: every Operator kill on Haven** | **Maps: first contact on Haven** |
| ![Weapons tab](docs/screenshots/weapons.png) | ![Map page](docs/screenshots/maps.png) |

## What a coach gets
Pick any of the 160 teams in the data (the sidebar starts with Cloud9 and Cloud9 GC). A **patch filter** next to the
team name (`Patches: All ▾`, grouped by 10.x / 11.x / 12.x / 13.x) narrows every tab to the patches you pick. Each team has six tabs:
- **Overview**: record, attack/defense round win %, map pool with usual comps, roster, and 4 automatic **top habits**
  (each with its sample size and a link to the evidence).
- **Matches**: full match history with the patch of every map (sort by date or patch, group by big patch); open a match for the round-by-round **Match Viewer** and every ability cast in a game.
- **Maps**: one page per map with pistols, comps, results and **first contact** (where first kills and deaths happen).
- **Players**: agent first, then player: K/D/A, ADR, ACS estimate, first kills/deaths, Op kills and buy rate.
- **Utility**: where a sentinel or controller stands for each ability, filtered by map, agent, side, ability,
  **round type** (pistol / eco / force / full buy) and **which matches** (all, last, or a custom pick).
- **Weapons**: pick a gun (Operator, Odin, Outlaw, Marshal): kills by player, side and timing, how often it's held,
  and a heatmap or pinpoint map of every kill with it.

Every view has its own URL, so a coach can share a link to exactly what they're looking at.
Full tour: [docs/features.md](docs/features.md).

## Built with JetBrains
- **PyCharm** is the one IDE for the whole project: the Python data pipeline (`pipeline/`) and the TypeScript / React
  web app (`web/`). The project files are committed in [`.idea/`](.idea), so it opens ready to go: the `.venv`
  interpreter, `pipeline/` marked as a source root, and the big generated folders excluded from indexing.
- **Run configurations**, shared in [`.idea/runConfigurations/`](.idea/runConfigurations): one click for each pipeline
  step (ingest into DuckDB, teams, utility, stats, Match Viewer files), the whole pipeline, and the web app's dev server,
  type-check + lint and production build.
- **Database tools** (DataGrip / PyCharm's Database tool window): the pipeline's DuckDB database opens as a data
  source; [`docs/queries/examples.sql`](docs/queries/examples.sql) has ready-to-run scouting queries
  ([how to connect](docs/database.md#open-it-in-datagrip)).
- **Git integration**: the repo was published with *Share Project on GitHub* and is committed from the IDE's Git tools.
- TODO (Ezra): how Junie / AI Assistant were used.

## Quick start for judges
The GRID data is licensed for the hackathon only, so this repo contains **no GRID data and nothing derived from it**
(see [Data licence](#data-licence)). You build Recon's data on your own machine from the official starter repo.
You need git, `make`, Python 3.10+ and Node 20.19+ (or 22.12+).

```bash
# 1. this repo and the official GRID starter repo, side by side
git clone https://github.com/Ezra-Chin/c9-hackathon.git recon
git clone --filter=blob:none --sparse https://github.com/cloud9esports/stl-hackathon-2026-grid-starter.git grid-data
git -C grid-data sparse-checkout set val val-ability-supplements meta

# 2. install, build the data, run
cd recon
make setup        # .venv + Python packages (incl. DuckDB) + npm packages
make data         # GRID files -> pipeline/out/recon.duckdb -> public-data/ + web/local-data/  (~8 min)
make dev          # website on http://localhost:5173
```

- Expect about **8 minutes** for `make data` the first time (re-runs take ~1.5 min) and about **2 GB** of disk for the
  GRID data plus **~425 MB** for the database and ~130 MB for the generated JSON.
- GRID data somewhere else? `GRID_DATA_DIR=/path/to/grid-data make data` (or `pipeline/run_all.py --grid PATH`).
- Open the site before `make data` and it shows a "run make data first" page instead of the app.
- Other targets: `make db` (only load / update the database), `make data-quick` (Cloud9 teams only), `make match`
  (also the local-only Match Viewer files, ~300 MB), `make build`, `make check`. In PyCharm, use the shared run
  configurations instead.
- All match data lives in one local DuckDB file, `pipeline/out/recon.duckdb`, which you can open and query in DataGrip
  or PyCharm: [docs/database.md](docs/database.md).

## Repo map
```
recon/
├── pipeline/        Python: GRID data -> DuckDB (ingest) -> summary JSON (build_teams, build_utility, build_stats, build_match)
├── public-data/     generated aggregates the website reads (built by `make data`, git-ignored)
├── web/             the website: React + TypeScript + Vite
│   └── src/         lib/ (data, routing), components/ (shared UI), features/<tab>/, styles/
├── docs/            features, methodology, data notes, architecture, screenshots, original design mockup
├── .idea/           PyCharm project + shared run configurations
└── Makefile         setup / data / dev / build / check
```
More: [pipeline/README.md](pipeline/README.md), [web/README.md](web/README.md), [docs/architecture.md](docs/architecture.md),
[docs/database.md](docs/database.md) (the DuckDB schema + example SQL),
[docs/design/](docs/design) (the original design mockup).

## Data licence
- The GRID data licence forbids sharing the data **or any part or derivative of it**, including committing it to a public
  repo, and asks projects to load it from the official starter repo instead of bundling it. So this repo holds **only
  code, docs and screenshots**: no GRID files, no database and no generated data (not even aggregates).
- `make data` builds everything locally from your own clone of the starter repo: the DuckDB database
  (`pipeline/out/`), the aggregates the website reads (`public-data/`) and the per-event views (`web/local-data/`:
  utility dots, Weapons pinpoints, Match Viewer). All three are git-ignored, and `web/local-data/` is only served by
  `npm run dev`, never copied into a build.
- Screenshots in `docs/screenshots/` are outputs of the project, shown for judging.
- Map and agent art and callouts: [valorant-api.com](https://valorant-api.com) (the copy in `pipeline/ref/` is public
  data, not GRID). Code: MIT, see [LICENSE](LICENSE) (the GRID data is not covered by it).

Details: [docs/data.md](docs/data.md).

## How the numbers are made
2,046 maps pass validation (both teams, sides and winners for every round, all agents, kills, buy-phase snapshot, a real
final score). Box scores were checked against GRID's own scoreboard (896 of 911 player-maps match exactly). Round types
come from the end-of-buy loadout values. Every claim on screen shows its sample.
Full notes, formulas and thresholds: [docs/methodology.md](docs/methodology.md).

**Honest limits:** positions are only known when something happens (no continuous tracking), and a utility position is
where the caster stood, not where the utility landed.
