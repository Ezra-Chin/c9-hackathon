# Recon: VALORANT scouting tool for Cloud9

Recon turns GRID's official VALORANT match data into a scouting report a coach can click through. Built for the
Cloud9 x JetBrains "Sky's The Limit" Hackathon 2026, Category 1 (VALORANT).

**Watch the 3-minute demo:** VIDEO_LINK_TODO

## Try it
You need [Docker Desktop](https://www.docker.com/products/docker-desktop/) (Windows, Mac) or Docker (Linux).

```bash
git clone https://github.com/Ezra-Chin/c9-hackathon.git recon
cd recon
docker compose up
```
Then open **http://localhost:8787**.

The first run takes about **20-25 minutes**: ~4 min to build the image, then the 2 GB download of GRID's official data
(Recon prints its progress), then ~6 min to build the database. It needs ~3 GB of disk. Later starts take seconds.

- **In a hurry?** `RECON_QUICK=1 docker compose up` downloads only the Cloud9 and Cloud9 GC matches: ready in about
  5 minutes, most of it building the image. (PowerShell: `$env:RECON_QUICK=1; docker compose up`.) Run plain `docker compose up` later to add the
  other teams.
- **Stop:** Ctrl+C, or `docker compose down`. Your data stays for next time; `docker compose down -v` deletes it.
- **Podman** (Linux): install `podman-compose`, then run `podman-compose up` instead of `docker compose up`.
- Another port: `RECON_PORT=8790 docker compose up`. Already have the GRID data?
  `RECON_GRID_DATA=/path/to/grid-data docker compose up` skips the download.

Recon only listens on this computer (127.0.0.1). The repo holds no GRID data: it is downloaded from GRID's official
starter repo onto your machine (see [Data licence](#data-licence)).

## What a coach gets
Pick any of the 160 teams in the data (the sidebar starts with Cloud9 and Cloud9 GC). A **patch filter** next to the
team name narrows every page to the patches you pick. Each team has:
- **Overview**: record, attack/defense round win %, map pool with usual comps, roster, and 4 automatic **top habits**
  (each with its sample and a link to the evidence).
- **Matches**: full match history; open a match for the round-by-round **Match Viewer** and every ability cast in it.
- **Maps**: one page per map: pistols, comps, results, **first contact** and post-plant / retakes.
- **Players**: K/D/A, ADR, ACS, first kills/deaths per player; click one for their profile with every gun.
- **Utility**: where each agent stands for each ability, filtered by map, side, round type and which matches.
- **Weapons**: Operator, Odin, Outlaw, Marshal: who uses them, when, and a map of every kill.
- **Playbook**: the coach's own strat boards on the real minimap (agents, abilities, arrows, notes). **+ Playbook**
  buttons pin any stat to a board with its sample. Export as PNG or a printable playbook.
- **Scouting report**: the whole team on one page, ready to print or save as PDF.

A **guided tour** clicks through all of it on the first start (replay it with **Tour** in the sidebar). Every view
has its own URL, and **Upload match** adds new GRID match files. Full list: [docs/features.md](docs/features.md).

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

### How JetBrains Air and Junie were used
I used **JetBrains Air** inside PyCharm with **Junie** as the coding agent, switching between GPT and Claude models
depending on the task. Junie built whole features, not just snippets. The loop was the same every time:

1. Describe the feature in plain English, with the files to look at and the rules to follow (everything stays local,
   never commit GRID data).
2. Junie reads the codebase and proposes a plan.
3. Junie makes the changes across the files and runs the tests.
4. I review the diff, click through the app myself, and ask for follow-up fixes before committing.

What Junie built:
- **Scouting report** ([32c2652](https://github.com/Ezra-Chin/c9-hackathon/commit/32c2652)): the one-page printable
  team report, 8 files, plus a check script (`web/scripts/scouting-report-check.ts`) that tests the report's data.
- **Player profile** ([3c7e4ca](https://github.com/Ezra-Chin/c9-hackathon/commit/3c7e4ca)): full stack, from the
  DuckDB queries (`pipeline/queries/player.py`) and API endpoints to the React page and its tests.
- **API tests** ([6c530d2](https://github.com/Ezra-Chin/c9-hackathon/commit/6c530d2)): tests for every API endpoint on
  mock data (`pipeline/tests/`). They caught a real bug: `/api/match/index` returned 404 on a fresh clone. Junie
  fixed it in the same commit.
- **Smaller UI fixes** throughout, for example removing the small-print explainer notes across the web app.

What I learned: the more specific the prompt (files, limits, rules), the better the result. Passing tests aren't
enough on their own, so I always checked the app by hand too.

## Run without Docker
You need git, `make`, Python 3.10+ and Node 20.19+ (or 22.12+). Linux or Mac (on Windows, use Docker).

```bash
git clone https://github.com/Ezra-Chin/c9-hackathon.git recon
cd recon
make setup        # .venv + Python packages (DuckDB, FastAPI) + npm packages
make data         # GRID's official data -> ../grid-data (~2 GB, ~15 min, prints progress)
make db           # GRID files -> pipeline/out/recon.duckdb (~6 min the first time)
make dev          # local API + website: open http://localhost:5173 (Ctrl+C stops both)
```

- In a hurry? `make data-quick` instead of `make data` gets only the Cloud9 and Cloud9 GC matches (about a minute).
  `make data` later adds the rest; then run `make db` again.
- GRID data somewhere else? `GRID_DATA_DIR=/path/to/grid-data make data db`.
- `make dev` starts two things on this computer only: the API on `127.0.0.1:8787` and the website on
  `localhost:5173`. Other targets: `make help`. In PyCharm, use the shared run configurations instead.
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
├── scripts/         get-grid-data.sh: downloads GRID's official data (make data / Docker)
├── .idea/           PyCharm project + shared run configurations
└── Makefile         setup / data / db / dev / api / build / serve / check / docker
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
- No screenshots of GRID stats are kept in the repo; the demo video shows the app.
- Map and agent art and callouts: [valorant-api.com](https://valorant-api.com) (the copy in `pipeline/ref/` is public
  data, not GRID).
- Code: MIT, see [LICENSE](LICENSE). The GRID data is **not** covered by it: it stays under GRID's own licence.

Details: [docs/data.md](docs/data.md).

## How the numbers are made
2,046 maps pass validation (both teams, sides and winners for every round, all agents, kills, buy-phase snapshot, a real
final score). Box scores were checked against GRID's own scoreboard (896 of 911 player-maps match exactly). Round types
come from the end-of-buy loadout values. Every claim on screen shows its sample.
Full notes, formulas and thresholds: [docs/methodology.md](docs/methodology.md).

**Honest limits:** positions are only known when something happens (no continuous tracking), and a utility position is
where the caster stood, not where the utility landed.
