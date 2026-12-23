#!/bin/sh
# First run: download GRID's starter data into the grid-data volume. Every run: load new matches (incremental), serve.
set -eu
GRID="${GRID_DATA_DIR:-/data/grid-data}"
REPO_URL="${GRID_REPO_URL:-https://github.com/cloud9esports/stl-hackathon-2026-grid-starter.git}"
DB="${RECON_DB:-/app/pipeline/out/recon.duckdb}"

# sh as PID 1 ignores Ctrl+C / `docker stop` while a step runs: run steps in the background and stop them on a signal
child="" progress=""
trap 'kill $child $progress 2>/dev/null; exit 143' INT TERM
run() { "$@" & child=$!; wait "$child"; }

if [ ! -d "$GRID/val" ]; then
  if [ -n "$(ls -A "$GRID" 2>/dev/null | grep -v '^\.clone-tmp$' || true)" ]; then
    echo "Recon: $GRID has files but no val/ folder: that isn't the GRID starter data. Point RECON_GRID_DATA at your grid-data folder." >&2
    exit 1
  fi
  echo "Recon: first run: downloading GRID's official starter data (~2 GB), this takes a few minutes..."
  rm -rf "$GRID/.clone-tmp"
  run git clone --progress --filter=blob:none --sparse "$REPO_URL" "$GRID/.clone-tmp"
  # the match files arrive in this step, which prints nothing itself: show the size every 30 s
  (while sleep 30; do echo "Recon:   $(du -sh "$GRID" | cut -f1) of ~2 GB downloaded..."; done) &
  progress=$!
  run git -C "$GRID/.clone-tmp" sparse-checkout set val val-ability-supplements meta
  kill "$progress"
  find "$GRID/.clone-tmp" -mindepth 1 -maxdepth 1 -exec mv -t "$GRID" {} +
  rmdir "$GRID/.clone-tmp"
  echo "Recon: GRID data downloaded."
fi

if [ ! -f "$DB" ]; then
  echo "Recon: building the database, about 6 minutes, only the first time..."
else
  echo "Recon: checking for new matches..."
fi
run python pipeline/ingest.py

echo "Recon: ready on http://localhost:${RECON_PORT:-8787}"
exec python -m uvicorn api:app --app-dir pipeline --host 0.0.0.0 --port 8787
