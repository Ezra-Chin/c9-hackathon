# Recon: one-command setup / data / run. Needs python3, node + npm, and the GRID data in ../grid-data for `make data`.
PY := .venv/bin/python

.PHONY: help setup data data-quick match dev build preview check

help:
	@echo "make setup       create .venv, install Python + npm packages"
	@echo "make data        run the whole pipeline (needs ../grid-data), writes public-data/ + web/local-data/"
	@echo "make data-quick  same, but utility only for Cloud9 (79) + Cloud9 GC (3429); run 'make data' before committing"
	@echo "make match       whole pipeline + local-only Match Viewer files for every match (~7 min, ~300 MB)"
	@echo "make dev         start the website on http://localhost:5173"
	@echo "make build       production build in web/dist/"
	@echo "make check       type-check + lint the web app, compile-check the pipeline"

setup:
	python3 -m venv .venv
	$(PY) -m pip install -r pipeline/requirements.txt
	cd web && npm ci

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
