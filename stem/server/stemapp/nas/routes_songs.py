"""The song list, the songs, and how each person has them set up."""

import logging
import re
import sqlite3
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request, Response, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field, field_validator, model_validator

from stemapp.nas.entries import Entries
from stemapp.nas.guard import LARGEST_SONG, TOO_BIG
from stemapp.nas.library import Library, has_room
from stemapp.nas.people import Person
from stemapp.nas.queue import Queue
from stemapp.nas.routes_people import owner_only, signed_in
from stemapp.nas.sections import Sections
from stemapp.nas.settings import Settings
from stemapp.nas.youtube import look_up, video_id
from stemapp.shared import PARTS

logger = logging.getLogger(__name__)
ALLOWED_EXTENSIONS = frozenset({".mp3", ".wav", ".flac", ".m4a", ".ogg", ".mp4"})
_KINDS = {"parts": ("flac", "audio/flac"), "small": ("m4a", "audio/mp4")}
_INDEX = re.compile(r"[0-9]{1,4}", re.ASCII)


class SongPatch(BaseModel):
    title: str | None = Field(None, max_length=300)
    artist: str | None = Field(None, max_length=300)


class Link(BaseModel):
    link: str = Field(max_length=2000)


class PartState(BaseModel):
    volume: float = Field(ge=0.0, le=1.0, allow_inf_nan=False)
    mute: bool


class LoopState(BaseModel):
    a: float = Field(ge=0.0, allow_inf_nan=False)
    b: float = Field(allow_inf_nan=False)
    on: bool

    @model_validator(mode="after")
    def _check_order(self) -> "LoopState":
        if self.b <= self.a:
            raise ValueError("loop end must be greater than loop start")
        return self


class BeatState(BaseModel):
    t: float = Field(ge=0.0, allow_inf_nan=False)
    down: bool


class SongStateChanges(BaseModel):
    """Any of these may be left out; the defaults are never saved."""

    speed: float = Field(100, ge=50.0, le=100.0, allow_inf_nan=False)
    click: bool = True
    clickVolume: float = Field(0.7, ge=0.0, le=1.0, allow_inf_nan=False)
    loop: LoopState | None = None
    parts: dict[str, PartState] = {}
    beats: list[BeatState] | None = Field(None, max_length=50_000)

    @field_validator("parts")
    @classmethod
    def _check_parts(cls, value: dict[str, PartState]) -> dict[str, PartState]:
        if set(value) != set(PARTS):
            raise ValueError(f"parts must contain exactly {', '.join(PARTS)}")
        return value


def _allowed(filename: str) -> bool:
    return Path(filename.replace("\\", "/").rsplit("/", 1)[-1]).suffix.lower() in ALLOWED_EXTENSIONS


