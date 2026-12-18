"""The coach's Playbook: their OWN counter-strategy boards, kept in a separate local DuckDB file.

    pipeline/out/playbook.duckdb   (git-ignored; RECON_PLAYBOOK_DB=/path overrides it, e.g. for tests)

Why a separate file (and not tables in recon.duckdb)?
    * recon.duckdb is a build artefact: `make db` may rebuild it from the GRID files at any time. Boards are the
      coach's own work and must survive that, so they live in a file `make db` never touches.
    * recon.duckdb is licensed-data-derived and opened READ-ONLY by the running app. Boards are written all the time
      (autosave), so they need a writable file. Two files = two independent locks: saving a board never waits for,
      or blocks, the match database (and an upload never blocks a board save).
    * Boards hold no GRID data, only the coach's drawings, notes and links (routes) back into Recon's views.

How the API uses it (pipeline/playbook_api.py)
    Every request opens the file, does its work in one transaction and closes it again, all under one in-process
    lock. Reads open it read-only, writes read-write. So when nothing is being saved the file is free, and DataGrip
    can be connected READ-ONLY next to the running app; a save while DataGrip holds the file fails with HTTP 423 and a
    plain "disconnect DataGrip" message (the browser keeps the unsaved board and retries), never a crash.

Data model (docs/database.md has the diagram)
    boards           one board = one idea against one opponent on one map (title, side, round type, status, notes,
                     checklist, data-layer opacity, order in the team's list)
    board_items      the drawing: agent icons, utility markers, arrows/paths, text labels, zones (polygons)
    board_evidence   links to Recon views that back the idea: a stat line + its sample size, the view's hash route
                     (so "Open" goes back to exactly that view with its filters) and, optionally, the parameters to
                     redraw that view's data as a background layer under the drawing

Coordinates: every x / y / point is in MINIMAP space, 0-1 across and 0-1 down the map's minimap image (the same
space as every other position in Recon), so a board renders at any size and lines up with the data layers.
"""
from __future__ import annotations

import json
import os
import threading
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path

import duckdb

from common import OUT

PLAYBOOK_PATH = Path(os.environ.get("RECON_PLAYBOOK_DB") or OUT / "playbook.duckdb").expanduser()

# Bump when a table changes; open_rw() then adds the change (boards are the coach's work: never drop them).
SCHEMA_VERSION = 1

# Allowed values (checked by the API's request models too; kept here so the schema is self-describing).
SIDES = ("atk", "def", "both")
ROUND_TYPES = ("any", "pistol", "eco", "force", "full", "bonus")
STATUSES = ("idea", "practising", "ready")
ITEM_KINDS = ("agent", "utility", "arrow", "text", "zone")
UTILITY_KINDS = ("smoke", "flash", "molly", "wall", "trap", "recon", "other")
EVIDENCE_TYPES = ("habit", "utility", "weapons", "first_contact", "match_round", "map")

