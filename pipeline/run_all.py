"""Run the whole Recon pipeline in order: ingest (GRID files -> DuckDB) -> teams -> utility -> stats
(-> match viewer files). Only ingest reads the GRID files; every build step queries pipeline/out/recon.duckdb.

    .venv/bin/python pipeline/run_all.py                       # everything (public-data + local dots/pinpoints)
    .venv/bin/python pipeline/run_all.py --teams 79 3429       # quick: utility (+ match) only for these teams
                                                               # (spot clusters differ slightly from a full run,
                                                               #  so do a full run before demoing / screenshots)
    .venv/bin/python pipeline/run_all.py --with-match          # also the local-only Match Viewer files (~1-2 min)
    .venv/bin/python pipeline/run_all.py --grid /path/to/grid-data   # or: GRID_DATA_DIR=/path/to/grid-data

Each step is its own script, so any one of them can still be run on its own (see pipeline/README.md).
"""
from __future__ import annotations

import argparse
import subprocess
import sys
import time
from pathlib import Path

from common import DEFAULT_GRID

HERE = Path(__file__).resolve().parent


def step(script: str, *args: str) -> None:
    cmd = [sys.executable, str(HERE / script), *args]
    print(f"\n=== {script} {' '.join(args)}", flush=True)
    t0 = time.time()
    subprocess.run(cmd, check=True)
    print(f"=== {script} done in {time.time() - t0:.0f} s", flush=True)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--grid", default=str(DEFAULT_GRID), help="path to the GRID data folder (read by ingest only)")
    ap.add_argument("--teams", nargs="*", help="quick mode: utility / match files only for these team ids")
    ap.add_argument("--with-match", action="store_true", help="also build the local-only Match Viewer files")
    args = ap.parse_args()
    t0 = time.time()

    step("ingest.py", "--grid", args.grid)      # new / changed matches only; the rest is already in the DB
    step("build_teams.py")
    if args.teams:
        step("build_utility.py", "--batch", "--teams", *args.teams)
    else:
        step("build_utility.py", "--batch", "--all")
    step("build_stats.py")
    if args.with_match:
        if args.teams:
            for t in args.teams:
                step("build_match.py", "--team", t)
        else:
            step("build_match.py", "--all")
    print(f"\nall done in {time.time() - t0:.0f} s")


if __name__ == "__main__":
    main()
