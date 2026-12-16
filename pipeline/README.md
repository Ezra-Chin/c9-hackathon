# Recon pipeline + local API

Python that loads the GRID VALORANT data (`../grid-data`, or `$GRID_DATA_DIR`; not in this repo) into one local
DuckDB database, **`pipeline/out/recon.duckdb`** (git-ignored), and the small local API that works out every page of
the website from it, live. Nothing derived is written anywhere else; nothing is online. Run from the repo root with
the project venv, or use `make` / the PyCharm run configurations. Schema, diagram, example SQL and how to open the
database in DataGrip / PyCharm: [docs/database.md](../docs/database.md).

| What | File | Reads | Writes / answers | Time (14 cores) |
|---|---|---|---|---|
| load the data (`make db`) | `ingest.py` | `grid-data/val/*.jsonl.zst`, ability supplements, `meta/*.csv`, `out/uploads/` | `pipeline/out/recon.duckdb`, validation report | ~6 min from scratch, then only new / changed matches |
| local API (`make dev` / `make api`) | `api.py` | the database, read-only | `/api/...` JSON on 127.0.0.1:8787; `POST /api/upload` loads one match (`ingest.load_one`) | see below |
| the numbers | `queries/teams.py`, `stats.py`, `utility.py`, `match.py` | the database | plain dicts in the shapes the website reads | per team: ~2 ms overview, ~0.1-1.5 s stats, ~0.1-2 s utility the first time; cached after |

Shared modules:

| Module | What |
|---|---|
| `db.py` | the DuckDB schema (every table + column, with comments), `connect()`, `map_summaries()` (valid maps with their per-team round counts, shared by every query) |
| `feed.py` | `RoundScanner`: replays one GRID feed round by round with GRID's undo events applied (kills, damage, casts, spike, end-of-buy loadouts) |
| `common.py` | repo paths (`DEFAULT_GRID`, `OUT`, `UPLOADS`, `REF`), match file reading (.jsonl.zst or plain .jsonl), timestamps, ability slugs |
| `geometry.py` | `MapInfo`: game position → minimap (axes swapped), nearest callout; `load_maps`, `load_map`, agent / ability names |
| `grid_events.py` | positions, kill weapon and damage source inside GRID events; where a caster stood (supplement quality rules) |
| `economy.py` | round type per team per round (pistol / eco / force / full buy) from the end-of-buy snapshot (stored in `team_rounds`) |
| `ref/` | public valorant-api.com data (maps, agents) |

```bash
python3 -m venv .venv && .venv/bin/pip install -r pipeline/requirements.txt
.venv/bin/python pipeline/ingest.py                                   # load / update the database (make db)
.venv/bin/python pipeline/ingest.py --series 2972877 --force          # re-read one match into the DB
.venv/bin/python pipeline/ingest.py --file path/to/events_2972877_grid.jsonl.zst --supplement path/to/2972877.jsonl.zst
                                                                      # one match file, exactly like an upload
.venv/bin/python -m uvicorn api:app --app-dir pipeline --host 127.0.0.1 --port 8787   # the API alone (make api)
curl http://127.0.0.1:8787/api/utility/3429/haven_cypher.json        # any page's numbers as JSON (docs: /api/docs)
```
`make db` / `ingest.py` need the database to themselves: stop Recon first. `ingest.py` takes `--grid PATH` (or the
`GRID_DATA_DIR` environment variable) if the GRID data isn't in `../grid-data`. `RECON_DB=/path/x.duckdb` points both
the ingest and the API at another database file (handy for a test copy).

**Utility spots and read order.** The ~3.5 m spot clusters depend on the order casts are read in. The API reads them
series by series in one fixed global order (`queries/utility.series_order()`: the order a run over every team, map and
sentinel / controller agent meets the series), so a team's spots never depend on which team was opened first, and
they are exactly what the old all-teams batch build produced. Utility covers every map and every sentinel +
controller agent a team played (Cypher, Killjoy, Chamber, Vyse, Deadlock, Sage, Veto, Omen, Viper, Brimstone, Astra,
Harbor, Clove, Miks).

**Same numbers as before.** When the API replaced the pre-built JSON files, every one of the 9,518 files a full build
wrote was compared with the API's answer: JSON-identical, also after deleting a match and uploading it again in the app.

How the numbers are made: [docs/methodology.md](../docs/methodology.md). What each answer holds:
[docs/data.md](../docs/data.md).
