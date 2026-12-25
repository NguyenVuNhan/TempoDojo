"""What the PC worker may ask for. The guard has already checked its key."""

from collections.abc import Iterator
from contextlib import contextmanager
from typing import Literal

from fastapi import APIRouter, Header, HTTPException, Request, Response
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool

from stemapp.nas.queue import LeaseBusy, Queue
from stemapp.shared import OLDEST_PROTOCOL, PROTOCOL


class Claim(BaseModel):
    protocol: int
    have: str | None = Field(None, max_length=12)


class Progress(BaseModel):
    progress: int
    status: Literal["downloading", "splitting"] = "splitting"


class Finish(BaseModel):
    frames: int = Field(gt=0, le=44100 * 3600 * 3)
    files: dict[str, str]


class Fail(BaseModel):
    reason: Literal[
        "unreadable", "split", "beats", "disk", "nas_disk", "slow", "long", "video",
        "yt_private", "yt_paid", "yt_age", "yt_region", "yt_live", "yt_gone", "yt_busy", "yt_network", "yt_broken",
    ]


class Print(BaseModel):
    print: str = Field(max_length=8_000_000)


class Same(BaseModel):
    song: str = Field(max_length=12)
    # Missing from workers of protocol 3.
    shift: float | None = Field(None, ge=-20, le=20, allow_inf_nan=False)


class Downloaded(BaseModel):
    title: str = Field(max_length=1000)
    channel: str = Field("", max_length=1000)
    track: str = Field("", max_length=1000)
    artist: str = Field("", max_length=1000)


@contextmanager
def _still_there() -> Iterator[None]:
    try:
        yield
    except KeyError:
        raise HTTPException(404, "This song was deleted.") from None


def worker_routes(queue: Queue) -> APIRouter:
    router = APIRouter(prefix="/worker")

    @router.get("/version")
    def version() -> dict:
        return {"protocol": [OLDEST_PROTOCOL, PROTOCOL]}

    @router.post("/claim", response_model=None)
    def claim(form: Claim) -> dict | Response:
        try:
            return queue.claim(form.protocol, form.have) or Response(status_code=204)
        except LeaseBusy:
            raise HTTPException(503, "A job is still active. Retry later.") from None

    @router.get("/jobs/{job}/source")
    def source(job: str) -> FileResponse:
        return FileResponse(queue.source(job))

    @router.get("/jobs/{job}/alike")
    def alike(job: str, seconds: float) -> list[dict[str, str | None]]:
        return queue.alike(job, seconds)

    @router.get("/jobs/{job}/songs/{song_id}/source")
    def source_of(job: str, song_id: str) -> FileResponse:
        with _still_there():
            return FileResponse(queue.source_of(job, song_id))

    @router.put("/jobs/{job}/songs/{song_id}/print", status_code=204)
    def save_print(job: str, song_id: str, form: Print) -> None:
        with _still_there():
            queue.save_print(job, song_id, form.print)

    @router.post("/jobs/{job}/same", status_code=204)
    def same(job: str, form: Same) -> None:
        queue.same(job, form.song, form.shift)

    @router.post("/jobs/{job}/downloaded", status_code=204)
    def downloaded(job: str, form: Downloaded) -> None:
        queue.downloaded(job, form.model_dump())

    @router.post("/jobs/{job}/progress", status_code=204)
    def progress(job: str, form: Progress) -> None:
        queue.progress(job, form.progress, form.status)

    @router.get("/jobs/{job}/files")
    def received(job: str) -> dict[str, str]:
        return queue.received(job)

    @router.put("/jobs/{job}/files/{path:path}", status_code=204)
    async def put(job: str, path: str, request: Request, x_sha256: str = Header()) -> None:
        await run_in_threadpool(queue.put, job, path, await request.body(), x_sha256)

    @router.post("/jobs/{job}/finish", status_code=204)
    def finish(job: str, form: Finish) -> None:
        queue.finish(job, form.frames, form.files)

    @router.post("/jobs/{job}/fail", status_code=204)
    def fail(job: str, form: Fail) -> None:
        queue.fail(job, form.reason)

    return router
