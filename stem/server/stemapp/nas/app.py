"""Puts the NAS service together."""

import errno
import sqlite3
import tempfile
from typing import NamedTuple

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse
from starlette.exceptions import HTTPException

from stemapp.nas.config import Config
from stemapp.nas.db import SCHEMA, Database
from stemapp.nas.entries import Entries
from stemapp.nas.guard import Guard
from stemapp.nas.imports import Importer
from stemapp.nas.library import Library
from stemapp.nas.people import People, Refused, Throttled, WrongSignIn
from stemapp.nas.queue import BadFile, Gone, Missing, Queue, WrongVersion
from stemapp.nas.routes_deploy import deploy_routes
from stemapp.nas.routes_people import people_routes
from stemapp.nas.routes_songs import songs_routes
from stemapp.nas.routes_worker import worker_routes
from stemapp.nas.settings import Settings
from stemapp.shared import OLDEST_PROTOCOL, PROTOCOL


def create_app(
    config: Config, database: Database, library: Library, people: People, settings: Settings, queue: Queue
) -> FastAPI:
    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
    app.state.requests = 0

    @app.get("/internal/requests")
    async def requests() -> int:
        return app.state.requests

    def answer(status: int, detail: str, **more) -> JSONResponse:
        return JSONResponse({"detail": detail, **more}, status)

    @app.exception_handler(RequestValidationError)
    async def invalid(_request: Request, error: RequestValidationError) -> JSONResponse:
        # Never echo what was sent: it may be a password.
        first = error.errors()[0]
        where = ".".join(str(part) for part in first["loc"] if part != "body")
        return answer(422, f"{where}: {first['msg']}" if where else first["msg"])

    @app.exception_handler(HTTPException)
    async def http_error(_request: Request, error: HTTPException) -> JSONResponse:
        return JSONResponse({"detail": str(error.detail)}, error.status_code, headers=error.headers)

    @app.exception_handler(Refused)
    async def refused(_request: Request, error: Refused) -> JSONResponse:
        if isinstance(error, Throttled):
            return JSONResponse({"detail": str(error)}, 429, headers={"Retry-After": str(error.seconds)})
        return answer(403 if isinstance(error, WrongSignIn) else 422, str(error))

    @app.exception_handler(Gone)
    async def gone(_request: Request, error: Gone) -> JSONResponse:
        return answer(410, "This job is over.", reason=error.reason)

    @app.exception_handler(WrongVersion)
    async def wrong_version(_request: Request, _error: WrongVersion) -> JSONResponse:
        return answer(409, "The worker and the NAS service are different versions.")

    @app.exception_handler(BadFile)
    async def bad_file(_request: Request, error: BadFile) -> JSONResponse:
        return answer(422, str(error))

    @app.exception_handler(Missing)
    async def missing(_request: Request, error: Missing) -> JSONResponse:
        return answer(409, "Some files are missing.", missing=error.paths)

    @app.exception_handler(OSError)
    async def disk(_request: Request, error: OSError) -> JSONResponse:
        if error.errno == errno.ENOSPC:
            return answer(507, "Not enough disk space.")
        raise error

    @app.get("/api/health")
    def health() -> dict:
        return {"ok": True}

    @app.get("/internal/ready")
    def ready() -> dict:
        try:
            database.validate()
            web = config.web_dir
            if not web or not (web / "index.html").stat().st_size or not any((web / "assets").glob("*.js")):
                raise RuntimeError
            with tempfile.TemporaryFile(dir=config.data_dir) as probe:
                probe.write(b"ok")
                probe.flush()
        except (OSError, RuntimeError, sqlite3.Error):
            raise HTTPException(503, "Not ready.") from None
        return {"build": config.build, "schema": SCHEMA, "protocol": [OLDEST_PROTOCOL, PROTOCOL],
                "coordinator": queue.coordinator}

    app.include_router(people_routes(people, config.address))
    app.include_router(songs_routes(library, settings, queue))
    app.include_router(worker_routes(queue))
    app.include_router(deploy_routes(config.data_dir))

    if config.web_dir is not None:
        root = config.web_dir.resolve()

        @app.get("/{path:path}")
        def web(path: str) -> FileResponse:
            if path.startswith(("api/", "worker/", "deploy/")):
                raise HTTPException(404, "Not found.")
            file = (root / path).resolve()
            if path and file.is_relative_to(root) and file.is_file():
                # Built files carry their version in the name; the page itself doesn't.
                fixed = path.startswith("assets/")
                return FileResponse(
                    file, headers={"Cache-Control": "public, max-age=31536000, immutable" if fixed else "no-cache"}
                )
            return FileResponse(root / "index.html", headers={"Cache-Control": "no-cache"})

    app.add_middleware(Guard, config=config, database=database, people=people)
    return app


class Parts(NamedTuple):
    app: FastAPI
    database: Database
    people: People
    queue: Queue
    importer: Importer


def build(config: Config) -> Parts:
    database = Database(config.data_dir / "app.db", initialize=not config.slot)
    library = Library(config.data_dir, deployed=bool(config.slot))
    people = People(database)
    queue = Queue(database, library)
    settings = Settings(database)
    entries = Entries(database, library, queue)
    queue.on_same, queue.on_named = entries.moved, entries.named
    app = create_app(config, database, library, people, settings, queue)
    return Parts(app, database, people, queue, Importer(config.data_dir / "import", library, people, settings))
