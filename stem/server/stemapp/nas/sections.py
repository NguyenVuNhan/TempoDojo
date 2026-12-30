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
from stemapp.nas.section_rules import KINDS, MAX_PARTS, RULES, shown
from stemapp.shared import PARTS, SECTIONS_PROTOCOL, piece_count

logger = logging.getLogger(__name__)

SILENCE_LIMIT = 300
# Writing to the database can take a NAS a second, so signs of life are only noted this often.
NOTED_EVERY = 60
MOST_TRIES = 3
MAX_RAW_BYTES = 1_000_000
MAX_HITS = 20_000
MAX_HEARD_BYTES = 600_000
MAX_LABEL = 40
HITS_PREFIX = "hits."
_DOUBTS = frozenset({None, "soft", "few"})
_HIT_KIND = re.compile(r"[a-z]+(?:\.[a-z]+)?", re.ASCII)
MAX_SECTIONS_BYTES = 15_000
MAX_CHANGES = 10
MAX_NAME_CHARS = 40
MAX_NAME_BYTES = 80
MAX_ID = 64
MIN_GAP = 0.25
DAY_MS = 86_400_000
CHANGE_OPS = frozenset({"move", "rename", "split", "merge", "delete", "undo", "right"})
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


def _finite_time(value: Any, limit: float, label: str = "Section") -> float:
    if type(value) not in (int, float) or not math.isfinite(value) or not (0.0 <= value <= limit):
        raise BadFile(f"{label} times must be finite and within the song.")
    return float(value)


def _unit_score(value: Any, label: str) -> float:
    if type(value) not in (int, float) or not math.isfinite(value) or not (0.0 <= value <= 1.0):
        raise BadFile(f"{label} must be a number from 0 to 1.")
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

    if model.startswith(HITS_PREFIX):
        if set(raw) != {"format", "hits", "doubt", "heard"}:
            raise BadFile("Hit data must contain format, hits, doubt and heard.")
        if type(raw["format"]) is not int or raw["format"] != 1:
            raise BadFile("Hit format must be 1.")
        if raw["doubt"] not in _DOUBTS:
            raise BadFile("Hit doubt must be null, soft or few.")
        heard = raw["heard"]
        if not isinstance(heard, dict):
            raise BadFile("Heard data must be a JSON object.")
        if len(json.dumps(heard, separators=(",", ":"), allow_nan=False).encode("utf-8")) > MAX_HEARD_BYTES:
            raise BadFile("Heard data exceeds 600 kB.")
        hits = raw["hits"]
        if not isinstance(hits, list):
            raise BadFile("Hits must be a list.")
        if len(hits) > MAX_HITS:
            raise BadFile(f"At most {MAX_HITS} hits are allowed.")
        prev_t: float | None = None
        for hit in hits:
            if not isinstance(hit, list) or len(hit) != 4:
                raise BadFile("Each hit must be a [t, kind, strength, sure] list.")
            t = _finite_time(hit[0], limit, "Hit")
            if prev_t is not None and t < prev_t:
                raise BadFile("Hit times must rise.")
            kind = hit[1]
            if not isinstance(kind, str) or len(kind) > MAX_LABEL or _HIT_KIND.fullmatch(kind) is None:
                raise BadFile("Hit kind must be 1 to 40 lowercase letters with an optional dot detail.")
            _unit_score(hit[2], "Hit strength")
            _unit_score(hit[3], "Hit sureness")
            prev_t = t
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


def _clean_ms(value: Any, now_ms: int, label: str) -> int | float:
    if type(value) not in (int, float) or not math.isfinite(value) or value < 0:
        raise BadFile(f"{label} must be a non-negative timestamp.")
    if value > now_ms + DAY_MS:
        return now_ms
    as_float = float(value)
    return int(as_float) if as_float.is_integer() else as_float


def _validate_id_str(value: Any, label: str) -> str:
    if not isinstance(value, str) or not (1 <= len(value) <= MAX_ID):
        raise BadFile(f"{label} must be a non-empty string.")
    return value


def _validate_section(item: Any, duration: float) -> dict[str, Any]:
    if not isinstance(item, dict):
        raise BadFile("Each section must be an object.")
    keys = set(item)
    if not ({"id", "start", "kind"} <= keys <= {"id", "start", "kind", "name"}):
        raise BadFile("Each section must contain id, start, kind and an optional name.")
    section_id = _validate_id_str(item["id"], "Section id")
    start = item["start"]
    if type(start) not in (int, float) or not math.isfinite(start) or not (0.0 <= start < duration):
        raise BadFile("Section starts must be finite times within the song.")
    kind = item["kind"]
    if not isinstance(kind, str) or kind not in KINDS:
        raise BadFile("Section kind is not recognized.")
    result: dict[str, Any] = {"id": section_id, "start": float(start), "kind": kind}
    if "name" in item:
        name = item["name"]
        if not isinstance(name, str) or not name.strip():
            raise BadFile("Section name must be a non-empty string.")
        if len(name) > MAX_NAME_CHARS or len(name.encode("utf-8")) > MAX_NAME_BYTES:
            raise BadFile("Section name is too long.")
        result["name"] = name
    return result


