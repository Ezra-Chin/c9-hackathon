# Recon: VALORANT scouting tool for Cloud9

Recon turns GRID's official VALORANT match data into a scouting report a coach can click through: how a team plays each
map, where each agent sets up their utility, who opens rounds, where the Operator sits, and what happened round by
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
- **Utility**: where each agent stands for each ability, filtered by map, agent, side, ability,
  **round type** (pistol / eco / force / full buy / bonus) and **which matches** (all, last, or a custom pick).
- **Weapons**: pick a gun (Operator, Odin, Outlaw, Marshal): kills by player, side and timing, how often it's held,
  and a heatmap or pinpoint map of every kill with it.

Every view has its own URL, so a coach can share a link to exactly what they're looking at.
**⬆ Upload match** (sidebar) adds a new GRID match file: Recon checks it with the same rules as the starter data, loads
it into the local database and every page updates straight away, including brand-new teams and patches.
Full tour: [docs/features.md](docs/features.md).

**Everything runs on your own computer, nothing is online:** the website asks a small local Python API, which works
every number out live from one DuckDB database file ([docs/architecture.md](docs/architecture.md)).

## Built with JetBrains
- **PyCharm** is the one IDE for the whole project: the Python data pipeline (`pipeline/`) and the TypeScript / React
  web app (`web/`). The project files are committed in [`.idea/`](.idea), so it opens ready to go: the `.venv`
  interpreter, `pipeline/` marked as a source root, and the big generated folders excluded from indexing.
- **Run configurations**, shared in [`.idea/runConfigurations/`](.idea/runConfigurations): **Recon: app** (the local
  API + the website, as a compound so the API runs in PyCharm's Python runner and can be debugged), Recon: API, the
  ingest into DuckDB, and the web app's dev server, type-check + lint, patch sum check and production build.
- **Database tools** (DataGrip / PyCharm's Database tool window): the pipeline's DuckDB database opens as a data
  source; [`docs/queries/examples.sql`](docs/queries/examples.sql) has ready-to-run scouting queries
  ([how to connect](docs/database.md#open-it-in-datagrip)).
- **Git integration**: the repo was published with *Share Project on GitHub* and is committed from the IDE's Git tools.
- TODO (Ezra): how Junie / AI Assistant were used.

## Quick start for judges
The GRID data is licensed for the hackathon only, so this repo contains **no GRID data and nothing derived from it**
(see [Data licence](#data-licence)). Recon downloads it from GRID's official starter repo onto your machine.

```bash
git clone https://github.com/Ezra-Chin/c9-hackathon.git recon
cd recon
docker compose up        # or: podman compose up
```
Then open http://localhost:8787. The first run downloads the GRID data and builds the database: about **20 minutes**
(~14 min download at ~2.5 MB/s, ~6 min database) and **~2.8 GB** of disk (2 GB data, 0.4 GB database,
0.35 GB image). Later starts take a few seconds.

- Already have the GRID data? `RECON_GRID_DATA=/path/to/grid-data docker compose up` skips the download.
- Another port: `RECON_PORT=8790 docker compose up`. Recon only listens on this computer (127.0.0.1).
- Data, database, uploads and Playbook boards live in Docker volumes and survive restarts.
  `docker compose down -v` deletes them.

### Without Docker
You need git, `make`, Python 3.10+ and Node 20.19+ (or 22.12+).

```bash
# 1. this repo and the official GRID starter repo, side by side
git clone https://github.com/Ezra-Chin/c9-hackathon.git recon
git clone --filter=blob:none --sparse https://github.com/cloud9esports/stl-hackathon-2026-grid-starter.git grid-data
git -C grid-data sparse-checkout set val val-ability-supplements meta

# 2. install, load the data, run
cd recon
make setup        # .venv + Python packages (DuckDB, FastAPI) + npm packages
make db           # GRID files -> pipeline/out/recon.duckdb  (~6 min the first time)
make dev          # local API + website: open http://localhost:5173  (Ctrl+C stops both)
```

- `make db` takes about **6 minutes** the first time (re-runs only read new matches) and needs about **2 GB** of disk
  for the GRID data plus **~425 MB** for the database. Nothing else is generated: the pages are worked out live.
- GRID data somewhere else? `GRID_DATA_DIR=/path/to/grid-data make db` (or `pipeline/ingest.py --grid PATH`).
- `make dev` starts two things on this computer only: the API on `127.0.0.1:8787` (reads the database) and the
  website on `localhost:5173` (passes `/api` on to it). Without the API the site says "start Recon with make dev"; with
  an empty database it says "run make db" (and offers the upload button).
- Add more matches any time with **⬆ Upload match** in the app (the events file `events_<id>_grid.jsonl.zst`, plus
  the optional ability supplement `<id>.jsonl.zst`). Uploaded files are kept in `pipeline/out/uploads/` (git-ignored).
- Other targets: `make api` (only the API), `make build` + `make serve` (production build served by the API on
  :8787), `make check`, `make check-patches`. In PyCharm, use the shared run configurations instead.
- All match data lives in one local DuckDB file, `pipeline/out/recon.duckdb`, which you can open and query in DataGrip
  or PyCharm (read-only, also while Recon runs): [docs/database.md](docs/database.md).

## Repo map
```
recon/
├── pipeline/        Python: GRID data -> DuckDB (ingest.py), the local API (api.py) and its live queries (queries/)
│   └── out/         recon.duckdb, uploaded match files, validation report (git-ignored)
├── web/             the website: React + TypeScript + Vite (scripts/dev.mjs starts API + website)
│   └── src/         lib/ (data, routing), components/ (shared UI), features/<tab>/, styles/
├── docs/            features, methodology, data notes, architecture, screenshots, original design mockup
├── docker/          entrypoint.sh: first-run download + database, then serve (Dockerfile, docker-compose.yml at the top)
├── .idea/           PyCharm project + shared run configurations
└── Makefile         setup / db / dev / api / build / serve / check / docker
```
More: [pipeline/README.md](pipeline/README.md), [web/README.md](web/README.md), [docs/architecture.md](docs/architecture.md),
[docs/database.md](docs/database.md) (the DuckDB schema + example SQL),
[docs/design/](docs/design) (the original design mockup).

## Data licence
- The GRID data licence forbids sharing the data **or any part or derivative of it**, including committing it to a public
  repo, and asks projects to load it from the official starter repo instead of bundling it. So this repo holds **only
  code, docs and screenshots**: no GRID files, no database and no generated data (not even aggregates).
- `make db` loads your own clone of the starter repo into one local DuckDB file (`pipeline/out/`, git-ignored), and
  uploads land there too. Nothing derived is written anywhere else: the local API works out each page from the database
  when it is asked, and sends it only to the browser on the same computer (it listens on 127.0.0.1 only). A
  production build (`web/dist/`) holds no data at all.
- The Docker image holds code only (`.dockerignore` keeps data out). The data is downloaded and the database built at
  first run, into Docker volumes on your machine, and the port is published on 127.0.0.1 only. The image is never
  published.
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
