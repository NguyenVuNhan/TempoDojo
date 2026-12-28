"""Hands section-finding tasks to the PC worker when no song is waiting to split."""

import json
import logging
import math
import re
import secrets
import threading
import time
from collections.abc import Callable
from pathlib import Path
from typing import Any

from stemapp.beat_repair import repair_beats
from stemapp.nas.db import Database
from stemapp.nas.deployment import SharedLock
from stemapp.nas.library import Library, youtube_of
from stemapp.nas.queue import BadFile, Gone, Queue, WrongVersion
from stemapp.shared import PARTS, SECTIONS_PROTOCOL, piece_count

logger = logging.getLogger(__name__)

SILENCE_LIMIT = 300
# Writing to the database can take a NAS a second, so signs of life are only noted this often.
NOTED_EVERY = 60
MOST_TRIES = 3
MAX_RAW_BYTES = 1_000_000
MAX_LABEL = 40
# Model frame rounding can place the last boundary slightly past the stored audio duration.
END_MARGIN = 2.0
WAIT_AFTER = {"memory": 3600, "slow": 3600, "broken": 600}
_MODEL_GROUPS = (("drums", "songformer"), ("allinone",))
_INDEX = re.compile(r"[0-9]{1,4}", re.ASCII)


def _read_beats(folder: Path) -> list[dict[str, Any]]:
    path = folder / "beats.json"
    if not path.is_file():
        return []
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []
    if not isinstance(data, list):
        return []
    return [
        {"t": float(beat["t"]), "down": bool(beat["down"])}
        for beat in data
        if isinstance(beat, dict)
        and type(beat.get("t")) in (int, float)
        and math.isfinite(beat["t"])
        and isinstance(beat.get("down"), bool)
    ]


def _finite_time(value: Any, limit: float) -> float:
    if type(value) not in (int, float) or not math.isfinite(value) or not (0.0 <= value <= limit):
        raise BadFile("Section times must be finite and within the song.")
    return float(value)


def _validate_raw(model: str, raw: Any, duration: float) -> str:
    if not isinstance(raw, dict):
        raise BadFile("Raw section data must be a JSON object.")
    try:
        encoded = json.dumps(raw, separators=(",", ":"), allow_nan=False)
    except (TypeError, ValueError) as error:
        raise BadFile("Raw section data must be finite JSON.") from error
    if len(encoded.encode("utf-8")) > MAX_RAW_BYTES:
        raise BadFile("Raw section data exceeds 1 MB.")

    limit = max(0.0, duration) + END_MARGIN
    if model == "drums":
        if set(raw) != {"changes", "fills"}:
            raise BadFile("Drum marks must contain only changes and fills.")
        changes, fills = raw["changes"], raw["fills"]
        if not isinstance(changes, list) or not isinstance(fills, list):
            raise BadFile("Drum changes and fills must be lists.")
        prev: float | None = None
        for value in changes:
            t = _finite_time(value, limit)
            if prev is not None and t <= prev:
                raise BadFile("Drum changes must rise strictly.")
            prev = t
        prev_end: float | None = None
        for pair in fills:
            if not isinstance(pair, list) or len(pair) != 2:
                raise BadFile("Each drum fill must be a [start, end] pair.")
            start = _finite_time(pair[0], limit)
            end = _finite_time(pair[1], limit)
            if end <= start or (prev_end is not None and start < prev_end):
                raise BadFile("Drum fills must rise without overlapping.")
            prev_end = end
        return encoded

    if set(raw) != {"segments"} or not isinstance(raw["segments"], list):
        raise BadFile("Model output must contain a segments list.")
    prev_end = None
    for segment in raw["segments"]:
        if not isinstance(segment, dict) or set(segment) != {"start", "end", "label"}:
            raise BadFile("Each segment must contain start, end and label.")
        start = _finite_time(segment["start"], limit)
        end = _finite_time(segment["end"], limit)
        if end <= start or (prev_end is not None and start < prev_end):
            raise BadFile("Segments must rise without overlapping.")
        label = segment["label"]
        if not isinstance(label, str) or not (1 <= len(label) <= MAX_LABEL):
            raise BadFile("Segment labels must be 1 to 40 characters.")
        prev_end = end
    return encoded


