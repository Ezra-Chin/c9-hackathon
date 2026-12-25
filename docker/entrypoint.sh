#!/bin/sh
# First run: download GRID's starter data into the grid-data volume (RECON_QUICK=1: only Cloud9 + Cloud9 GC). Every run: load new matches (incremental), serve.
set -eu
GRID="${GRID_DATA_DIR:-/data/grid-data}"
DB="${RECON_DB:-/app/pipeline/out/recon.duckdb}"

# sh as PID 1 ignores Ctrl+C / `docker stop` while a step runs: run steps in the background and stop them on a signal
child=""
trap 'kill $child 2>/dev/null; exit 143' INT TERM
run() { "$@" & child=$!; wait "$child"; }

run sh /app/scripts/get-grid-data.sh "$GRID"

if [ ! -f "$DB" ]; then
  echo "Recon: building the database, only the first time (about 6 minutes; under a minute for the quick look)..."
else
  echo "Recon: checking for new matches..."
fi
run python pipeline/ingest.py

echo "Recon: ready on http://localhost:${RECON_PORT:-8787}"
exec python -m uvicorn api:app --app-dir pipeline --host 0.0.0.0 --port 8787
