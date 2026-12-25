"""Recon's local API: the website asks it for every number, and it works them out LIVE from the DuckDB database.

    browser (localhost:5173, Vite) --/api/...--> this API (127.0.0.1:8787) --SQL--> pipeline/out/recon.duckdb
    everything on this machine; nothing is online, nothing derived is written to the repo

Start it with the website: `make dev` (or `npm run dev` in web/, or PyCharm's "Recon: app"). On its own:
    .venv/bin/python -m uvicorn api:app --app-dir pipeline --host 127.0.0.1 --port 8787

Endpoints (the JSON shapes are the ones the website reads; see web/src/lib/data.ts):
    GET  /api/health                              is it up, database file, data version
    GET  /api/meta                                team list + map / agent reference (the site loads this first)
    GET  /api/teams/{team}                        team overview + match history (+ per-patch slices)
    GET  /api/stats/{team}                        players, first contact, Weapons tab (+ per-patch slices)
    GET  /api/utility/{team}                      which map + agent utility summaries exist
    GET  /api/utility/{team}/{map}_{agent}.json   one utility summary;  .../points = the raw cast points (dots)
    GET  /api/weapons/{gun}/{team}                every kill with that gun, both positions (Pinpoint view)
    GET  /api/player/{team}/{player}?patches=     one player: every gun, opening duels, agents (queries/player.py)
    GET  /api/match/index                         every game the Match Viewer can open
    GET  /api/match/{series}_{game}.json          one game, round by round
    GET  /api/insights/{team}?patches=            key findings vs the league baseline (insights_api.py)
    GET  /api/spike/{team}?patches=&rt=           plants, post-plant, retakes per map (insights_api.py)
    POST /api/upload                              a coach's new match file(s): validate, load, report
    /api/playbook/...                             the coach's own counter-strategy boards (playbook_api.py), kept in
                                                  a SEPARATE file, pipeline/out/playbook.duckdb (read-write)

How it uses the database
    The API keeps ONE read-only connection open, so DataGrip / PyCharm can stay connected (read-only) at the same
    time and query away. An upload briefly closes it, opens the file read-write, loads the match with
    ingest.load_one() (the same reader + validation as `make db`) and reopens read-only. DuckDB only lets a writer
    in when no other program has the file open, so while DataGrip is connected an upload answers with a clear
    "disconnect DataGrip, then upload again" message (and the app keeps working). `make db` needs the app stopped.
    Results are cached in memory per data version; the version goes up on every upload, so every page is
    worked out again from the new data (a new team, match or patch shows up straight away).
"""
from __future__ import annotations

import json
import os
import shutil
import tempfile
import threading
import time
from collections import OrderedDict
from contextlib import asynccontextmanager, contextmanager
from pathlib import Path
from urllib.parse import urlsplit

import duckdb
from fastapi import FastAPI, HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse, Response
from python_multipart.multipart import MultipartParser, parse_options_header
from starlette.requests import ClientDisconnect

import db
import ingest
import insights_api
import playbook_api
from common import OUT, REPO, UPLOADS, ZSTD_MAGIC
from geometry import load_maps
from queries import match as q_match
from queries import names as q_names
from queries import player as q_player
from queries import stats as q_stats
from queries import teams as q_teams
from queries import utility as q_utility

CACHE_ENTRIES = 240          # cached responses / per-team results (LRU); a team's stats are ~1 MB
# Upload cap per file. GRID's biggest events file is ~3 MB as .jsonl.zst but ~1 GB unzipped (.jsonl is accepted too).
UPLOAD_MAX_MB = int(os.environ.get("RECON_UPLOAD_MAX_MB", "2048"))
WARM_TEAMS = ("79", "3429")  # Cloud9 + Cloud9 GC: worked out right after start so the first click is instant


def dumps(obj) -> bytes:
    return json.dumps(obj, separators=(",", ":")).encode()


