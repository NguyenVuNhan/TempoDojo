"""What TempoDojo may ask for, on a port of its own. Cloudflare passes the requests on and proves itself with a key.

People only ever see their own list. Nothing here may tell them whether a split was already there, or whose it was.
"""

import hmac
import ipaddress
import json
import re
from typing import Any

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool
from starlette.datastructures import Headers, MutableHeaders

from stemapp.nas.db import Database
from stemapp.nas.entries import Entries, TooMany
from stemapp.nas.errors import answer, refusal, tell_errors
from stemapp.nas.guard import APP_KEY, Busy
from stemapp.nas.library import Library, has_room
from stemapp.nas.passes import DevicesFull, Passes
from stemapp.nas.people import Refused, fingerprint
from stemapp.nas.queue import BadFile, Queue
from stemapp.nas.sections import MAX_SECTIONS_BYTES, Sections
from stemapp.nas.sheets import MAX_MARKS_BYTES, Sheets
from stemapp.nas.youtube import look_up, video_id
from stemapp.shared import PARTS, piece_count

ACTIVATE = "/app/v1/activate"
LARGEST_REQUEST = 16_000
_PIECE = re.compile(r"([0-9]{4})\.m4a", re.ASCII)


class Activation(BaseModel):
    code: str = Field(max_length=100)
    label: str = Field("", max_length=200)


class Link(BaseModel):
    link: str = Field(max_length=2000)


class AppGuard:
    """Lets nothing through without Cloudflare's key and, except for activating, a pass that still counts."""

    def __init__(self, app, database: Database, passes: Passes, busy: Busy) -> None:
        self._app = app
        self._busy = busy
        self._database = database
        self._passes = passes

    async def __call__(self, scope, receive, send) -> None:
        if scope["type"] != "http":
            await self._app(scope, receive, send)
            return
        with self._busy:
            await self._http(scope, receive, send)

    async def _http(self, scope, receive, send) -> None:
        headers = Headers(scope=scope)

        async def send_safely(message) -> None:
            if message["type"] == "http.response.start":
                out = MutableHeaders(scope=message)
                out["X-Content-Type-Options"] = "nosniff"
                out["Cache-Control"] = "no-store"
            await send(message)

        async def refuse(status: int, detail: str) -> None:
            await JSONResponse({"detail": detail}, status)(scope, receive, send_safely)

        if not await run_in_threadpool(self._is_cloudflare, headers.get("x-stem-key", "")):
            return await refuse(401, "Wrong key.")
        kind, _, device_pass = headers.get("authorization", "").partition(" ")
        person = await run_in_threadpool(self._passes.who, device_pass) if kind == "Bearer" else None
        if person is None and scope["path"] != ACTIVATE:
            return await refuse(401, "This device is no longer active.")
        scope.setdefault("state", {}).update(
            person=person, device_pass=device_pass, address=headers.get("x-stem-client", "").strip()[:100]
        )

        body = b""
        more = True
        while more:
            message = await receive()
            if message["type"] == "http.disconnect":
                return
            body += message.get("body", b"")
            more = message.get("more_body", False)
            if len(body) > LARGEST_REQUEST:
                return await refuse(413, "This request is too big.")
        told = False

        async def receive_again():
            nonlocal told
            if told:
                return await receive()
            told = True
            return {"type": "http.request", "body": body, "more_body": False}

        await self._app(scope, receive_again, send_safely)

    def _is_cloudflare(self, key: str) -> bool:
        wanted = self._database.get(APP_KEY)
        return wanted is not None and hmac.compare_digest(fingerprint(key), wanted)


