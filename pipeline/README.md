# Recon pipeline

Python scripts that turn the GRID VALORANT data (`../grid-data`, not in this repo) into the small JSON files the
website reads. Run them from the repo root with the project venv, or use the PyCharm run configurations
(**Pipeline** folder) / `make data`.

| Step | Script | Reads | Writes | Time (14 cores) |
|---|---|---|---|---|
| all | `run_all.py` | — | runs 1-4 in order (`--with-match` adds 5, `--teams 79 3429` = quick mode) | ~5 min |
| 1 | `ingest.py` | `grid-data/val/*.jsonl.zst` + ability supplements | `pipeline/out/` (cache, `maps.json`, validation report) | ~4 min first time, then cached |
| 2 | `build_teams.py` | `pipeline/out/maps.json`, `ref/` | `public-data/teams/`, `maps.json`, `agents.json` | seconds |
| 3 | `build_utility.py --batch --all` | `pipeline/out/`, ability supplements | `public-data/utility/`, `web/local-data/utility/` | ~1 min |
| 4 | `build_stats.py` | `pipeline/out/maps.json`, GRID events | `public-data/stats/`, `web/local-data/operator/` | ~3.5 min first time, then ~10 s |
| 5 | `build_match.py --all` | GRID events + supplements + `meta/` CSVs | `web/local-data/match/` (local only, ~300 MB) | ~7 min |

Shared modules (not run directly):

| Module | What |
|---|---|
| `common.py` | repo paths (`DEFAULT_GRID`, `OUT`, `PUBLIC`, `LOCAL`, `REF`), zstd JSONL / CSV reading, timestamps, ability slugs |
| `geometry.py` | `MapInfo`: game position → minimap (axes swapped), nearest callout; `load_maps`, `load_map`, agent / ability names |
| `grid_events.py` | positions, kill weapon and damage source inside GRID events; where a caster stood (supplement quality rules) |
| `economy.py` | round type per team per round (pistol / eco / force / full buy) from the end-of-buy snapshot |
| `ref/` | public valorant-api.com data (maps, agents) |

```bash
python3 -m venv .venv && .venv/bin/pip install -r pipeline/requirements.txt
.venv/bin/python pipeline/run_all.py                                       # everything
.venv/bin/python pipeline/run_all.py --teams 79 3429                       # quick: Cloud9 + Cloud9 GC utility only
.venv/bin/python pipeline/build_utility.py --team 3429 --map haven --agent cypher   # one combo, prints the numbers
.venv/bin/python pipeline/ingest.py --series 2972877                        # re-read one match (--force ignores the cache)
.venv/bin/python pipeline/build_match.py 2972883 2972913                    # Match Viewer files for specific series
```

`--batch` covers every map and every sentinel + controller agent the team played (Cypher, Killjoy, Chamber, Vyse,
Deadlock, Sage, Veto, Omen, Viper, Brimstone, Astra, Harbor, Clove, Miks). Every script takes `--grid PATH` if the
GRID data isn't in `../grid-data`. The output is deterministic: rerunning the full pipeline gives byte-identical
`public-data/`. One catch: the ~3.5 m spot clusters depend on the order casts are read, so a partial utility run
(`--teams 79 3429`, or the one-combo command) rewrites those teams' files with slightly different spots. Run the full
`build_utility.py --batch --all` (or `run_all.py`) before committing `public-data/`. `build_match.py` output also
varies slightly between runs (Python set order); it is local-only, so that doesn't matter for the repo.

How the numbers are made: [docs/methodology.md](../docs/methodology.md).