class RWLock:
    """Many readers at once, or one writer (an upload) alone."""

    def __init__(self):
        self._cond = threading.Condition()
        self._readers = 0
        self._writer = False

    @contextmanager
    def read(self):
        with self._cond:
            while self._writer:
                self._cond.wait()
            self._readers += 1
        try:
            yield
        finally:
            with self._cond:
                self._readers -= 1
                self._cond.notify_all()

    @contextmanager
    def write(self):
        with self._cond:
            while self._writer:
                self._cond.wait()
            self._writer = True
            while self._readers:
                self._cond.wait()
        try:
            yield
        finally:
            with self._cond:
                self._writer = False
                self._cond.notify_all()


class NotFound(Exception):
    pass


class Locked(Exception):
    pass


class Store:
    """The database connection, the data version and the in-memory cache of worked-out results."""

    def __init__(self, path: Path = db.DB_PATH):
        self.path = Path(path)
        self.version = 0
        self.con: duckdb.DuckDBPyConnection | None = None
        self.open_error: str | None = None      # why the database couldn't be opened (e.g. locked by DataGrip)
        self.lock = RWLock()
        self._cache: OrderedDict = OrderedDict()
        self._cache_lock = threading.Lock()
        self._key_locks: dict = {}
        self.maps_ref = load_maps()
        self.refs = q_teams.refs()
        self._open()

    # ---------------------------------------------------------------- connection
    def _open(self) -> None:
        self.con, self.open_error = None, None
        if not self.path.exists():
            return
        try:
            self.con = db.connect(read_only=True, path=self.path)
        except duckdb.IOException as exc:
            self.open_error = (f"Recon can't open its database ({self.path.name}): another program holds it for writing, "
                               f"usually DataGrip / PyCharm connected WITHOUT read-only, or `make db` still running. "
                               f"Disconnect it (and tick Read-only), then reload this page. ({exc})")

    def ensure_open(self) -> None:
        """Try again if the file was locked at start-up (DataGrip disconnected since)."""
        if self.con is None and self.open_error:
            with self.lock.write():
                if self.con is None:
                    self._open()
            if self.con is not None:
                self.version += 1
                self.warm()

    @contextmanager
    def cursor(self):
        """A cursor on the read-only connection (one per request thread), under the read lock."""
        with self.lock.read():
            if self.con is None:
                raise NotFound("no database")
            cur = self.con.cursor()
            try:
                yield cur
            finally:
                cur.close()

    # ---------------------------------------------------------------- cache
    def cached(self, key: tuple, compute):
        """compute() once per (data version, key); concurrent requests for the same key wait for the first."""
        full = (self.version, *key)
        with self._cache_lock:
            if full in self._cache:
                self._cache.move_to_end(full)
                return self._cache[full]
            klock = self._key_locks.setdefault(full, threading.Lock())
        with klock:
            with self._cache_lock:
                if full in self._cache:
                    return self._cache[full]
            value = compute()
            with self._cache_lock:
                if full[0] == self.version:          # an upload in between: don't keep stale results
                    self._cache[full] = value
                    while len(self._cache) > CACHE_ENTRIES:
                        self._cache.popitem(last=False)
                self._key_locks.pop(full, None)
            return value

    # ---------------------------------------------------------------- shared per version
    def base(self) -> dict:
        """Every valid map + every team's overview: the team list needs them all (about a second)."""
        def compute():
            extra = insights_api.name_extra(self)       # display names: "MIBR (1)" -> "MIBR" (queries/names.py)
            with self.cursor() as con:
                maps = q_names.apply_to_maps(db.map_summaries(con), extra)
            by_team = q_teams.maps_by_team(maps)
            teams = {tid: q_teams.build_team(tid, ms) for tid, ms in by_team.items()}
            by_date = sorted(maps, key=lambda m: m["date"])
            return {"maps": maps, "by_date": by_date, "by_team": by_team,
                    "team_bytes": {tid: dumps(t) for tid, t in teams.items()},
                    "index": q_teams.team_index(teams), "order": q_utility.series_order(by_date)}
        if self.con is None:
            return {"maps": [], "by_date": [], "by_team": {}, "team_bytes": {}, "index": [], "order": {}}
        return self.cached(("base",), compute)

    def match_ctx(self) -> dict:
        def compute():
            extra = insights_api.name_extra(self)
            with self.cursor() as con:
                return q_names.apply_to_match_ctx(q_match.load_ctx(con), extra)
        return self.cached(("match_ctx",), compute)

    # ---------------------------------------------------------------- endpoints (bytes of JSON)
    def meta(self) -> bytes:
        self.ensure_open()
        if self.open_error:
            raise Locked(self.open_error)
        maps, agents = self.refs
        return self.cached(("meta",), lambda: dumps({"version": self.version, "teams": self.base()["index"],
                                                     "maps": maps, "agents": agents}))

    def team(self, tid: str) -> bytes:
        b = self.base()["team_bytes"].get(tid)
        if b is None:
            raise NotFound(f"team {tid}")
        return b

    def _stats(self, tid: str) -> dict:
        maps = self.base()["by_team"].get(tid)
        if not maps:
            raise NotFound(f"team {tid}")

        def compute():
            profile = insights_api.weapon_profile(self)  # league aggression medians (queries/aggression.py)
            with self.cursor() as con:
                summary, local = q_stats.team_stats(con, tid, maps, self.maps_ref, profile)
            return {"summary": dumps(summary),
                    "weapons": {w: dumps({"team": tid, "weapon": w, "kills": k}) for w, k in local.items()}}
        return self.cached(("stats", tid), compute)

    def stats(self, tid: str) -> bytes:
        return self._stats(tid)["summary"]

    def weapon(self, gun: str, tid: str) -> bytes:
        b = self._stats(tid)["weapons"].get(gun)
        if b is None:
            raise NotFound(f"gun {gun}")
        return b

    def player(self, tid: str, pid: str, patches: tuple[str, ...] | None = None) -> bytes:
        maps = self.base()["by_team"].get(tid)
        if not maps:
            raise NotFound(f"team {tid}")
        if not any(p["id"] == pid for m in maps for t in m["teams"] if t["id"] == tid for p in t["players"]):
            raise NotFound(f"player {pid} in team {tid}")

        def compute():
            with self.cursor() as con:
                data = q_player.player_profile(con, tid, insights_api.team_name(self, tid), pid, maps, patches)
            # in the team but not on the picked patches: an empty profile (the page shows "–")
            return dumps(data or {"player": None, "agents": [], "guns": [], "types": [], "opening": None,
                                  "patches": list(patches) if patches is not None else None})
        return self.cached(("player", tid, pid, patches), compute)

    def _utility(self, tid: str) -> dict:
        base = self.base()
        if tid not in base["by_team"]:
            raise NotFound(f"team {tid}")

        def compute():
            with self.cursor() as con:
                u = q_utility.team_utility(con, base["by_date"], base["order"], tid)
            return {"index": dumps(u["index"]), "prepared": u["prepared"]}
        return self.cached(("utility", tid), compute)

    def utility_index(self, tid: str) -> bytes:
        return self._utility(tid)["index"]

    def utility(self, tid: str, file: str, points: bool = False) -> bytes:
        prep = self._utility(tid)["prepared"].get(file)
        if prep is None:
            raise NotFound(f"utility {tid}/{file}")

        def compute():
            summary, pts = q_utility.combo_summary(prep, q_utility.load_map_cached(prep["combo"].map_name))
            return dumps(summary), dumps(pts)
        return self.cached(("utility", tid, file), compute)[1 if points else 0]

    def match_index(self) -> bytes:
        if self.con is None:                    # no database yet (fresh clone): an empty list, like the team list
            return dumps({"focusTeams": q_match.DEFAULT_TEAMS, "games": []})

        def compute():
            ctx = self.match_ctx()
            with self.cursor() as con:
                return dumps(q_match.match_index(con, ctx))
        return self.cached(("match_index",), compute)

    def match_game(self, file: str) -> bytes:
        name = file.removesuffix(".json")
        sid, _, game = name.rpartition("_")
        if not sid or not game.isdigit():
            raise NotFound(file)

        def compute():
            ctx = self.match_ctx()
            with self.cursor() as con:
                data = q_match.game_file(con, ctx, sid, int(game))
            if data is None:
                raise NotFound(file)
            return dumps(data)
        return self.cached(("match", name), compute)

    def warm(self, teams=WARM_TEAMS) -> None:
        """Work out the shared data (and the Cloud9 teams) in the background so the first clicks are instant."""
        def run():
            try:
                t0 = time.time()
                self.meta()
                for tid in teams:
                    if tid in self.base()["by_team"]:
                        self.stats(tid)
                        self.utility_index(tid)
                self.match_index()
                print(f"recon api: warmed up in {time.time() - t0:.1f} s (data version {self.version})", flush=True)
            except Exception as exc:   # warming is only an optimisation
                print(f"recon api: warm-up failed: {exc!r}", flush=True)
        threading.Thread(target=run, daemon=True).start()

    # ---------------------------------------------------------------- upload
    def series_exists(self, sid: str) -> dict | None:
        if self.con is None:
            return None
        with self.cursor() as con:
            row = con.execute("SELECT series_id, tournament, loaded_at FROM series WHERE series_id = ?", [sid]).fetchone()
            if not row:
                return None
            teams = [r[0] for r in con.execute(
                "SELECT DISTINCT gt.team_name FROM game_teams gt JOIN games g USING (game_id) WHERE g.series_id = ? "
                "ORDER BY 1", [sid]).fetchall()]
        return {"series_id": row[0], "tournament": row[1], "loaded_at": db.iso(row[2]), "teams": teams}

    def load(self, events: Path, supplement: Path | None, sid: str) -> dict:
        """Load one match: reopen the file read-write just for this, then read-only again. Bumps the version."""
        with self.lock.write():
            if self.con is not None:
                self.con.close()
                self.con = None
            try:
                try:
                    rw = db.connect(read_only=False, path=self.path)
                except duckdb.IOException as exc:
                    raise ingest.UploadError(
                        "The database is open in another program (DataGrip / PyCharm's database window, or `make db`), "
                        "so Recon can't add the match to it. Disconnect it there (DataGrip: the Disconnect button in the "
                        "Database Explorer), then upload again. Nothing was changed.") from exc
                try:
                    if db.schema_version(rw) is None:
                        db.create_schema(rw)
                        rw.execute("INSERT OR REPLACE INTO db_info VALUES ('schema_version', ?)", [str(db.SCHEMA_VERSION)])
                    report = ingest.load_one(rw, events, supplement, series_id=sid)
                finally:
                    rw.close()
            finally:
                self._open()
            self.version += 1
            with self._cache_lock:
                self._cache.clear()
        report["version"] = self.version
        return report