def create_app_api(
    database: Database, library: Library, queue: Queue, passes: Passes, entries: Entries, busy: Busy,
    sections: Sections | None = None, sheets: Sheets | None = None,
) -> FastAPI:
    sections = sections or Sections(database, library, queue)
    sheets = sheets or Sheets(database, library)
    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
    tell_errors(app)

    @app.exception_handler(Refused)
    async def refused(_request: Request, error: Refused) -> JSONResponse:
        return refusal(error, 409 if isinstance(error, DevicesFull) else 403)

    @app.exception_handler(TooMany)
    async def too_many(_request: Request, error: TooMany) -> JSONResponse:
        return answer(429, str(error))

    @app.exception_handler(BadFile)
    async def bad_file(_request: Request, error: BadFile) -> JSONResponse:
        return answer(422, str(error))

    def find(request: Request, entry_id: str) -> tuple[dict[str, Any], dict[str, Any]]:
        try:
            return entries.get(request.state.person.id, entry_id)
        except KeyError:
            raise HTTPException(404, "This song isn't on your list.") from None

    def reason(song: dict[str, Any]) -> str | None:
        if song.get("sameAs"):  # the message names the other song, which this person may know nothing about
            return "This didn't work. Try again."
        # Files can only be added in the admin site.
        return song["error"] and song["error"].replace(", or add a file", "")

    def shown(person_id: int, entry: dict[str, Any], song: dict[str, Any]) -> dict[str, Any]:
        ready = song["status"] == "ready"
        frames = song["frames"] if ready else 0
        return {
            "id": entry["id"],
            "video": entry["video"],
            "title": entry["title"],
            "artist": entry["artist"],
            "status": song["status"],
            "progress": song["progress"],
            "error": reason(song),
            "worker": queue.worker_state(),
            "duration": song["duration"] if ready else 0,
            "frames": frames,
            "pieces": piece_count(frames),
            "beats": library.app_beats(song["id"]) if ready else [],
            "shift": entry["shift"],
            "sections": sections.answer(person_id, song),
            "sheet": sheets.news(person_id, song),
        }

    @app.post(ACTIVATE)
    def activate(form: Activation, request: Request) -> dict[str, str]:
        try:
            ipaddress.ip_address(request.state.address)
        except ValueError:  # wrong guesses would count for everybody at once
            raise HTTPException(400, "The caller's address is missing.") from None
        person, device_pass = passes.activate(form.code, form.label, request.state.address)
        return {"name": person.name, "pass": device_pass}

    @app.get("/app/v1/me")
    def me(request: Request) -> dict[str, str]:
        return {"name": request.state.person.name}

    @app.post("/app/v1/deactivate", status_code=204)
    def deactivate(request: Request) -> None:
        passes.deactivate(request.state.device_pass)

    @app.post("/app/v1/songs")
    def add(form: Link, request: Request) -> dict[str, Any]:
        video = video_id(form.link)
        if video is None:
            raise HTTPException(422, "This isn't a link to a YouTube video.")
        if not has_room(library.root, 0):
            raise HTTPException(507, "Not enough disk space.")
        entry = entries.add(request.state.person.id, video, look_up(video))
        return shown(request.state.person.id, *find(request, entry["id"]))

    @app.get("/app/v1/songs/{entry_id}")
    def song(entry_id: str, request: Request) -> dict[str, Any]:
        queue.check_silence()
        return shown(request.state.person.id, *find(request, entry_id))

    @app.put("/app/v1/songs/{entry_id}/sections")
    async def save_sections(entry_id: str, request: Request) -> dict[str, Any]:
        _, song = await run_in_threadpool(find, request, entry_id)
        raw = await request.body()
        if len(raw) > MAX_SECTIONS_BYTES:
            raise HTTPException(422, "This sections update is too big.")
        try:
            body = json.loads(raw, parse_constant=lambda _: (_ for _ in ()).throw(ValueError()))
        except ValueError:
            raise HTTPException(422, "The sections update must be valid JSON.") from None
        return await run_in_threadpool(sections.save, request.state.person.id, song, body)

    @app.get("/app/v1/songs/{entry_id}/sheet")
    def sheet(entry_id: str, request: Request) -> dict[str, Any]:
        _, song = find(request, entry_id)
        return sheets.answer(request.state.person.id, song)

    @app.put("/app/v1/songs/{entry_id}/sheet")
    async def save_sheet(entry_id: str, request: Request) -> dict[str, Any]:
        _, song = await run_in_threadpool(find, request, entry_id)
        raw = await request.body()
        if len(raw) > MAX_MARKS_BYTES:
            raise HTTPException(422, "This sheet update is too big.")
        try:
            body = json.loads(raw, parse_constant=lambda _: (_ for _ in ()).throw(ValueError()))
        except (ValueError, RecursionError):
            raise HTTPException(422, "The sheet update must be valid JSON.") from None
        return await run_in_threadpool(sheets.save, request.state.person.id, song, body)

    @app.delete("/app/v1/songs/{entry_id}", status_code=204)
    def remove(entry_id: str, request: Request) -> None:
        find(request, entry_id)
        entries.remove(request.state.person.id, entry_id)

    @app.post("/app/v1/songs/{entry_id}/used", status_code=204)
    def used(entry_id: str, request: Request) -> None:
        find(request, entry_id)
        entries.played(request.state.person.id, entry_id)

    @app.get("/app/v1/songs/{entry_id}/{part}/{name}")
    def piece(entry_id: str, part: str, name: str, request: Request) -> FileResponse:
        _, song = find(request, entry_id)
        if song["status"] != "ready":
            raise HTTPException(409, "This song isn't ready yet.")
        known = _PIECE.fullmatch(name)
        path = library.folder(song["id"]) / "small" / part / name
        if known is None or part not in PARTS or not path.is_file():
            raise HTTPException(404, "Part not found.")
        return FileResponse(path, media_type="audio/mp4")

    app.add_middleware(AppGuard, database=database, passes=passes, busy=busy)
    return app
