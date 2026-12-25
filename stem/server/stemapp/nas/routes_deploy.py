"""Where the PC reports that an update failed. The guard has already checked the key for this."""

import json
import os
import tempfile
import threading
import time
from collections import deque
from pathlib import Path
from typing import Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, Field

MOST_AN_HOUR = 60
MOST_WAITING = 100


class Report(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str = Field(pattern=r"^[0-9]{20}-[0-9a-f]{8}$")
    host: Literal["pc"]
    resolved: bool = False
    build: int = Field(0, ge=0, lt=10**9)
    phase: str = Field("", pattern=r"^[a-z]{0,20}$")
    cause: str = Field("", max_length=200)
    rollback: Literal["restored", "failed", "unnecessary"] = "unnecessary"


def deploy_routes(data_dir: Path) -> APIRouter:
    router = APIRouter(prefix="/deploy")
    folder = data_dir / "incidents"
    lock = threading.Lock()
    recent: deque[float] = deque()

    @router.post("/incidents", status_code=204)
    def incident(form: Report) -> None:
        """The NAS's own update task takes the file from here and sends the email."""
        with lock:
            now = time.monotonic()
            while recent and now - recent[0] > 3600:
                recent.popleft()
            if len(recent) >= MOST_AN_HOUR:
                raise HTTPException(429, "Too many reports.")
            recent.append(now)
            folder.mkdir(exist_ok=True)
            target = folder / f"{form.id}.json"
            if not target.exists() and sum(1 for _ in folder.glob("*.json")) >= MOST_WAITING:
                raise HTTPException(429, "Too many reports are waiting.")
            with tempfile.NamedTemporaryFile("w", dir=folder, encoding="utf-8", delete_on_close=False) as file:
                json.dump(form.model_dump(), file)
                file.flush()
                os.fsync(file.fileno())
                file.close()
                os.replace(file.name, target)

    return router