# ---------------------------------------------------------------- the web app

store: Store | None = None


def get_store() -> Store:
    global store
    if store is None:
        store = Store()
    return store


@asynccontextmanager
async def lifespan(_app):
    s = get_store()
    state = "found" if s.con else (s.open_error or "MISSING: run make db")
    print(f"recon api: database {s.path} ({state})", flush=True)
    if s.con is not None:
        s.warm()
    yield
    if s.con is not None:
        s.con.close()


app = FastAPI(title="Recon local API", docs_url="/api/docs", openapi_url="/api/openapi.json", lifespan=lifespan)
# The Playbook (coach's boards) has its own file and its own routes; it works even without match data.
app.include_router(playbook_api.router)


@app.middleware("http")
async def upload_size_cap(request, call_next):
    """Shortcut: a declared body bigger than two capped files + form overhead is turned away without parsing it.
    _save enforces the cap per file while streaming either way (chunked bodies have no Content-Length).
    The body is still read and thrown away: answering mid-upload makes Vite's proxy (and browsers) see a reset."""
    if request.method == "POST" and request.url.path == "/api/upload":
        try:
            length = int(request.headers.get("content-length") or 0)
        except ValueError:
            length = 0
        if length > (2 * UPLOAD_MAX_MB + 1) << 20:
            await _drain(request)
            return _too_big()
    return await call_next(request)


