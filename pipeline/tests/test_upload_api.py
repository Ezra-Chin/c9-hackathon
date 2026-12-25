"""Tests for POST /api/upload (api.py + ingest.py).

Run:  make test   (or  .venv/bin/python -m pytest pipeline/tests -q)

Every test starts with no database (a fresh clone) and uploads the small fake match of conftest.py. The
no_real_paths fixture sends the database, the saved files and the validation report to tmp_path, so
pipeline/out/uploads is never written.
"""
from __future__ import annotations

import json
from pathlib import Path

import pytest

import api
import ingest
from conftest import US, match_files

REAL_UPLOADS = Path(__file__).resolve().parents[1] / "out" / "uploads"


@pytest.fixture()
def files(tmp_path) -> dict:
    ev, sup = match_files(tmp_path / "grid")
    return {"events": ("events_9001_grid.jsonl", ev.read_bytes()),
            "supplement": ("9001.jsonl", sup.read_bytes())}


def upload(client, files, **data):
    return client.post("/api/upload", files=files, data=data)


def test_upload_valid_match_is_loaded(empty_client, files):
    r = upload(empty_client, files)
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["series_id"] == "9001" and d["replaced"] is False and d["has_supplement"] is True
    assert (d["maps_loaded"], d["maps_skipped"], d["rounds"]) == (2, 0, 16 + 18)
    assert d["patches"] == ["12.07", "12.08"]


def test_upload_makes_the_teams_available(empty_client, files):
    upload(empty_client, files)
    assert empty_client.get(f"/api/teams/{US}").status_code == 200
    assert empty_client.get("/api/health").json()["teams"] == 2


def test_upload_files_go_to_the_temp_folder(empty_client, files, no_real_paths):
    real_before = sorted(REAL_UPLOADS.rglob("*")) if REAL_UPLOADS.exists() else None
    upload(empty_client, files)
    saved = no_real_paths / "uploads" / "9001"
    assert api.UPLOADS == no_real_paths / "uploads"
    assert sorted(p.name for p in saved.iterdir()) == ["9001.jsonl", "events_9001_grid.jsonl"]
    assert (sorted(REAL_UPLOADS.rglob("*")) if REAL_UPLOADS.exists() else None) == real_before


def test_upload_empty_file_is_rejected(empty_client):
    r = upload(empty_client, {"events": ("e.jsonl", b"")})
    assert r.status_code == 400 and "empty" in r.json()["error"]


def test_upload_not_json_is_rejected(empty_client):
    r = upload(empty_client, {"events": ("e.jsonl", b"hello world\n")})
    assert r.status_code == 400 and "aren't JSON" in r.json()["error"]


def test_upload_json_that_isnt_a_grid_file_is_rejected(empty_client):
    r = upload(empty_client, {"events": ("e.jsonl", b"[1, 2]\n")})
    assert r.status_code == 400 and "seriesId" in r.json()["error"]


def test_upload_bad_supplement_is_rejected(empty_client, files):
    r = upload(empty_client, {"events": files["events"], "supplement": ("s.jsonl", b"nope\n")})
    assert r.status_code == 400 and "supplement" in r.json()["error"]


def test_upload_rejected_file_leaves_nothing_behind(empty_client, no_real_paths):
    upload(empty_client, {"events": ("e.jsonl", b"hello world\n")})
    assert not (no_real_paths / "uploads").exists()
    assert empty_client.get("/api/health").json()["has_data"] is False


def test_upload_duplicate_is_rejected(empty_client, files):
    assert upload(empty_client, files).status_code == 200
    r = upload(empty_client, files)
    assert r.status_code == 409
    assert r.json()["error"] == "Match 9001 is already loaded." and r.json()["exists"]["series_id"] == "9001"


def test_upload_duplicate_with_replace_is_accepted(empty_client, files):
    upload(empty_client, files)
    r = upload(empty_client, files, replace="true")
    assert r.status_code == 200 and r.json()["replaced"] is True
    assert len(empty_client.get("/api/match/index").json()["games"]) == 2     # replaced, not doubled


