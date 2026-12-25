"""Writes only from Recon's own page: a POST/PUT/PATCH/DELETE whose Origin is another website gets 403 (api.py).

Run:  make test   (or  .venv/bin/python -m pytest pipeline/tests -q)
"""
from __future__ import annotations

import pytest

import api

BOARD = {"team_id": "1", "map": "haven", "side": "atk"}


@pytest.mark.parametrize("origin", ["http://localhost:5173", "http://localhost", "http://127.0.0.1:8787",
                                    "http://[::1]:5176", "https://localhost:4443", "http://LOCALHOST:5173"])
def test_local_origins_may_write(empty_client, origin):
    r = empty_client.post("/api/playbook/boards", json=BOARD, headers={"Origin": origin})
    assert r.status_code == 201, r.text


def test_no_origin_may_write(empty_client):   # curl, scripts, the tests themselves
    assert empty_client.post("/api/playbook/boards", json=BOARD).status_code == 201


@pytest.mark.parametrize("origin", ["https://evil.example", "http://localhost.evil.example", "http://127.0.0.1.nip.io",
                                    "null", "file://", "http://192.168.1.5:5173", "not a url"])
def test_other_origins_may_not_write(empty_client, origin):
    r = empty_client.post("/api/playbook/boards", json=BOARD, headers={"Origin": origin})
    assert r.status_code == 403 and "this computer" in r.json()["error"]
    assert _boards(empty_client) == []


def _boards(client) -> list[dict]:
    d = client.get("/api/playbook/boards", params={"team": "1"}).json()
    return d if isinstance(d, list) else d.get("boards", [])


def test_every_write_method_is_checked(empty_client):
    b = empty_client.post("/api/playbook/boards", json=BOARD).json()
    evil = {"Origin": "https://evil.example"}
    assert empty_client.put(f"/api/playbook/boards/{b['id']}", json={"round_type": "full"}, headers=evil).status_code == 403
    assert empty_client.patch("/api/playbook/evidence/1", json={}, headers=evil).status_code == 403
    assert empty_client.delete(f"/api/playbook/boards/{b['id']}", headers=evil).status_code == 403
    assert any(x["id"] == b["id"] for x in _boards(empty_client))       # still there


def test_upload_from_another_site_is_refused(empty_client, no_real_paths):
    r = empty_client.post("/api/upload", files={"events": ("e.jsonl", b"{}\n")}, headers={"Origin": "https://evil.example"})
    assert r.status_code == 403
    assert list(no_real_paths.iterdir()) == []


def test_reads_from_any_origin_still_work(empty_client):
    assert empty_client.get("/api/health", headers={"Origin": "https://evil.example"}).status_code == 200


def test_extra_hosts_can_be_allowed(empty_client, monkeypatch):
    monkeypatch.setattr(api, "EXTRA_HOSTS", {"192.168.1.5"})
    r = empty_client.post("/api/playbook/boards", json=BOARD, headers={"Origin": "http://192.168.1.5:8787"})
    assert r.status_code == 201