# (table, CREATE statement, comment). Order = parents before children.
TABLES: list[tuple[str, str, str]] = [
    ("playbook_info", """
        key   VARCHAR PRIMARY KEY,
        value VARCHAR
    """, "Key/value facts about this playbook file (schema version)."),

    ("boards", """
        board_id      VARCHAR PRIMARY KEY,   -- short random id ('b_3f9a1c2d7e')
        team_id       VARCHAR NOT NULL,      -- the scouted opponent (GRID team id, as in recon.duckdb teams.team_id)
        title         VARCHAR NOT NULL,
        map           VARCHAR NOT NULL,      -- lower-case map name: 'haven'
        side          VARCHAR NOT NULL DEFAULT 'both',      -- whose side WE play: 'atk' | 'def' | 'both'
        round_type    VARCHAR NOT NULL DEFAULT 'any',       -- 'any' | 'pistol' | 'eco' | 'force' | 'full' | 'bonus'
        status        VARCHAR NOT NULL DEFAULT 'idea',      -- 'idea' | 'practising' | 'ready'
        notes         VARCHAR NOT NULL DEFAULT '',          -- free text (markdown)
        checklist     JSON    NOT NULL DEFAULT '[]',        -- [{"text": "...", "done": false}, ...]
        layer_opacity DOUBLE  NOT NULL DEFAULT 0.6,         -- opacity of the data layers under the drawing (0-1)
        position      INTEGER NOT NULL DEFAULT 0,           -- order in the team's board list (0 = top)
        created_at    TIMESTAMP NOT NULL,                   -- UTC
        updated_at    TIMESTAMP NOT NULL                    -- UTC, bumped on every save
    """, "One counter-strategy board: a coach's idea against one opponent on one map."),

    ("board_items", """
        board_id  VARCHAR NOT NULL,          -- boards.board_id
        item_id   VARCHAR NOT NULL,          -- id given by the editor (unique within the board)
        position  INTEGER NOT NULL,          -- drawing order (0 = bottom)
        kind      VARCHAR NOT NULL,          -- 'agent' | 'utility' | 'arrow' | 'text' | 'zone'
        x         DOUBLE,                    -- agent / utility / text: position, 0-1 across the minimap
        y         DOUBLE,                    --                          0-1 down the minimap
        points    JSON,                      -- arrow / zone: [[x, y], ...] in the same 0-1 space
        props     JSON NOT NULL DEFAULT '{}',
                  -- agent:   {"agent": "cypher", "team": "us" | "them"}
                  -- utility: {"util": "smoke" | "flash" | "molly" | "wall" | "trap" | "recon" | "stun" | "other", "radius": 0.03, "team": "us" | "them"}
                  --          + optional {"agent": "viper", "ability": "toxic-screen", "angle": 30} (a specific ability; util = its footprint)
                  -- arrow:   {"colour": "#00aeef", "dashed": false}
                  -- text:    {"text": "Wait for the Sova dart", "colour": "#e6edf3"}
                  -- zone:    {"colour": "#ff9a3c", "label": "Their Cypher cage"}
        PRIMARY KEY (board_id, item_id)
    """, "The drawing on a board: shapes in minimap 0-1 space. Saved as a whole with the board (the editor's autosave)."),

    ("board_evidence", """
        evidence_id VARCHAR PRIMARY KEY,     -- short random id ('e_...')
        board_id    VARCHAR NOT NULL,        -- boards.board_id
        position    INTEGER NOT NULL,        -- order in the board's evidence list
        type        VARCHAR NOT NULL,        -- 'habit' | 'utility' | 'weapons' | 'first_contact' | 'match_round' | 'map'
        title       VARCHAR NOT NULL,        -- 'Cypher (sarie) Trapwire, defense'
        stat        VARCHAR NOT NULL DEFAULT '',   -- the number, as shown in Recon when it was added: '69% in C site area'
        sample      VARCHAR NOT NULL DEFAULT '',   -- what it rests on: '58 casts over 24 defense rounds, 7 maps'
        route       VARCHAR NOT NULL,        -- the Recon view's hash, filters included: '#/team/79/utility?map=haven&agent=cypher&side=defender'
        layer       JSON,                    -- NULL, or how to redraw it as a data layer, e.g.
                                             -- {"kind": "utility", "team": "79", "file": "haven_cypher.json", "ability": "trapwire", "side": "defender", "round_type": "all", "patches": ""}
        layer_on    BOOLEAN NOT NULL DEFAULT FALSE,  -- shown under the drawing right now
        added_at    TIMESTAMP NOT NULL       -- UTC
    """, "Data behind a board: links back to Recon views (with the stat and sample size at the time) + optional data layer."),
]


class PlaybookLocked(Exception):
    """Another program (DataGrip / PyCharm) holds playbook.duckdb, so it can't be opened right now."""


def now() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


def new_id(prefix: str) -> str:
    return f"{prefix}_{uuid.uuid4().hex[:10]}"


def iso(ts) -> str | None:
    return ts.replace(tzinfo=timezone.utc).isoformat().replace("+00:00", "Z") if ts else None