LOCAL_HOSTS = {"localhost", "127.0.0.1", "::1"}
# More hosts allowed to write (comma-separated), e.g. when the app is opened from another machine on the LAN.
EXTRA_HOSTS = {h.strip().lower() for h in os.environ.get("RECON_ALLOWED_HOSTS", "").split(",") if h.strip()}


def origin_ok(origin: str | None) -> bool:
    """No Origin (curl, scripts, tests) is fine; a browser's must be this computer (any port)."""
    if origin is None:
        return True
    try:
        parts = urlsplit(origin)
        host = (parts.hostname or "").lower()
    except ValueError:
        return False
    return parts.scheme in ("http", "https") and (host in LOCAL_HOSTS or host in EXTRA_HOSTS)


@app.middleware("http")
async def local_origin_only(request, call_next):
    """Writes (upload, playbook boards) only from a page served on this computer: otherwise any website open
    in the browser could POST to 127.0.0.1 and load files or change boards. Reads stay open."""
    if request.method not in ("GET", "HEAD", "OPTIONS") and not origin_ok(request.headers.get("origin")):
        return JSONResponse({"error": "Recon only accepts changes from its own page on this computer "
                                      "(open it at http://localhost)."}, status_code=403)
    return await call_next(request)


def respond(fn, *args) -> Response:
    try:
        body = fn(*args)
    except NotFound as exc:
        raise HTTPException(404, f"not found: {exc}") from None
    except Locked as exc:
        return JSONResponse({"error": str(exc)}, status_code=503)
    return Response(body, media_type="application/json",
                    headers={"Cache-Control": "no-store", "X-Recon-Version": str(get_store().version)})


