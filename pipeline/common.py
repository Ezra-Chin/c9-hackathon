"""Shared paths and small file helpers for the Recon pipeline and API (zstd JSONL reading, timestamps).

Every script is run as `python pipeline/<script>.py` (or the API as `uvicorn api:app --app-dir pipeline`), so this
folder is on sys.path and `from common import ...` works (PyCharm: pipeline/ is marked as a source root in .idea/recon.iml).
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
OUT = REPO / "pipeline" / "out"            # git-ignored: recon.duckdb, validation report, uploaded match files
UPLOADS = OUT / "uploads"                  # git-ignored: match files a coach uploaded in the app (one folder per series)

ZSTD_MAGIC = b"\x28\xb5\x2f\xfd"


def read_zst_lines(path: Path):
    """Yield each raw text line of a match file: .jsonl.zst (zstd-compressed) or plain .jsonl (no JSON parsing yet).
    The format is detected from the file's first bytes, not its name."""
    with open(path, "rb") as fh:
        compressed = fh.read(4) == ZSTD_MAGIC
        fh.seek(0)
        raw = zstandard.ZstdDecompressor().stream_reader(fh) if compressed else fh
        yield from io.TextIOWrapper(raw, encoding="utf-8")


def read_zst_jsonl(path: Path):
    """Yield one JSON object per non-empty line of a .jsonl(.zst) file."""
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
