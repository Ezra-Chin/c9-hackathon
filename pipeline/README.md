# Recon pipeline

Python scripts that turn the GRID VALORANT data (`../grid-data`, or `$GRID_DATA_DIR`; not in this repo) into the
small JSON files the website reads. Everything they write (`pipeline/out/`, `public-data/`, `web/local-data/`) is
derived from the licensed GRID data, so it is git-ignored and built on each machine; none of it is ever committed. Run them from the repo root with the project venv, or use the PyCharm run configurations
(**Pipeline** folder) / `make data`.

Only step 1 reads the GRID files. It loads everything into a local DuckDB database,
**`pipeline/out/recon.duckdb`** (git-ignored), and every later step just queries that file. Schema, diagram,
example SQL and how to open it in DataGrip / PyCharm: [docs/database.md](../docs/database.md).

| Step | Script | Reads | Writes | Time (14 cores) |
|---|---|---|---|---|
| all | `run_all.py` | — | runs 1-4 in order (`--with-match` adds 5, `--teams 79 3429` = quick mode) | ~8 min from scratch, ~1.5 min when the DB is up to date |
| 1 | `ingest.py` | `grid-data/val/*.jsonl.zst`, ability supplements, `meta/*.csv` | `pipeline/out/recon.duckdb`, validation report | ~6 min from scratch, then only new / changed matches |
| 2 | `build_teams.py` | DB, `ref/` | `public-data/teams/`, `maps.json`, `agents.json` | ~1 s |
| 3 | `build_utility.py --batch --all` | DB | `public-data/utility/`, `web/local-data/utility/` | ~1 min |
| 4 | `build_stats.py` | DB | `public-data/stats/`, `web/local-data/weapons/` | ~20 s |
| 5 | `build_match.py --all` | DB | `web/local-data/match/` (local only, ~300 MB) | ~20 s |

Shared modules (not run directly):

| Module | What |
|---|---|
| `db.py` | the DuckDB schema (every table + column, with comments), `connect()`, `map_summaries()` (valid maps with their per-team round counts, shared by steps 2-4) |
| `feed.py` | `RoundScanner`: replays one GRID feed round by round with GRID's undo events applied (kills, damage, casts, spike, end-of-buy loadouts) |
| `common.py` | repo paths (`DEFAULT_GRID`, `OUT`, `PUBLIC`, `LOCAL`, `REF`), zstd JSONL reading, timestamps, ability slugs |
| `geometry.py` | `MapInfo`: game position → minimap (axes swapped), nearest callout; `load_maps`, `load_map`, agent / ability names |
| `grid_events.py` | positions, kill weapon and damage source inside GRID events; where a caster stood (supplement quality rules) |
| `economy.py` | round type per team per round (pistol / eco / force / full buy) from the end-of-buy snapshot (stored in `team_rounds`) |
| `ref/` | public valorant-api.com data (maps, agents) |

```bash
python3 -m venv .venv && .venv/bin/pip install -r pipeline/requirements.txt
.venv/bin/python pipeline/run_all.py                                       # everything
.venv/bin/python pipeline/run_all.py --teams 79 3429                       # quick: Cloud9 + Cloud9 GC utility only
.venv/bin/python pipeline/build_utility.py --team 3429 --map haven --agent cypher   # one combo, prints the numbers
.venv/bin/python pipeline/ingest.py --series 2972877 --force                # re-read one match into the DB
.venv/bin/python pipeline/build_match.py 2972883 2972913                    # Match Viewer files for specific series
```
To look inside the database, open `pipeline/out/recon.duckdb` in DataGrip / PyCharm ([docs/database.md](../docs/database.md)).

`--batch` covers every map and every sentinel + controller agent the team played (Cypher, Killjoy, Chamber, Vyse,
Deadlock, Sage, Veto, Omen, Viper, Brimstone, Astra, Harbor, Clove, Miks). `ingest.py` / `run_all.py` take
`--grid PATH` (or the `GRID_DATA_DIR` environment variable) if the GRID data isn't in `../grid-data`. The output is deterministic: rerunning the full pipeline gives
byte-identical `public-data/` and `web/local-data/`. (Moving to DuckDB was checked that way: every one of the 9,519
generated files is byte-identical to what the file-based pipeline produced.)
One catch: the ~3.5 m spot clusters depend on the order casts are read, so a partial utility run (`--teams 79 3429`,
or the one-combo command) rewrites those teams' files with slightly different spots. Run the full
`build_utility.py --batch --all` (or `run_all.py`) before a demo or screenshots.

## `public-data/` (generated, git-ignored)
Aggregates only (counts, percentages, box-score stats, match results, spot / zone centres, coarse 40x40 heatmap grids);
no raw GRID events. The website bundles these files at build time. Don't edit by hand; `make data` rebuilds them.

    teams/index.json             team list
    teams/{teamId}.json          overview, map pool, roster, match history (+ per-patch slices)
    utility/{teamId}/index.json  which map + agent utility files exist
    utility/{teamId}/{map}_{agent}.json   utility setups per ability and side (+ per-game cells for match scope)
    stats/{teamId}.json          players, first contact, Weapons tab guns (+ per-patch slices)
    maps.json, agents.json       slim valorant-api.com reference

Details: [docs/data.md](../docs/data.md).

How the numbers are made: [docs/methodology.md](../docs/methodology.md).