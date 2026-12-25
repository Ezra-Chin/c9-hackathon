#!/bin/sh
# Download GRID's official VALORANT starter data (val/, val-ability-supplements/, meta/) into a folder, with progress.
# Used by `make data` / `make data-quick` and by the Docker image on first run. The data comes straight from GRID's
# repo on your machine; nothing is bundled.
#   sh scripts/get-grid-data.sh [folder]     default: $GRID_DATA_DIR, else ../grid-data
#   RECON_QUICK=1                            quick look: only the matches of Cloud9 + Cloud9 GC (~35 MB, about a minute)
#                                            (run again without it to download the rest)
set -eu
GRID="${1:-${GRID_DATA_DIR:-../grid-data}}"
REPO_URL="${GRID_REPO_URL:-https://github.com/cloud9esports/stl-hackathon-2026-grid-starter.git}"
QUICK_TEAMS="${RECON_QUICK_TEAMS:-79 3429}"     # GRID team ids: Cloud9, Cloud9 GC
TMP="$GRID/.clone-tmp"
MARK="$GRID/.recon-quick"                       # this folder only has the quick-look matches
quick=""
case "${RECON_QUICK:-}" in 1|true|yes) quick=1 ;; esac

progress=""
stop_progress() { if [ -n "$progress" ]; then kill "$progress" 2>/dev/null || true; fi; progress=""; }
trap 'stop_progress' EXIT
trap 'stop_progress; exit 143' INT TERM

# git prints nothing while the match files arrive: show the folder size every 30 s
start_progress() {
  (while sleep "${GRID_PROGRESS_SECONDS:-30}"; do echo "Recon:   $(du -sh "$GRID" 2>/dev/null | cut -f1) of ~2 GB downloaded..."; done) &
  progress=$!
}

full_checkout() {   # $1 = git folder
  echo "Recon: this takes about 15 minutes on a ~2.5 MB/s connection; progress every 30 s"
  start_progress
  git -C "$1" sparse-checkout set --cone val val-ability-supplements meta
  stop_progress
}

if [ -d "$GRID/val" ]; then
  if [ -f "$MARK" ] && [ -z "$quick" ]; then
    echo "Recon: $GRID has only the quick-look matches: downloading the rest of GRID's starter data (~2 GB)"
    full_checkout "$GRID"
    rm -f "$MARK"
    echo "Recon: GRID data downloaded ($(du -sh "$GRID" | cut -f1))."
  else
    echo "Recon: GRID data already in $GRID"
  fi
  exit 0
fi
if [ -n "$(ls -A "$GRID" 2>/dev/null | grep -v '^\.clone-tmp$' || true)" ]; then
  echo "Recon: $GRID has files but no val/ folder: that isn't the GRID starter data. Point it at your grid-data folder." >&2
  exit 1
fi

mkdir -p "$GRID"
rm -rf "$TMP"
if [ -n "$quick" ]; then
  echo "Recon: quick look: downloading only the Cloud9 and Cloud9 GC matches from GRID's official starter data"
  git clone --progress --filter=blob:none --sparse "$REPO_URL" "$TMP"
  git -C "$TMP" sparse-checkout set --no-cone /meta/ /val/series.csv
  # series with either team in GRID's game list (title,series_id,...,team1_id = column 10, team2_id = column 14)
  ids=$(python3 -c '
import csv, sys
teams = set(sys.argv[2:])
print(" ".join(sorted({r["series_id"] for r in csv.DictReader(open(sys.argv[1], newline="", encoding="utf-8"))
                       if r["title"] == "val" and {r["team1_id"], r["team2_id"]} & teams})))' "$TMP/meta/games.csv" $QUICK_TEAMS)
  [ -n "$ids" ] || { echo "Recon: no matches found for teams $QUICK_TEAMS" >&2; exit 1; }
  set -- /meta/ /val/series.csv
  for id in $ids; do set -- "$@" "/val/events_${id}_grid.jsonl.zst" "/val-ability-supplements/${id}.jsonl.zst"; done
  echo "Recon: $(echo $ids | wc -w | tr -d ' ') series"
  git -C "$TMP" sparse-checkout set --no-cone "$@"
  touch "$TMP/.recon-quick"
else
  echo "Recon: downloading GRID's official starter data (~2 GB) into $GRID"
  git clone --progress --filter=blob:none --sparse "$REPO_URL" "$TMP"
  full_checkout "$TMP"
fi
for f in "$TMP"/* "$TMP"/.[!.]*; do
  if [ -e "$f" ]; then mv "$f" "$GRID/"; fi
done
rmdir "$TMP"
echo "Recon: GRID data downloaded ($(du -sh "$GRID" | cut -f1))."