def test_upload_without_a_file_returns_422(empty_client):
    assert empty_client.post("/api/upload").status_code == 422


# ---------------------------------------------------------------- the series id names a folder: no path tricks

@pytest.mark.parametrize("sid", ["../../victim", "..", "a/b", "a\\b", "x" * 41, "9001 ", "<abs>", "9001\x00"])
def test_upload_unsafe_series_id_is_rejected(empty_client, tmp_path, no_real_paths, sid):
    victim = no_real_paths.parent / "victim"
    victim.mkdir()
    (victim / "keep.txt").write_text("keep")
    sid = str(victim) if sid == "<abs>" else sid   # an absolute path: UPLOADS / "/x" is /x itself
    ev, _ = match_files(tmp_path / "grid", sid="9001")
    feed = ev.read_text().replace('"seriesId": "9001"', json.dumps({"seriesId": sid})[1:-1])
    r = upload(empty_client, {"events": ("e.jsonl", feed.encode())})
    assert r.status_code == 400 and "seriesId" in r.json()["error"], r.text
    assert (victim / "keep.txt").read_text() == "keep"
    assert not (no_real_paths / "uploads").exists()


@pytest.mark.parametrize("sid", ["2841250", "abc-DEF_9", "x" * 40])
def test_check_series_id_accepts_grid_style_ids(sid):
    assert ingest.check_series_id(sid) == sid


def test_load_one_checks_a_given_series_id(tmp_path):
    ev, _ = match_files(tmp_path / "grid")
    with pytest.raises(ingest.UploadError):
        ingest.load_one(None, ev, None, series_id="../x")


# ---------------------------------------------------------------- size cap

def test_upload_over_the_cap_is_rejected_and_cleaned_up(empty_client, files, no_real_paths, monkeypatch):
    monkeypatch.setattr(api, "UPLOAD_MAX_MB", 1)
    big = files["events"][1] + b"\n" * (1 << 20)               # just over 1 MB: past _save, under the early check
    r = upload(empty_client, {"events": ("e.jsonl", big)})
    assert r.status_code == 413 and "too big" in r.json()["error"] and "1 MB" in r.json()["error"]
    assert list(no_real_paths.iterdir()) == []                  # temp folder gone, nothing in uploads/


def test_upload_supplement_over_the_cap_is_rejected(empty_client, files, no_real_paths, monkeypatch):
    monkeypatch.setattr(api, "UPLOAD_MAX_MB", 1)
    r = upload(empty_client, {"events": files["events"], "supplement": ("s.jsonl", b"x" * ((1 << 20) + 1))})
    assert r.status_code == 413
    assert list(no_real_paths.iterdir()) == []


def test_upload_far_over_the_cap_is_rejected_before_reading(empty_client, no_real_paths, monkeypatch):
    monkeypatch.setattr(api, "UPLOAD_MAX_MB", 1)
    saved = []
    monkeypatch.setattr(api, "_save", lambda *a: saved.append(a))
    r = upload(empty_client, {"events": ("e.jsonl", b"x" * (4 << 20))})
    assert r.status_code == 413 and "too big" in r.json()["error"]
    assert saved == []


def _multipart(parts: list[tuple[str, str | None, bytes]], boundary: str = "reconTestBoundary") -> tuple[bytes, dict]:
    body = b""
    for name, filename, data in parts:
        fn = f'; filename="{filename}"' if filename is not None else ""
        body += f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"{fn}\r\n\r\n'.encode() + data + b"\r\n"
    return body + f"--{boundary}--\r\n".encode(), {"Content-Type": f"multipart/form-data; boundary={boundary}"}


@pytest.fixture()
def disk_spy(monkeypatch):
    """Every byte api writes into an upload temp folder, measured when the folder is removed."""
    seen: list[dict] = []
    real = api.shutil.rmtree

    def rmtree(path, *a, **kw):
        path = Path(path)
        if path.name.startswith(".upload-") and path.exists():
            seen.append({p.name: p.stat().st_size for p in path.iterdir()})
        return real(path, *a, **kw)
    monkeypatch.setattr(api.shutil, "rmtree", rmtree)
    return seen