@app.get("/api/health")
def health():
    s = get_store()
    return {"ok": True, "version": s.version, "database": str(s.path), "has_data": s.con is not None,
            "error": s.open_error, "playbook": str(playbook_api.get_playbook().path),
            "teams": len(s.base()["index"]) if s.con is not None else 0}


@app.get("/api/meta")
def meta():
    return respond(get_store().meta)


@app.get("/api/teams/{tid}")
def team(tid: str):
    return respond(get_store().team, tid)


@app.get("/api/stats/{tid}")
def stats(tid: str):
    return respond(get_store().stats, tid)


@app.get("/api/utility/{tid}")
def utility_index(tid: str):
    return respond(get_store().utility_index, tid)


@app.get("/api/utility/{tid}/{file}")
def utility(tid: str, file: str):
    return respond(get_store().utility, tid, file)


@app.get("/api/utility/{tid}/{file}/points")
def utility_points(tid: str, file: str):
    return respond(get_store().utility, tid, file, True)


@app.get("/api/weapons/{gun}/{tid}")
def weapon(gun: str, tid: str):
    return respond(get_store().weapon, gun, tid)


@app.get("/api/player/{tid}/{pid}")
def player(tid: str, pid: str, patches: str | None = None):
    return respond(get_store().player, tid, pid, insights_api.parse_patches(patches))


@app.get("/api/match/index")
def match_index():
    return respond(get_store().match_index)


@app.get("/api/match/{file}")
def match_game(file: str):
    return respond(get_store().match_game, file)


class TooBig(Exception):
    """An uploaded file over UPLOAD_MAX_MB."""


class BadForm(Exception):
    """The request body isn't a readable multipart form."""


def _too_big() -> JSONResponse:
    return JSONResponse({"error": f"This file is too big: Recon takes match files up to {UPLOAD_MAX_MB} MB. GRID's "
                                  f"events_<series id>_grid.jsonl.zst files are far smaller, so check it's the right file."},
                        status_code=413)


UPLOAD_FILES = {"events": "events.upload", "supplement": "supplement.upload"}   # form field -> name in the temp folder
FIELD_MAX = 64 << 10        # a plain form field (`replace`) is a few bytes


