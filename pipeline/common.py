"""Shared paths and small file helpers for the Recon pipeline scripts (zstd JSONL reading, timestamps).

Every script is run as `python pipeline/<script>.py`, so this folder is on sys.path and
`from common import ...` works (PyCharm: pipeline/ is marked as a source root in .idea/recon.iml).
"""
from __future__ import annotations

import io
import json
import os
import re
from datetime import datetime
from pathlib import Path

import zstandard

REPO = Path(__file__).resolve().parent.parent
# sibling clone of the GRID starter repo (never committed); GRID_DATA_DIR=/path overrides it, --grid overrides both
DEFAULT_GRID = Path(os.environ.get("GRID_DATA_DIR") or REPO.parent / "grid-data").expanduser()
REF = REPO / "pipeline" / "ref"            # public valorant-api.com data (maps, agents)
OUT = REPO / "pipeline" / "out"            # git-ignored: recon.duckdb + validation report (ingest.py)
PUBLIC = REPO / "public-data"              # git-ignored: aggregates the website reads, built locally by `make data`
LOCAL = REPO / "web" / "local-data"        # git-ignored, served by the dev server only


def read_zst_lines(path: Path):
    """Yield each raw text line of a .jsonl.zst file (no JSON parsing yet)."""
    with open(path, "rb") as fh:
        yield from io.TextIOWrapper(zstandard.ZstdDecompressor().stream_reader(fh), encoding="utf-8")


def read_zst_jsonl(path: Path):
    """Yield one JSON object per non-empty line of a .jsonl.zst file."""
    for line in read_zst_lines(path):
        if line.strip():
            yield json.loads(line)


def to_seconds(iso: str) -> float:
    """GRID timestamp ('2026-08-11T20:15:03.123Z') -> Unix seconds."""
    return datetime.fromisoformat(iso.replace("Z", "+00:00")).timestamp()


def patch_major(patch: str | None) -> str | None:
    """Game patch -> its big patch (major version): '12.07' -> '12'. None if unknown."""
    if not patch:
        return None
    head = str(patch).split(".")[0].strip()
    return str(int(head)) if head.isdigit() else None


def slug(s: str) -> str:
    """'Viper's Pit' -> 'vipers-pit' (the form GRID uses for ability ids)."""
    return re.sub(r"[^a-z0-9]+", "-", s.lower().replace("'", "")).strip("-")
