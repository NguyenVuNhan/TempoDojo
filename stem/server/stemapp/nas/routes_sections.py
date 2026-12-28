"""Section routes: PC worker tasks under /worker/sections and the owner's comparison under /api/sections."""

from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Response
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field, field_validator

from stemapp.nas.db import Database
from stemapp.nas.library import Library
from stemapp.nas.routes_people import owner_only
from stemapp.nas.section_scores import read_scores
from stemapp.nas.sections import Sections


class SectionClaim(BaseModel):
    protocol: int
    models: dict[str, str] = Field(default_factory=dict, max_length=20)

    @field_validator("models")
    @classmethod
    def _check_models(cls, value: dict[str, str]) -> dict[str, str]:
        for name, version in value.items():
            if not name or len(name) > 40 or not version or len(version) > 100:
                raise ValueError("invalid model name or version")
        return value


class SectionDone(BaseModel):
    raw: dict[str, Any]
    seconds: float = Field(ge=0.0, allow_inf_nan=False)
    device: Literal["cuda", "cpu"]
    peakMiB: int = Field(ge=0)


class SectionFailed(BaseModel):
    reason: Literal["memory", "slow", "broken"]


def section_worker_routes(sections: Sections) -> APIRouter:
    router = APIRouter(prefix="/worker/sections")

    @router.post("/claim", response_model=None)
    def claim(form: SectionClaim) -> dict[str, Any] | Response:
        return sections.claim(form.protocol, form.models) or Response(status_code=204)

    @router.get("/{task}/parts/{part}/{index}")
    def part(task: str, part: str, index: str) -> FileResponse:
        try:
            path = sections.part(task, part, index)
        except KeyError:
            raise HTTPException(404, "Part not found.") from None
        return FileResponse(path, media_type="audio/flac")

    @router.post("/{task}/alive")
    def alive(task: str) -> dict[str, bool]:
        return sections.alive(task)

    @router.post("/{task}/done", status_code=204)
    def done(task: str, form: SectionDone) -> None:
        sections.done(task, form.raw, form.seconds, form.device, form.peakMiB)

    @router.post("/{task}/stopped", status_code=204)
    def stopped(task: str) -> None:
        sections.stopped(task)

    @router.post("/{task}/failed", status_code=204)
    def failed(task: str, form: SectionFailed) -> None:
        sections.failed(task, form.reason)

    return router


def section_scores_routes(database: Database, library: Library) -> APIRouter:
    router = APIRouter(prefix="/api/sections", dependencies=[Depends(owner_only)])

    @router.get("")
    def scores() -> dict[str, Any]:
        return read_scores(database, library)

    return router