class _FormSink:
    """python-multipart callbacks: each file part goes straight into `folder` (no spooling of the whole body
    first), counted as it arrives; a part over UPLOAD_MAX_MB raises TooBig before its bytes reach the disk.
    Unknown file fields are read and dropped. `pending` holds bytes for the caller to write off the event loop."""

    def __init__(self, folder: Path):
        self.folder, self.limit = folder, UPLOAD_MAX_MB << 20
        self.files: dict[str, Path] = {}       # field -> saved path (file parts that had a filename)
        self.fields: dict[str, str] = {}
        self.pending: list[tuple] = []         # (open file, bytes)
        self._open: list = []
        self._hname = self._hvalue = self._disposition = b""
        self._part = None                      # (field, open file or None, bytearray for plain fields)
        self._size = 0

    def on_part_begin(self):
        self._disposition, self._part, self._size = b"", None, 0

    def on_header_field(self, data, start, end):
        self._hname += data[start:end]

    def on_header_value(self, data, start, end):
        self._hvalue += data[start:end]

    def on_header_end(self):
        if self._hname.lower() == b"content-disposition":
            self._disposition = self._hvalue
        self._hname = self._hvalue = b""

    def on_headers_finished(self):
        _, opts = parse_options_header(self._disposition)
        if b"name" not in opts:
            raise BadForm("a form part has no name")
        name = opts[b"name"].decode("utf-8", "replace")
        fh = None
        if b"filename" in opts:
            target = UPLOAD_FILES.get(name)
            if target is not None and name not in self.files and opts[b"filename"]:   # an empty file input: skip
                fh = open(self.folder / target, "wb")
                self._open.append(fh)
                self.files[name] = self.folder / target
            name = None if fh is None else name                                        # read and dropped
        self._part = (name, fh, bytearray())

    def on_part_data(self, data, start, end):
        name, fh, buf = self._part
        n = end - start
        self._size += n
        if fh is not None:
            if self._size > self.limit:
                raise TooBig
            self.pending.append((fh, bytes(data[start:end])))
        elif name is not None:
            if self._size > FIELD_MAX:
                raise BadForm(f"the form field {name!r} is too long")
            buf += data[start:end]

    def on_part_end(self):
        name, fh, buf = self._part
        if fh is None and name is not None:
            self.fields[name] = buf.decode("utf-8", "replace")

    def flush(self):
        for fh, chunk in self.pending:
            fh.write(chunk)
        self.pending.clear()

    def close(self):
        for fh in self._open:
            fh.close()


def _body(request: Request):
    """The request body as one async iterator, kept on the request: _save and _drain share it (a second
    request.stream() would raise "Stream consumed")."""
    if "recon_body" not in request.scope:
        request.scope["recon_body"] = request.stream().__aiter__()
    return request.scope["recon_body"]


async def _drain(request: Request) -> None:
    """Read the rest of the body and throw it away: answering mid-upload makes Vite's proxy (and browsers) see a reset."""
    try:
        async for _ in _body(request):
            pass
    except ClientDisconnect:
        pass


async def _save(request: Request, folder: Path) -> _FormSink:
    """Stream the multipart body into `folder`, enforcing the per-file cap while it arrives (TooBig / BadForm)."""
    ctype, params = parse_options_header(request.headers.get("content-type", ""))
    if ctype != b"multipart/form-data" or b"boundary" not in params:
        raise BadForm("not a multipart form")
    sink = _FormSink(folder)
    parser = MultipartParser(params[b"boundary"], {k: getattr(sink, k) for k in (
        "on_part_begin", "on_part_data", "on_part_end", "on_header_field", "on_header_value", "on_header_end",
        "on_headers_finished")})
    try:
        async for chunk in _body(request):
            try:
                parser.write(chunk)
            except (TooBig, BadForm):
                raise
            except Exception as exc:        # python-multipart's own parse errors
                raise BadForm(str(exc)) from None
            if sink.pending:
                await run_in_threadpool(sink.flush)
        parser.finalize()
    finally:
        sink.close()
    return sink


def _form_true(value: str | None) -> bool:
    return (value or "").strip().lower() in ("1", "true", "on", "yes", "y", "t")


def _final_name(path: Path, stem: str) -> str:
    """Keep the file's real format in its name: .jsonl.zst if it is zstd-compressed, else .jsonl."""
    with open(path, "rb") as fh:
        return f"{stem}.jsonl.zst" if fh.read(4) == ZSTD_MAGIC else f"{stem}.jsonl"


@app.post("/api/upload", openapi_extra={"requestBody": {"required": True, "content": {"multipart/form-data": {"schema": {
    "type": "object", "required": ["events"], "properties": {
        "events": {"type": "string", "format": "binary"}, "supplement": {"type": "string", "format": "binary"},
        "replace": {"type": "boolean", "default": False}}}}}}})
