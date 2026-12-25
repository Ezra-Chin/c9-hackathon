# Recon: one-command setup / database / run. Needs python3, node + npm, and the GRID data in ../grid-data (or
# GRID_DATA_DIR) for `make db`. Everything derived from GRID stays in pipeline/out/ (git-ignored, never committed).
PY := .venv/bin/python
GRID_DATA_DIR ?= ../grid-data

.PHONY: help setup data data-quick db dev api serve build check smoke check-patches test assets docker

help:
	@echo "make docker         everything in Docker instead (or Podman + podman-compose), open http://localhost:8787"
	@echo "make setup          create .venv, install Python + npm packages"
	@echo "make data           download GRID's official starter data (~2 GB, ~15 min) into ../grid-data (or GRID_DATA_DIR)"
	@echo "make data-quick     quick look: only the Cloud9 + Cloud9 GC matches (~75 MB, about a minute); make data adds the rest"
	@echo "make db             load the GRID data into pipeline/out/recon.duckdb (~6 min the first time, then only new matches)"
	@echo "make dev            start Recon: local API (127.0.0.1:8787) + website on http://localhost:5173 (Ctrl+C stops both)"
	@echo "make api            only the local API"
	@echo "make build          production build of the website in web/dist/"
	@echo "make serve          the API serving that build on http://127.0.0.1:8787 (no Vite)"
	@echo "make check          type-check + lint the web app, compile-check the Python, then make smoke (RECON_SMOKE=0 skips it)"
	@echo "make smoke          key pages in headless Chrome on its own temporary Recon (free ports, ~1 min; skips without data / Chrome)"
	@echo "make test           API tests (Playbook), needs: .venv/bin/python -m pip install -r pipeline/requirements-dev.txt"
	@echo "make assets         re-download the bundled map art + agent icons into web/public/ (only after a new map / agent)"
	@echo "make check-patches  with Recon running: adding up every patch gives the All numbers, for every team"

setup:
	python3 -m venv .venv
	$(PY) -m pip install -r pipeline/requirements.txt
	cd web && npm ci

data:
	sh scripts/get-grid-data.sh "$(GRID_DATA_DIR)"

data-quick:
	RECON_QUICK=1 sh scripts/get-grid-data.sh "$(GRID_DATA_DIR)"

db:
	GRID_DATA_DIR="$(GRID_DATA_DIR)" $(PY) pipeline/ingest.py

dev:
	cd web && npm run dev

api:
	cd web && npm run api

serve:
	$(PY) -m uvicorn api:app --app-dir pipeline --host 127.0.0.1 --port 8787

build:
	cd web && npm run build

check:
	cd web && npm run check
	$(PY) -m py_compile pipeline/*.py pipeline/queries/*.py
	@$(MAKE) --no-print-directory smoke

smoke:
	cd web && node scripts/smoke-run.mjs

test:
	$(PY) -m pytest pipeline/tests -q

check-patches:
	cd web && npm run check:patches

assets:
	cd web && node scripts/fetch-assets.mjs

docker:
	@if command -v docker >/dev/null 2>&1; then docker compose up; \
	elif command -v podman-compose >/dev/null 2>&1; then podman-compose up; \
	else echo "Recon: needs Docker (Docker Desktop on Windows / Mac), or Podman with podman-compose"; exit 1; fi