def create_schema(con: duckdb.DuckDBPyConnection) -> None:
    """Create every table (if missing) with its comment; record the schema version."""
    for name, columns, comment in TABLES:
        con.execute(f"CREATE TABLE IF NOT EXISTS {name} ({columns})")
        con.execute(f"COMMENT ON TABLE {name} IS '{comment.replace(chr(39), chr(39) * 2)}'")
    con.execute("INSERT OR REPLACE INTO playbook_info VALUES ('schema_version', ?)", [str(SCHEMA_VERSION)])


LOCKED_MESSAGE = ("The Playbook file (pipeline/out/playbook.duckdb) is open in another program, usually DataGrip / "
                  "PyCharm's database window. Disconnect it there (or tick Auto-disconnect), and Recon saves again on "
                  "its own. Your board is kept in the browser until then.")


class PlaybookDB:
    """All reads and writes of playbook.duckdb. Each call opens the file, works in one transaction and closes it."""

    def __init__(self, path: Path = PLAYBOOK_PATH):
        self.path = Path(path)
        self._lock = threading.Lock()     # DuckDB allows one configuration per file per process: one call at a time
        self._schema_ok = False

    # ---------------------------------------------------------------- connections
    @contextmanager
    def _connect(self, write: bool):
        """Read-only when only reading (DataGrip read-only can stay connected), read-write for saves.
        Yields None for a read when the file doesn't exist yet (no boards)."""
        with self._lock:
            if not write and not self.path.exists():
                yield None
                return
            self.path.parent.mkdir(parents=True, exist_ok=True)
            try:
                con = duckdb.connect(str(self.path), read_only=not write)
            except duckdb.IOException as exc:
                raise PlaybookLocked(LOCKED_MESSAGE) from exc
            try:
                if write and not self._schema_ok:
                    create_schema(con)
                    self._schema_ok = True
                if write:
                    con.execute("BEGIN TRANSACTION")
                    try:
                        yield con
                        con.execute("COMMIT")
                    except BaseException:
                        con.execute("ROLLBACK")
                        raise
                else:
                    if not self._has_tables(con):
                        yield None
                    else:
                        yield con
            finally:
                con.close()

    @staticmethod
    def _has_tables(con) -> bool:
        return bool(con.execute("SELECT 1 FROM information_schema.tables WHERE table_name = 'boards'").fetchone())

    # ---------------------------------------------------------------- rows -> JSON
    @staticmethod
    def _board_row(r) -> dict:
        (board_id, team_id, title, map_, side, round_type, status, notes, checklist, layer_opacity, position,
         created_at, updated_at, *counts) = r
        out = {"id": board_id, "team_id": team_id, "title": title, "map": map_, "side": side,
               "round_type": round_type, "status": status, "notes": notes, "checklist": json.loads(checklist or "[]"),
               "layer_opacity": layer_opacity, "position": position,
               "created_at": iso(created_at), "updated_at": iso(updated_at)}
        if counts:
            out["items"], out["evidence"] = counts[0], counts[1]
        return out

    BOARD_COLS = ("board_id, team_id, title, map, side, round_type, status, notes, checklist, layer_opacity, position, "
                  "created_at, updated_at")

    def _items(self, con, board_id: str) -> list[dict]:
        rows = con.execute("SELECT item_id, kind, x, y, points, props FROM board_items WHERE board_id = ? "
                           "ORDER BY position", [board_id]).fetchall()
        out = []
        for item_id, kind, x, y, points, props in rows:
            item = {"id": item_id, "kind": kind, **json.loads(props or "{}")}
            if x is not None:
                item["x"], item["y"] = x, y
            if points is not None:
                item["points"] = json.loads(points)
            out.append(item)
        return out

    def _evidence(self, con, board_id: str) -> list[dict]:
        rows = con.execute("SELECT evidence_id, type, title, stat, sample, route, layer, layer_on, added_at "
                           "FROM board_evidence WHERE board_id = ? ORDER BY position", [board_id]).fetchall()
        return [{"id": e, "type": t, "title": ti, "stat": s, "sample": sa, "route": ro,
                 "layer": json.loads(la) if la else None, "layer_on": bool(on), "added_at": iso(at)}
                for e, t, ti, s, sa, ro, la, on, at in rows]

    def _full(self, con, board_id: str) -> dict | None:
        r = con.execute(f"SELECT {self.BOARD_COLS} FROM boards WHERE board_id = ?", [board_id]).fetchone()
        if not r:
            return None
        board = self._board_row(r)
        board["items"] = self._items(con, board_id)
        board["evidence"] = self._evidence(con, board_id)
        return board

    # ---------------------------------------------------------------- boards
    def list_boards(self, team_id: str, full: bool = False) -> list[dict]:
        """A team's boards in the coach's order. full=True adds items + evidence (the printable playbook)."""
        with self._connect(write=False) as con:
            if con is None:
                return []
            rows = con.execute(f"""
                SELECT {', '.join('b.' + c.strip() for c in self.BOARD_COLS.split(','))},
                       (SELECT count(*) FROM board_items i WHERE i.board_id = b.board_id),
                       (SELECT count(*) FROM board_evidence e WHERE e.board_id = b.board_id)
                FROM boards b WHERE b.team_id = ? ORDER BY b.position, b.created_at""", [team_id]).fetchall()
            boards = [self._board_row(r) for r in rows]
            if full:
                for b in boards:
                    b["items"] = self._items(con, b["id"])
                    b["evidence"] = self._evidence(con, b["id"])
            return boards

    def get_board(self, board_id: str) -> dict | None:
        with self._connect(write=False) as con:
            return None if con is None else self._full(con, board_id)

    def create_board(self, team_id: str, title: str, map_: str, side: str = "both", round_type: str = "any",
                     status: str = "idea", notes: str = "", checklist: list | None = None) -> dict | None:
        """New board at the TOP of the team's list."""
        board_id, ts = new_id("b"), now()
        with self._connect(write=True) as con:
            con.execute("UPDATE boards SET position = position + 1 WHERE team_id = ?", [team_id])
            con.execute(f"INSERT INTO boards ({self.BOARD_COLS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0.6, 0, ?, ?)",
                        [board_id, team_id, title, map_, side, round_type, status, notes,
                         json.dumps(checklist or []), ts, ts])
            return self._full(con, board_id)

    def update_board(self, board_id: str, fields: dict, items: list[dict] | None = None) -> dict | None:
        """Change some board fields and/or replace the whole drawing (items) in one transaction."""
        allowed = {"title", "map", "side", "round_type", "status", "notes", "checklist", "layer_opacity"}
        with self._connect(write=True) as con:
            if not con.execute("SELECT 1 FROM boards WHERE board_id = ?", [board_id]).fetchone():
                return None
            sets, args = [], []
            for k, v in fields.items():
                if k in allowed and v is not None:
                    sets.append(f"{k} = ?")
                    args.append(json.dumps(v) if k == "checklist" else v)
            sets.append("updated_at = ?")
            args.append(now())
            con.execute(f"UPDATE boards SET {', '.join(sets)} WHERE board_id = ?", [*args, board_id])
            if items is not None:
                self._replace_items(con, board_id, items)
            return self._full(con, board_id)

    @staticmethod
    def _replace_items(con, board_id: str, items: list[dict]) -> None:
        con.execute("DELETE FROM board_items WHERE board_id = ?", [board_id])
        rows, seen = [], set()
        for pos, it in enumerate(items):
            props = {k: v for k, v in it.items() if k not in ("id", "kind", "x", "y", "points")}
            item_id = str(it.get("id") or "")
            if not item_id or item_id in seen:          # the primary key needs unique ids within a board
                item_id = new_id("i")
            seen.add(item_id)
            rows.append([board_id, item_id, pos, it["kind"], it.get("x"), it.get("y"),
                         json.dumps(it["points"]) if it.get("points") is not None else None, json.dumps(props)])
        if rows:
            con.executemany("INSERT INTO board_items VALUES (?, ?, ?, ?, ?, ?, ?, ?)", rows)

    def delete_board(self, board_id: str) -> bool:
        with self._connect(write=True) as con:
            r = con.execute("SELECT team_id, position FROM boards WHERE board_id = ?", [board_id]).fetchone()
            if not r:
                return False
            con.execute("DELETE FROM board_items WHERE board_id = ?", [board_id])
            con.execute("DELETE FROM board_evidence WHERE board_id = ?", [board_id])
            con.execute("DELETE FROM boards WHERE board_id = ?", [board_id])
            con.execute("UPDATE boards SET position = position - 1 WHERE team_id = ? AND position > ?", list(r))
            return True

    def duplicate_board(self, board_id: str) -> dict | None:
        """A copy ('… (copy)') right under the original, with its drawing and evidence."""
        with self._connect(write=True) as con:
            src = self._full(con, board_id)
            if src is None:
                return None
            new, ts = new_id("b"), now()
            con.execute("UPDATE boards SET position = position + 1 WHERE team_id = ? AND position > ?",
                        [src["team_id"], src["position"]])
            con.execute(f"INSERT INTO boards ({self.BOARD_COLS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                        [new, src["team_id"], f"{src['title']} (copy)", src["map"], src["side"], src["round_type"],
                         src["status"], src["notes"], json.dumps(src["checklist"]), src["layer_opacity"],
                         src["position"] + 1, ts, ts])
            self._replace_items(con, new, src["items"])
            for pos, e in enumerate(src["evidence"]):
                con.execute("INSERT INTO board_evidence VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                            [new_id("e"), new, pos, e["type"], e["title"], e["stat"], e["sample"], e["route"],
                             json.dumps(e["layer"]) if e["layer"] else None, e["layer_on"], ts])
            return self._full(con, new)

    def reorder(self, team_id: str, board_ids: list[str]) -> list[dict]:
        """Put a team's boards in this order (ids not listed keep their relative order, after the listed ones)."""
        with self._connect(write=True) as con:
            current = [r[0] for r in con.execute("SELECT board_id FROM boards WHERE team_id = ? "
                                                 "ORDER BY position, created_at", [team_id]).fetchall()]
            order = [b for b in board_ids if b in current] + [b for b in current if b not in board_ids]
            con.executemany("UPDATE boards SET position = ? WHERE board_id = ?", [[i, b] for i, b in enumerate(order)])
        return self.list_boards(team_id)

    # ---------------------------------------------------------------- evidence
    def add_evidence(self, board_id: str, ev: dict) -> dict | None:
        with self._connect(write=True) as con:
            if not con.execute("SELECT 1 FROM boards WHERE board_id = ?", [board_id]).fetchone():
                return None
            pos = con.execute("SELECT coalesce(max(position) + 1, 0) FROM board_evidence WHERE board_id = ?",
                              [board_id]).fetchone()[0]
            ts = now()
            con.execute("INSERT INTO board_evidence VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                        [new_id("e"), board_id, pos, ev["type"], ev["title"], ev.get("stat") or "",
                         ev.get("sample") or "", ev["route"], json.dumps(ev["layer"]) if ev.get("layer") else None,
                         bool(ev.get("layer_on")), ts])
            con.execute("UPDATE boards SET updated_at = ? WHERE board_id = ?", [ts, board_id])
            return self._full(con, board_id)

    def update_evidence(self, evidence_id: str, fields: dict) -> dict | None:
        """Toggle its data layer (layer_on) or rename it (title); returns the whole board."""
        with self._connect(write=True) as con:
            r = con.execute("SELECT board_id FROM board_evidence WHERE evidence_id = ?", [evidence_id]).fetchone()
            if not r:
                return None
            for k in ("title", "layer_on", "stat", "sample"):
                if fields.get(k) is not None:
                    con.execute(f"UPDATE board_evidence SET {k} = ? WHERE evidence_id = ?", [fields[k], evidence_id])
            return self._full(con, r[0])

    def delete_evidence(self, evidence_id: str) -> dict | None:
        with self._connect(write=True) as con:
            r = con.execute("SELECT board_id FROM board_evidence WHERE evidence_id = ?", [evidence_id]).fetchone()
            if not r:
                return None
            con.execute("DELETE FROM board_evidence WHERE evidence_id = ?", [evidence_id])
            return self._full(con, r[0])
