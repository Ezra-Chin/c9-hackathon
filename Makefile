# Recon: one-command setup / data / run. Needs python3, node + npm, and the GRID data in ../grid-data (or GRID_DATA_DIR)
# for `make data`. public-data/ is built here, never committed (GRID licence: no data or derivatives in the repo).
PY := .venv/bin/python

.PHONY: help setup db data data-quick match dev build preview check

help:
	@echo "make setup       create .venv, install Python + npm packages"
	@echo "make db          load the GRID data into pipeline/out/recon.duckdb (new / changed matches only)"
	@echo "make data        load the DB, then build everything: public-data/ + web/local-data/ (needs ../grid-data, ~8 min)"
	@echo "make data-quick  same, but utility only for Cloud9 (79) + Cloud9 GC (3429); run 'make data' before a demo"
	@echo "make match       whole pipeline + local-only Match Viewer files for every match (~300 MB)"
	@echo "make dev         start the website on http://localhost:5173"
	@echo "make build       production build in web/dist/"
	@echo "make check       type-check + lint the web app, compile-check the pipeline"

setup:
	python3 -m venv .venv
	$(PY) -m pip install -r pipeline/requirements.txt
	cd web && npm ci

db:
	$(PY) pipeline/ingest.py

data:
	$(PY) pipeline/run_all.py

data-quick:
	$(PY) pipeline/run_all.py --teams 79 3429

match:
	$(PY) pipeline/run_all.py --with-match

dev:
	cd web && npm run dev

build:
	cd web && npm run build

preview:
	cd web && npm run preview

check:
	cd web && npm run check
	$(PY) -m py_compile pipeline/*.py