def _validate_list(items: Any, duration: float) -> list[dict[str, Any]]:
    if not isinstance(items, list) or not (1 <= len(items) <= MAX_PARTS):
        raise BadFile(f"A section list must have between 1 and {MAX_PARTS} parts.")
    cleaned: list[dict[str, Any]] = []
    seen_ids: set[str] = set()
    for item in items:
        section = _validate_section(item, duration)
        if section["id"] in seen_ids:
            raise BadFile("Section ids must be unique.")
        seen_ids.add(section["id"])
        cleaned.append(section)
    if cleaned[0]["start"] != 0.0:
        raise BadFile("The first section must start at 0.")
    for prev, cur in zip(cleaned, cleaned[1:]):
        if cur["start"] - prev["start"] < MIN_GAP - 1e-9:
            raise BadFile("Section starts must rise by at least 0.25 seconds.")
    return cleaned


def _validate_changes(items: Any, duration: float, now_ms: int) -> list[dict[str, Any]]:
    if not isinstance(items, list) or len(items) > MAX_CHANGES:
        raise BadFile(f"At most {MAX_CHANGES} changes may be sent at once.")
    cleaned: list[dict[str, Any]] = []
    for item in items:
        if not isinstance(item, dict) or set(item) != {"id", "at", "base", "op", "before", "after"}:
            raise BadFile("Each change must contain id, at, base, op, before and after.")
        change_id = _validate_id_str(item["id"], "Change id")
        at = _clean_ms(item["at"], now_ms, "Change time")
        base = _validate_id_str(item["base"], "Change base")
        op = item["op"]
        if not isinstance(op, str) or op not in CHANGE_OPS:
            raise BadFile("Change operation is not recognized.")
        before_raw, after_raw = item["before"], item["after"]
        if not isinstance(before_raw, list) or not isinstance(after_raw, list):
            raise BadFile("Change before and after must be lists.")
        if len(before_raw) > MAX_PARTS or len(after_raw) > MAX_PARTS:
            raise BadFile(f"Change parts cannot exceed {MAX_PARTS} items.")
        cleaned.append(
            {
                "id": change_id,
                "at": at,
                "base": base,
                "op": op,
                "before": [_validate_section(section, duration) for section in before_raw],
                "after": [_validate_section(section, duration) for section in after_raw],
            }
        )
    return cleaned


def _format_mine(row: Any) -> dict[str, Any]:
    changed_at = float(row["changed_at"])
    return {
        "base": row["base"],
        "list": json.loads(row["list"]),
        "checked": row["checked"] is not None,
        "changedAt": int(changed_at) if changed_at.is_integer() else changed_at,
    }


