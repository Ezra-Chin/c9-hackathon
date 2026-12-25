#!/bin/sh
# Download GRID's official VALORANT starter data (val/, val-ability-supplements/, meta/) into a folder, with progress.
# Used by `make data` and by the Docker image on first run. The data comes straight from GRID's repo; nothing is bundled.
#   sh scripts/get-grid-data.sh [folder]     default: $GRID_DATA_DIR, else ../grid-data
set -eu
GRID="${1:-${GRID_DATA_DIR:-../grid-data}}"
REPO_URL="${GRID_REPO_URL:-https://github.com/cloud9esports/stl-hackathon-2026-grid-starter.git}"
TMP="$GRID/.clone-tmp"

progress=""
stop_progress() { [ -n "$progress" ] && kill "$progress" 2>/dev/null; progress=""; }
trap 'stop_progress' EXIT
trap 'stop_progress; exit 143' INT TERM

# git prints nothing while the match files arrive: show the folder size every 30 s
start_progress() {
  (while sleep "${GRID_PROGRESS_SECONDS:-30}"; do echo "Recon:   $(du -sh "$GRID" 2>/dev/null | cut -f1) of ~2 GB downloaded..."; done) &
  progress=$!
}

if [ -d "$GRID/val" ]; then
  echo "Recon: GRID data already in $GRID"
  exit 0
fi
if [ -n "$(ls -A "$GRID" 2>/dev/null | grep -v '^\.clone-tmp$' || true)" ]; then
  echo "Recon: $GRID has files but no val/ folder: that isn't the GRID starter data. Point it at your grid-data folder." >&2
  exit 1
fi

echo "Recon: downloading GRID's official starter data (~2 GB) into $GRID"
echo "Recon: this takes about 15 minutes on a ~2.5 MB/s connection; progress every 30 s"
mkdir -p "$GRID"
rm -rf "$TMP"
git clone --progress --filter=blob:none --sparse "$REPO_URL" "$TMP"
start_progress
git -C "$TMP" sparse-checkout set val val-ability-supplements meta
stop_progress
for f in "$TMP"/* "$TMP"/.[!.]*; do [ -e "$f" ] && mv "$f" "$GRID/"; done
rmdir "$TMP"
echo "Recon: GRID data downloaded ($(du -sh "$GRID" | cut -f1))."
