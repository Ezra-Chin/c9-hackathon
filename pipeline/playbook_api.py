"""Playbook endpoints (the coach's own counter-strategy boards), mounted into the Recon API (api.py).

They read and write pipeline/out/playbook.duckdb (playbook_db.py), a separate file from the match database, so a save
never touches recon.duckdb and its read-only connection. The JSON shapes are the ones web/src/features/playbook/api.ts
reads.

    GET    /api/playbook/boards?team=79[&full=1]   a team's boards in the coach's order (full = with drawing + evidence)
    POST   /api/playbook/boards                    new board                       {team_id, title, map, side?, ...}
    GET    /api/playbook/boards/{id}               one board with its drawing (items) and evidence
    PUT    /api/playbook/boards/{id}               change fields and/or replace the drawing (the editor's autosave)
    DELETE /api/playbook/boards/{id}               delete a board (its drawing and evidence too)
    POST   /api/playbook/boards/{id}/duplicate     copy it (placed right under the original)
    POST   /api/playbook/reorder                   {team_id, ids: [...]} new order of a team's boards
    POST   /api/playbook/boards/{id}/evidence      attach evidence (a stat + sample + the Recon view's route)
    PATCH  /api/playbook/evidence/{id}             toggle its data layer / rename it
    DELETE /api/playbook/evidence/{id}             remove it from the board

423 = the file is held by another program (DataGrip / PyCharm): nothing changed, try again after disconnecting.
"""
from __future__ import annotations

from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field, field_validator

from playbook_db import PlaybookDB, PlaybookLocked

router = APIRouter(prefix="/api/playbook", tags=["playbook"])

_db: PlaybookDB | None = None


def get_playbook() -> PlaybookDB:
    """The playbook file (tests override this dependency with a temporary file)."""
    global _db
    if _db is None:
        _db = PlaybookDB()
    return _db


DB = Annotated[PlaybookDB, Depends(get_playbook)]

Side = Literal["atk", "def", "both"]
RoundType = Literal["any", "pistol", "eco", "force", "full", "bonus"]
Status = Literal["idea", "practising", "ready"]
EvidenceType = Literal["habit", "utility", "weapons", "first_contact", "match_round", "map"]


# ---------------------------------------------------------------- request bodies

class CheckItem(BaseModel):
    text: str = Field(max_length=300)
    done: bool = False


class Item(BaseModel):
    """One shape of the drawing. x / y / points are minimap 0-1 coordinates; the rest goes to board_items.props."""
    model_config = {"extra": "allow"}            # agent, team, util, radius, colour, dashed, text, label

    id: str = Field(min_length=1, max_length=40)
    kind: Literal["agent", "utility", "arrow", "text", "zone"]
    x: float | None = Field(None, ge=-0.5, le=1.5)
    y: float | None = Field(None, ge=-0.5, le=1.5)
    points: list[tuple[float, float]] | None = None

    @field_validator("points")
    @classmethod
    def _points(cls, v):
        if v is not None and len(v) > 500:
            raise ValueError("at most 500 points")
        return v


class BoardIn(BaseModel):
    team_id: str = Field(min_length=1, max_length=40)
    title: str = Field("Untitled board", max_length=120)
    map: str = Field(min_length=1, max_length=40)
    side: Side = "both"
    round_type: RoundType = "any"
    status: Status = "idea"
    notes: str = Field("", max_length=20000)
    checklist: list[CheckItem] = []


class BoardPatch(BaseModel):
    """Everything optional: only what is sent changes. `items` (if sent) replaces the whole drawing."""
    title: str | None = Field(None, max_length=120)
    map: str | None = Field(None, max_length=40)
    side: Side | None = None
    round_type: RoundType | None = None
    status: Status | None = None
    notes: str | None = Field(None, max_length=20000)
    checklist: list[CheckItem] | None = None
    layer_opacity: float | None = Field(None, ge=0, le=1)
    items: list[Item] | None = Field(None, max_length=1000)


class EvidenceIn(BaseModel):
    type: EvidenceType
    title: str = Field(min_length=1, max_length=200)
    stat: str = Field("", max_length=500)
    sample: str = Field("", max_length=300)
    route: str = Field(pattern=r"^#/", max_length=1000)
    layer: dict[str, Any] | None = None
    layer_on: bool = False


class EvidencePatch(BaseModel):
    title: str | None = Field(None, max_length=200)
    layer_on: bool | None = None


class ReorderIn(BaseModel):
    team_id: str
    ids: list[str]


# ---------------------------------------------------------------- helpers

def _call(fn, *args, **kwargs):
    """Run a playbook call; a locked file becomes a 423 with a plain-English message."""
    try:
        return fn(*args, **kwargs)
    except PlaybookLocked as exc:
        return JSONResponse({"error": str(exc), "locked": True}, status_code=423)


def _found(value, what: str):
    if value is None:
        raise HTTPException(404, f"{what} not found")
    return value


# ---------------------------------------------------------------- endpoints

@router.get("/boards")
def list_boards(db: DB, team: str, full: bool = False):
    return _call(lambda: {"boards": db.list_boards(team, full=full)})


@router.post("/boards", status_code=201)
def create_board(db: DB, body: BoardIn):
    return _call(db.create_board, body.team_id, body.title, body.map, body.side, body.round_type, body.status,
                 body.notes, [c.model_dump() for c in body.checklist])


@router.get("/boards/{board_id}")
def get_board(db: DB, board_id: str):
    return _call(lambda: _found(db.get_board(board_id), "board"))


@router.put("/boards/{board_id}")
def update_board(db: DB, board_id: str, body: BoardPatch):
    fields = body.model_dump(exclude={"items"}, exclude_none=True)
    items = None if body.items is None else [i.model_dump(exclude_none=True) for i in body.items]
    return _call(lambda: _found(db.update_board(board_id, fields, items), "board"))


@router.delete("/boards/{board_id}")
def delete_board(db: DB, board_id: str):
    return _call(lambda: {"deleted": _found(db.delete_board(board_id) or None, "board")})


@router.post("/boards/{board_id}/duplicate", status_code=201)
def duplicate_board(db: DB, board_id: str):
    return _call(lambda: _found(db.duplicate_board(board_id), "board"))


@router.post("/reorder")
def reorder(db: DB, body: ReorderIn):
    return _call(lambda: {"boards": db.reorder(body.team_id, body.ids)})


@router.post("/boards/{board_id}/evidence", status_code=201)
def add_evidence(db: DB, board_id: str, body: EvidenceIn):
    return _call(lambda: _found(db.add_evidence(board_id, body.model_dump()), "board"))


@router.patch("/evidence/{evidence_id}")
def update_evidence(db: DB, evidence_id: str, body: EvidencePatch):
    return _call(lambda: _found(db.update_evidence(evidence_id, body.model_dump(exclude_none=True)), "evidence"))


@router.delete("/evidence/{evidence_id}")
def delete_evidence(db: DB, evidence_id: str):
    return _call(lambda: _found(db.delete_evidence(evidence_id), "evidence"))