def songs_routes(
    library: Library, settings: Settings, queue: Queue, entries: Entries, sections: Sections | None = None,
) -> APIRouter:
    router = APIRouter(prefix="/api/songs")

    def find(song_id: str) -> dict[str, Any]:
        try:
            return library.get(song_id)
        except KeyError as error:
            raise HTTPException(404, "This song was deleted.") from error

    def seen_by(person: Person, *songs: dict[str, Any]) -> list[dict[str, Any]]:
        """The songs, each with when this person last opened it, and who has it on their list in TempoDojo."""
        opened, listeners = settings.opened(person.id), entries.listeners()
        return [{**song, "openedAt": opened.get(song["id"]), "people": listeners.get(song["id"], [])} for song in songs]

    @router.get("")
    def list_songs(person: Person = Depends(signed_in)) -> dict[str, Any]:
        queue.check_silence()
        return {"songs": seen_by(person, *library.list()), "worker": queue.worker_state()}

    @router.post("", status_code=201)
    def add_song(file: UploadFile, response: Response, person: Person = Depends(signed_in)) -> dict[str, Any]:
        if not _allowed(file.filename or ""):
            raise HTTPException(415, "Use an MP3, WAV, FLAC, M4A, OGG or MP4 file.")
        if (file.size or 0) > LARGEST_SONG:
            raise HTTPException(413, TOO_BIG)
        song = library.add(file.file, file.filename or "")
        with queue.adding:
            there = library.same_file(song["id"])
            if there is None:
                return seen_by(person, song)[0]
            queue.delete(song["id"])
            response.status_code = 200
            return seen_by(person, queue.already_there(there))[0]

    @router.post("/link", status_code=201)
    def add_link(form: Link, response: Response, person: Person = Depends(signed_in)) -> dict[str, Any]:
        video = video_id(form.link)
        if video is None:
            raise HTTPException(422, "This isn't a link to a YouTube video.")
        if not has_room(library.root, 0):
            raise HTTPException(507, "Not enough disk space.")
        there = library.find_video(video)
        name = None if there else look_up(video)
        with queue.adding:
            there = library.find_video(video)
            if there is None:
                return seen_by(person, library.add_video(video, *(name or ("YouTube video", ""))))[0]
            response.status_code = 200
            return seen_by(person, queue.already_there(queue.with_picture(there)))[0]

    @router.get("/{song_id}")
    def get_song(song_id: str, request: Request, person: Person = Depends(signed_in)) -> dict[str, Any]:
        if find(song_id)["status"] != "ready":
            raise HTTPException(409, "This song isn't ready yet.")
        try:
            detail = library.detail(song_id)
        except KeyError as error:
            raise HTTPException(404, "This song was deleted.") from error
        try:
            settings.opened_now(person.id, song_id)
        except (sqlite3.Error, OSError):
            logger.exception("Could not record when %s opened %s", person.id, song_id)
        return {**detail, "state": settings.get(person.id, song_id), "near": request.state.near()}

    @router.patch("/{song_id}")
    def rename(song_id: str, patch: SongPatch, person: Person = Depends(owner_only)) -> dict[str, Any]:
        find(song_id)
        fields = {name: (value or "").strip() for name, value in patch.model_dump(exclude_unset=True).items()}
        if fields.get("title") == "":
            raise HTTPException(422, "Title cannot be blank.")
        return seen_by(person, library.update(song_id, renamed=True, **fields))[0]

    @router.delete("/{song_id}", status_code=204, dependencies=[Depends(owner_only)])
    def delete_song(song_id: str) -> None:
        find(song_id)
        try:
            queue.delete(song_id)
        except KeyError as error:
            raise HTTPException(404, "This song was deleted.") from error
        except PermissionError as error:  # only on Windows, where open files can't be moved
            raise HTTPException(409, "This song is in use. Try again in a moment.") from error
        settings.forget_song(song_id)
        entries.forget_song(song_id)
        if sections is not None:
            sections.forget_song(song_id)

    @router.post("/{song_id}/retry")
    def retry(song_id: str, person: Person = Depends(owner_only)) -> dict[str, Any]:
        if find(song_id)["status"] != "failed":
            raise HTTPException(409, "Only failed songs can be retried.")
        return seen_by(person, queue.retry(song_id))[0]

    @router.patch("/{song_id}/state", status_code=204)
    def change_state(song_id: str, changes: SongStateChanges, person: Person = Depends(signed_in)) -> None:
        find(song_id)
        settings.change(person.id, song_id, changes.model_dump(exclude_unset=True))

    @router.get("/{song_id}/video")
    def video(song_id: str) -> FileResponse:
        find(song_id)
        path = library.folder(song_id) / "video.mp4"
        if not path.is_file():
            raise HTTPException(404, "Video not found.")
        return FileResponse(path, media_type="video/mp4", headers={"Cache-Control": "no-store"})

    @router.get("/{song_id}/{kind}/{part}/{name}")
    def piece(song_id: str, kind: str, part: str, name: str) -> FileResponse:
        find(song_id)
        extension, media_type = _KINDS.get(kind, ("", ""))
        index, _, given = name.partition(".")
        if not extension or part not in PARTS or given != extension or not _INDEX.fullmatch(index):
            raise HTTPException(404, "Part not found.")
        path = library.folder(song_id) / kind / part / f"{int(index):04d}.{extension}"
        if not path.is_file():
            raise HTTPException(404, "Part not found.")
        return FileResponse(path, media_type=media_type, headers={"Cache-Control": "no-store"})

    return router


def usage_routes(library: Library, entries: Entries) -> APIRouter:
    router = APIRouter(prefix="/api/usage", dependencies=[Depends(owner_only)])
    sizes: dict[str, int] = {}  # of finished songs, which have hundreds of files each and don't change

    def size(song: dict[str, Any]) -> int:
        if song["status"] != "ready":
            return library.size(song["id"])
        if song["id"] not in sizes:
            sizes[song["id"]] = library.size(song["id"])
        return sizes[song["id"]]

    @router.get("/songs")
    def splits() -> list[dict[str, Any]]:
        listeners = entries.listeners()
        return [
            {"id": song["id"], "title": song["title"], "artist": song["artist"], "status": song["status"],
             "people": listeners.get(song["id"], []), "bytes": size(song)}
            for song in library.list()
        ]

    return router