class Sections:
    def __init__(
        self, database: Database, library: Library, queue: Queue, now: Callable[[], float] = time.time
    ) -> None:
        self._database = database
        self._library = library
        self._queue = queue
        self._now = now
        self._lock = SharedLock(library.root / ".sections.lock") if library.deployed else threading.RLock()

    def forget_song(self, song_id: str) -> None:
        """Ends any active task and drops retries for a deleted song; runs, lists and changes stay."""
        with self._lock:
            with self._database.use() as db:
                db.execute("DELETE FROM section_tries WHERE song_id = ?", (song_id,))

    def claim(self, protocol: int, models: dict[str, str]) -> dict[str, Any] | None:
        with self._lock:
            now = self._now()
            self._queue.heard()
            if protocol != SECTIONS_PROTOCOL:
                raise WrongVersion
            # There is one worker, so a new claim ends any task that was still active.
            with self._database.use() as db:
                db.execute(
                    "UPDATE section_tries SET task = NULL, tries = tries + 1, last_seen = ?, reason = 'lost' "
                    "WHERE task IS NOT NULL",
                    (now,),
                )
            if self._queue.busy():
                return None

            ready = [song for song in self._library.list() if song["status"] == "ready"]
            if not ready or not models:
                return None

            with self._database.read() as db:
                done = {
                    (row["song_id"], row["model"], row["version"])
                    for row in db.execute("SELECT song_id, model, version FROM section_runs")
                }
                tries = {
                    (row["song_id"], row["model"], row["version"]): (row["tries"], row["not_before"])
                    for row in db.execute("SELECT song_id, model, version, tries, not_before FROM section_tries")
                }

            chosen = self._pick(ready, models, done, tries, now)
            if chosen is None:
                return None
            song, model, version = chosen
            task = secrets.token_hex(16)
            with self._database.use() as db:
                db.execute(
                    "INSERT INTO section_tries (song_id, model, version, task, last_seen, tries, not_before, reason) "
                    "VALUES (?, ?, ?, ?, ?, 0, 0, NULL) "
                    "ON CONFLICT (song_id, model, version) DO UPDATE SET task = excluded.task, last_seen = excluded.last_seen",
                    (song["id"], model, version, task, now),
                )
            frames = int(song["frames"])
            return {
                "task": task,
                "song": song["id"],
                "model": model,
                "version": version,
                "pieces": piece_count(frames),
                "frames": frames,
                "beats": _read_beats(self._library.folder(song["id"])),
            }

    def part(self, task: str, part: str, index: str) -> Path:
        with self._lock:
            song_id, _, _ = self._touch(task)
        if part not in PARTS or not _INDEX.fullmatch(index):
            raise KeyError(f"{part}/{index}")
        path = self._library.folder(song_id) / "parts" / part / f"{int(index):04d}.flac"
        if not path.is_file():
            raise KeyError(f"{part}/{index}")
        return path

    def alive(self, task: str) -> dict[str, bool]:
        with self._lock:
            self._touch(task)
            return {"stop": self._queue.busy()}

    def stopped(self, task: str) -> None:
        with self._lock:
            self._touch(task)
            with self._database.use() as db:
                row = db.execute("SELECT tries FROM section_tries WHERE task = ?", (task,)).fetchone()
                if row is None:
                    raise Gone("lost")
                if row["tries"] == 0:
                    db.execute("DELETE FROM section_tries WHERE task = ?", (task,))
                else:
                    db.execute("UPDATE section_tries SET task = NULL WHERE task = ?", (task,))

    def failed(self, task: str, reason: str) -> None:
        if reason not in WAIT_AFTER:
            raise BadFile("Unknown failure reason.")
        with self._lock:
            now = self._now()
            song_id, model, version = self._touch(task)
            with self._database.use() as db:
                db.execute(
                    "UPDATE section_tries SET task = NULL, last_seen = ?, tries = tries + 1, not_before = ?, reason = ? "
                    "WHERE task = ?",
                    (now, now + WAIT_AFTER[reason], reason, task),
                )
            logger.warning("Section task %s/%s (%s) failed: %s", song_id, model, version, reason)

    def done(self, task: str, raw: Any, seconds: float, device: str, peak_mib: int) -> None:
        if type(seconds) not in (int, float) or not math.isfinite(seconds) or seconds < 0:
            raise BadFile("Seconds must be a non-negative number.")
        if device not in ("cuda", "cpu"):
            raise BadFile("Device must be cuda or cpu.")
        if type(peak_mib) is not int or peak_mib < 0:
            raise BadFile("Peak memory must be a non-negative integer.")
        with self._lock:
            now = self._now()
            song_id, model, version = self._touch(task)
            song = self._library.get(song_id)
            raw_json = _validate_raw(model, raw, float(song["duration"]))
            beats_json = json.dumps(
                repair_beats(_read_beats(self._library.folder(song_id))), separators=(",", ":"), allow_nan=False
            )
            run_id = secrets.token_hex(8)
            with self._database.use() as db:
                db.execute(
                    "INSERT OR IGNORE INTO section_songs (song_id, video, title, artist, duration, beats) "
                    "VALUES (?, ?, ?, ?, ?, ?)",
                    (song_id, youtube_of(song), song["title"], song["artist"], float(song["duration"]), beats_json),
                )
                db.execute(
                    "INSERT INTO section_runs "
                    "(id, song_id, model, version, raw, shown, rules, made, seconds, device, peak_mib) "
                    "VALUES (?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?, ?)",
                    (run_id, song_id, model, version, raw_json, now, float(seconds), device, peak_mib),
                )
                db.execute(
                    "DELETE FROM section_tries WHERE song_id = ? AND model = ? AND version = ?",
                    (song_id, model, version),
                )

    def _pick(
        self,
        ready: list[dict[str, Any]],
        models: dict[str, str],
        done: set[tuple[str, str, str]],
        tries: dict[tuple[str, str, str], tuple[int, float]],
        now: float,
    ) -> tuple[dict[str, Any], str, str] | None:
        for group in _MODEL_GROUPS:
            for song in ready:
                for model in group:
                    version = models.get(model)
                    if not version:
                        continue
                    key = (song["id"], model, version)
                    if key in done:
                        continue
                    attempt = tries.get(key)
                    if attempt is not None and (attempt[0] >= MOST_TRIES or attempt[1] > now):
                        continue
                    return song, model, version
        return None

    def _touch(self, task: str) -> tuple[str, str, str]:
        """The song, model and version of a task that still counts. Mostly only reads, as it runs for every piece."""
        now = self._now()
        self._queue.heard()
        with self._database.read() as db:
            row = db.execute(
                "SELECT song_id, model, version, last_seen FROM section_tries WHERE task = ?", (task,)
            ).fetchone()
        if row is None:
            raise Gone("lost")
        silence = now - row["last_seen"]
        if silence >= SILENCE_LIMIT:
            with self._database.use() as db:
                db.execute(
                    "UPDATE section_tries SET task = NULL, tries = tries + 1, reason = 'lost' WHERE task = ?", (task,)
                )
            raise Gone("lost")
        try:
            self._library.get(row["song_id"])
        except KeyError:
            self.forget_song(row["song_id"])
            raise Gone("deleted") from None
        if abs(silence) >= NOTED_EVERY:
            with self._database.use() as db:
                db.execute("UPDATE section_tries SET last_seen = ? WHERE task = ?", (now, task))
        return row["song_id"], row["model"], row["version"]