async def upload(request: Request):
    """A coach's new match: the events file (required) + the ability supplement (optional), .jsonl.zst or .jsonl.
    Form fields `events`, `supplement`, `replace`. Streamed straight to a temp folder (each file stops at
    UPLOAD_MAX_MB: 413), then saved in pipeline/out/uploads/{series id}/ (git-ignored), validated and loaded like
    `make db` does. 409 = that match is already loaded (send again with replace=true); 400 = not a usable match file."""
    OUT.mkdir(parents=True, exist_ok=True)
    tmp = Path(tempfile.mkdtemp(prefix=".upload-", dir=OUT))
    try:
        try:
            form = await _save(request, tmp)
        except TooBig:
            shutil.rmtree(tmp, ignore_errors=True)      # gone before the rest of the body is drained
            await _drain(request)
            return _too_big()
        except BadForm as exc:
            shutil.rmtree(tmp, ignore_errors=True)
            await _drain(request)
            if str(exc) == "not a multipart form":
                return _missing_events()
            return JSONResponse({"error": f"Couldn't read the upload ({exc}). Try again."}, status_code=400)
        except ClientDisconnect:
            return Response(status_code=400)
        if "events" not in form.files:
            return _missing_events()
        return await run_in_threadpool(_load_upload, form.files["events"], form.files.get("supplement"),
                                       _form_true(form.fields.get("replace")))
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def _missing_events() -> JSONResponse:
    """Same shape as FastAPI's own 422, plus a message the upload form can show."""
    return JSONResponse({"error": "Choose the match's events file to upload.",
                         "detail": [{"type": "missing", "loc": ["body", "events"], "msg": "Field required"}]},
                        status_code=422)


def _load_upload(ev: Path, sup: Path | None, replace: bool):
    """Validate and load the saved files (blocking: runs in the thread pool)."""
    s = get_store()
    if sup is not None and sup.stat().st_size == 0:
        sup = None
    try:
        sid = ingest.sniff_events(ev)
        if sup is not None:
            ingest.sniff_supplement(sup, sid)
    except ingest.UploadError as exc:
        return JSONResponse({"error": str(exc)}, status_code=400)
    existing = s.series_exists(sid)
    if existing and not replace:
        return JSONResponse({"error": f"Match {sid} is already loaded.", "exists": existing}, status_code=409)

    # keep the files (the database can be rebuilt from them: `make db` re-reads pipeline/out/uploads/)
    final = UPLOADS / ingest.check_series_id(sid)   # sniff_events checked it; never rmtree outside uploads/
    if final.resolve().parent != UPLOADS.resolve():
        return JSONResponse({"error": f"Match id {sid!r} can't be used as a folder name."}, status_code=400)
    shutil.rmtree(final, ignore_errors=True)
    final.mkdir(parents=True)
    ev_final = final / _final_name(ev, f"events_{sid}_grid")
    shutil.move(ev, ev_final)
    sup_final = None
    if sup is not None:
        sup_final = final / _final_name(sup, sid)
        shutil.move(sup, sup_final)
    try:
        t0 = time.time()
        report = s.load(ev_final, sup_final, sid)
        report["seconds"] = round(time.time() - t0, 1)
    except ingest.UploadError as exc:
        if not existing:
            shutil.rmtree(final, ignore_errors=True)
        return JSONResponse({"error": str(exc)}, status_code=400 if "another program" not in str(exc) else 423)
    except Exception as exc:   # anything unexpected in the file: say what, keep the app running
        if not existing:
            shutil.rmtree(final, ignore_errors=True)
        return JSONResponse({"error": f"Couldn't load this match: {type(exc).__name__}: {exc}"}, status_code=400)
    s.warm(tuple(t["id"] for t in report["teams"] if t["usable"]))
    return report


insights_api.register(app, get_store, respond, NotFound)


# A production build (`make build` -> web/dist) is served from the same address when it exists, so
# `make serve` needs no Vite at all. During development Vite serves the page and proxies /api here.
_DIST = REPO / "web" / "dist"
if _DIST.is_dir():
    from fastapi.staticfiles import StaticFiles
    app.mount("/", StaticFiles(directory=_DIST, html=True), name="web")