def _empty_answer() -> dict[str, Any]:
    return {"state": "waiting", "run": None, "list": [], "drums": {"changes": [], "fills": []}, "mine": None}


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
                shown_json: str | None = None
                rules: int | None = None
                if model != "drums" and not model.startswith(HITS_PREFIX):
                    song_row = db.execute(
                        "SELECT duration, beats FROM section_songs WHERE song_id = ?", (song_id,)
                    ).fetchone()
                    shown_list = shown(raw, json.loads(song_row["beats"]), float(song_row["duration"]))
                    shown_json = json.dumps(shown_list, separators=(",", ":"), allow_nan=False)
                    rules = RULES
                db.execute(
                    "INSERT INTO section_runs "
                    "(id, song_id, model, version, raw, shown, rules, made, seconds, device, peak_mib) "
                    "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                    (run_id, song_id, model, version, raw_json, shown_json, rules, now, float(seconds), device, peak_mib),
                )
                db.execute(
                    "DELETE FROM section_tries WHERE song_id = ? AND model = ? AND version = ?",
                    (song_id, model, version),
                )

    def answer(self, person_id: int, song: dict[str, Any]) -> dict[str, Any]:
        """The app's sections block for one song. Reads only, except filling `shown` once for older runs."""
        if song["status"] != "ready":
            return _empty_answer()
        song_id = song["id"]
        with self._database.read() as db:
            sf_row = db.execute(
                "SELECT id, raw, shown, rules FROM section_runs "
                "WHERE song_id = ? AND model = 'songformer' ORDER BY made DESC, rowid DESC LIMIT 1",
                (song_id,),
            ).fetchone()
            drums_row = db.execute(
                "SELECT raw FROM section_runs "
                "WHERE song_id = ? AND model = 'drums' ORDER BY made DESC, rowid DESC LIMIT 1",
                (song_id,),
            ).fetchone()
            mine_row = db.execute(
                "SELECT base, list, checked, changed_at FROM section_lists WHERE person_id = ? AND song_id = ?",
                (person_id, song_id),
            ).fetchone()
            tries_rows = (
                db.execute(
                    "SELECT tries FROM section_tries WHERE song_id = ? AND model = 'songformer'", (song_id,)
                ).fetchall()
                if sf_row is None
                else []
            )
            song_row = (
                db.execute("SELECT duration, beats FROM section_songs WHERE song_id = ?", (song_id,)).fetchone()
                if sf_row is not None and (sf_row["shown"] is None or sf_row["rules"] != RULES)
                else None
            )

        if drums_row is not None:
            raw_drums = json.loads(drums_row["raw"])
            drums = {"changes": raw_drums["changes"], "fills": raw_drums["fills"]}
        else:
            drums = {"changes": [], "fills": []}

        mine = _format_mine(mine_row) if mine_row is not None else None

        if sf_row is not None:
            if sf_row["shown"] is not None and sf_row["rules"] == RULES:
                shown_list = json.loads(sf_row["shown"])
            else:
                beats = json.loads(song_row["beats"]) if song_row is not None else []
                duration = float(song_row["duration"]) if song_row is not None else float(song["duration"])
                shown_list = shown(json.loads(sf_row["raw"]), beats, duration)
                shown_json = json.dumps(shown_list, separators=(",", ":"), allow_nan=False)
                with self._database.use() as db:
                    db.execute(
                        "UPDATE section_runs SET shown = ?, rules = ? WHERE id = ?",
                        (shown_json, RULES, sf_row["id"]),
                    )
            if shown_list:
                return {"state": "ready", "run": sf_row["id"], "list": shown_list, "drums": drums, "mine": mine}
            return {"state": "none", "run": None, "list": [], "drums": drums, "mine": mine}

        exhausted = bool(tries_rows) and all(row["tries"] >= MOST_TRIES for row in tries_rows)
        return {
            "state": "none" if exhausted else "waiting",
            "run": None,
            "list": [],
            "drums": drums,
            "mine": mine,
        }

    def save(self, person_id: int, song: dict[str, Any], body: Any) -> dict[str, Any]:
        if song["status"] != "ready":
            raise BadFile("This song isn't ready yet.")
        duration = float(song["duration"])
        if not isinstance(body, dict) or set(body) != {"base", "list", "checked", "changedAt", "changes"}:
            raise BadFile("The sections update must contain base, list, checked, changedAt and changes.")

        now = self._now()
        now_ms = int(round(now * 1000))
        base = _validate_id_str(body["base"], "Base run")
        checked = body["checked"]
        if type(checked) is not bool:
            raise BadFile("Checked must be true or false.")
        changed_at = _clean_ms(body["changedAt"], now_ms, "Changed time")
        clean_list = _validate_list(body["list"], duration)
        changes = _validate_changes(body["changes"], duration, now_ms)

        song_id = song["id"]
        kept: list[str] = []
        kept_ids: set[str] = set()
        with self._database.use() as db:
            for change in changes:
                existing = db.execute(
                    "SELECT person_id, song_id FROM section_changes WHERE id = ?", (change["id"],)
                ).fetchone()
                if existing is None:
                    db.execute(
                        "INSERT INTO section_changes (id, person_id, song_id, base, op, before, after, at, saved) "
                        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                        (
                            change["id"],
                            person_id,
                            song_id,
                            change["base"],
                            change["op"],
                            json.dumps(change["before"], separators=(",", ":"), allow_nan=False),
                            json.dumps(change["after"], separators=(",", ":"), allow_nan=False),
                            change["at"],
                            now,
                        ),
                    )
                    kept.append(change["id"])
                    kept_ids.add(change["id"])
                elif existing["person_id"] == person_id and existing["song_id"] == song_id:
                    if change["id"] not in kept_ids:
                        kept.append(change["id"])
                        kept_ids.add(change["id"])

            stored = db.execute(
                "SELECT base, list, checked, changed_at FROM section_lists WHERE person_id = ? AND song_id = ?",
                (person_id, song_id),
            ).fetchone()
            if stored is None or changed_at > stored["changed_at"]:
                list_json = json.dumps(clean_list, separators=(",", ":"), allow_nan=False)
                checked_at = now if checked else None
                db.execute(
                    "INSERT INTO section_lists (person_id, song_id, base, list, checked, changed_at, saved) "
                    "VALUES (?, ?, ?, ?, ?, ?, ?) "
                    "ON CONFLICT (person_id, song_id) DO UPDATE SET "
                    "base = excluded.base, list = excluded.list, checked = excluded.checked, "
                    "changed_at = excluded.changed_at, saved = excluded.saved",
                    (person_id, song_id, base, list_json, checked_at, changed_at, now),
                )
                mine = {"base": base, "list": clean_list, "checked": checked, "changedAt": changed_at}
            else:
                mine = _format_mine(stored)

        return {"mine": mine, "kept": kept}

    def _pick(
        self,
        ready: list[dict[str, Any]],
        models: dict[str, str],
        done: set[tuple[str, str, str]],
        tries: dict[tuple[str, str, str], tuple[int, float]],
        now: float,
    ) -> tuple[dict[str, Any], str, str] | None:
        hit_models = tuple(sorted(name for name in models if name.startswith(HITS_PREFIX)))
        groups = (_MODEL_GROUPS[0], hit_models, _MODEL_GROUPS[1])
        for group in groups:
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