@pytest.fixture()
def spool_spy(monkeypatch):
    """Bytes Starlette's own form parser spools to temp files (the whole body, before any cap ran, until now)."""
    import starlette.formparsers as fp
    written = [0]

    class Counting(fp.SpooledTemporaryFile):
        def write(self, data):
            written[0] += len(data)
            return super().write(data)
    monkeypatch.setattr(fp, "SpooledTemporaryFile", Counting)
    return written


@pytest.mark.parametrize("field", ["events", "supplement"])
def test_upload_over_the_cap_is_stopped_while_streaming(empty_client, files, no_real_paths, monkeypatch, disk_spy, spool_spy, field):
    """A chunked body (no Content-Length, so the early check can't help): the file stops at the cap on disk."""
    monkeypatch.setattr(api, "UPLOAD_MAX_MB", 1)
    cap = 1 << 20
    parts = [("events", "e.jsonl", files["events"][1] if field == "supplement" else b"x" * (6 * cap)),
             ("supplement", "s.jsonl", b"y" * (6 * cap)), ("replace", None, b"true")]
    body, headers = _multipart(parts)

    def chunks():                    # 64 KB at a time, like a socket
        for i in range(0, len(body), 64 << 10):
            yield body[i:i + (64 << 10)]
    r = empty_client.post("/api/upload", content=chunks(), headers=headers)
    assert r.status_code == 413 and "too big" in r.json()["error"] and "1 MB" in r.json()["error"]
    assert len(disk_spy) == 1                                          # the one temp folder, removed
    assert all(size <= cap for size in disk_spy[0].values()), disk_spy  # never more than the cap on disk
    assert sum(disk_spy[0].values()) <= 2 * cap
    assert spool_spy == [0]                                             # nothing spooled elsewhere first
    assert list(no_real_paths.iterdir()) == []                          # no leftover temp folder, no uploads/


def test_upload_streamed_form_loads_with_replace(empty_client, files, no_real_paths):
    body, headers = _multipart([("events", "e.jsonl", files["events"][1]), ("supplement", "s.jsonl", files["supplement"][1]),
                                ("replace", None, b"false")])
    assert empty_client.post("/api/upload", content=iter([body]), headers=headers).status_code == 200
    assert empty_client.post("/api/upload", content=iter([body]), headers=headers).status_code == 409
    body, headers = _multipart([("events", "e.jsonl", files["events"][1]), ("replace", None, b"true")])
    r = empty_client.post("/api/upload", content=iter([body]), headers=headers)
    assert r.status_code == 200 and r.json()["replaced"] is True and r.json()["has_supplement"] is False
    assert not list(no_real_paths.glob(".upload-*"))                    # temp folders gone


def test_upload_broken_multipart_is_rejected(empty_client, no_real_paths):
    r = empty_client.post("/api/upload", content=b"--b\r\nnot a header line\r\n\r\nzzz",
                          headers={"Content-Type": "multipart/form-data; boundary=b"})
    assert r.status_code in (400, 422)
    assert list(no_real_paths.iterdir()) == []


def test_upload_not_a_form_returns_422(empty_client, no_real_paths):
    r = empty_client.post("/api/upload", json={"events": "x"})
    assert r.status_code == 422 and r.json()["error"]
    assert list(no_real_paths.iterdir()) == []


def test_upload_under_the_cap_still_loads(empty_client, files, monkeypatch):
    monkeypatch.setattr(api, "UPLOAD_MAX_MB", 1)
    assert upload(empty_client, files).status_code == 200


def test_default_cap_is_above_an_unzipped_grid_file():
    assert api.UPLOAD_MAX_MB >= 1500       # the biggest GRID events file is ~990 MB as plain .jsonl
