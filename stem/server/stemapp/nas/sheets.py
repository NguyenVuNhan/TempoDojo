"""Drum sheet drafts and per-person corrections for TempoDojo."""

import json
import re
import time
from collections.abc import Callable
from typing import Any

from stemapp.beat_repair import repair_beats
from stemapp.nas.db import Database
from stemapp.nas.library import Library, youtube_of
from stemapp.nas.queue import BadFile
from stemapp.nas.sections import (
    _HIT_KIND,
    END_MARGIN,
    MAX_LABEL,
    MOST_TRIES,
    _clean_ms,
    _finite_time,
    _read_beats,
    _validate_id_str,
)

MAX_MARKS_BYTES = 15_000
MAX_MARKS_BATCH = 50
MAX_RIGHT_NOTES = 200
MAX_MARKS_PER_SONG = 20_000
MAX_ALSO = 3
MAX_SIGNS = 4
SHEET_WRITES = 2
_SIGN = re.compile(r"[a-z]{1,20}", re.ASCII)
_SWELL_WAYS = frozenset({"louder", "softer", "none"})

_MARK_NEEDED = {
    "is": frozenset({"id", "at", "base", "bar", "say", "t", "kind"}),
    "not": frozenset({"id", "at", "base", "bar", "say", "t", "kind"}),
    "right": frozenset({"id", "at", "base", "bar", "say", "notes"}),
    "draft": frozenset({"id", "at", "base", "bar", "say"}),
    "undo": frozenset({"id", "at", "base", "bar", "say", "of"}),
    "swell": frozenset({"id", "at", "base", "bar", "say", "t", "to", "way"}),
}
_MARK_ALLOWED = {
    "is": _MARK_NEEDED["is"] | frozenset({"also", "signs"}),
    "not": _MARK_NEEDED["not"],
    "right": _MARK_NEEDED["right"] | frozenset({"signs"}),
    "draft": _MARK_NEEDED["draft"],
    "undo": _MARK_NEEDED["undo"],
    "swell": _MARK_NEEDED["swell"],
}


def _validate_kind(value: Any, label: str) -> str:
    if not isinstance(value, str) or len(value) > MAX_LABEL or _HIT_KIND.fullmatch(value) is None:
        raise BadFile(f"{label} must be 1 to {MAX_LABEL} lowercase letters with an optional dot detail.")
    return value


def _validate_also(value: Any, kind: str) -> list[str]:
    if not isinstance(value, list) or not (1 <= len(value) <= MAX_ALSO):
        raise BadFile(f"Extra drums must be 1 to {MAX_ALSO} kinds.")
    family = kind.split(".", 1)[0]
    seen = {kind}
    result: list[str] = []
    for item in value:
        other = _validate_kind(item, "Extra drum kind")
        if other.split(".", 1)[0] != family:
            raise BadFile("Extra drums must belong to the same family.")
        if other in seen:
            raise BadFile("Extra drums must not repeat.")
        seen.add(other)
        result.append(other)
    return result


def _validate_signs(value: Any) -> list[str]:
    if not isinstance(value, list) or len(value) > MAX_SIGNS:
        raise BadFile(f"Signs must be a list of at most {MAX_SIGNS} words.")
    seen: set[str] = set()
    result: list[str] = []
    for item in value:
        if not isinstance(item, str) or _SIGN.fullmatch(item) is None:
            raise BadFile("Each sign must be 1 to 20 lowercase letters.")
        if item in seen:
            raise BadFile("Signs must not repeat.")
        seen.add(item)
        result.append(item)
    return result


def _validate_right_signs(value: Any, note_count: int) -> list[list[Any]]:
    if not isinstance(value, list):
        raise BadFile("Bar signs must be a list of [index, signs] pairs.")
    prev = -1
    result: list[list[Any]] = []
    for pair in value:
        if not isinstance(pair, list) or len(pair) != 2:
            raise BadFile("Each bar sign entry must be an [index, signs] pair.")
        index = pair[0]
        if type(index) is not int or not (0 <= index < note_count):
            raise BadFile("Bar sign index must point to a note in the bar.")
        if index <= prev:
            raise BadFile("Bar sign indices must rise.")
        prev = index
        result.append([index, _validate_signs(pair[1])])
    return result


def _validate_mark(item: Any, limit: float, now_ms: int) -> dict[str, Any]:
    if not isinstance(item, dict):
        raise BadFile("Each mark must be an object.")
    say = item.get("say")
    if not isinstance(say, str) or say not in _MARK_NEEDED:
        raise BadFile("Mark say must be is, not, right, draft, undo or swell.")
    keys = set(item)
    if not (_MARK_NEEDED[say] <= keys <= _MARK_ALLOWED[say]):
        raise BadFile("Mark fields do not match its kind.")
    mark_id = _validate_id_str(item["id"], "Mark id")
    at = _clean_ms(item["at"], now_ms, "Mark time")
    base = _validate_id_str(item["base"], "Mark base")
    bar = item["bar"]
    if not isinstance(bar, list) or len(bar) != 2:
        raise BadFile("Mark bar must be a [from, to] pair.")
    bar_from = _finite_time(bar[0], limit, "Bar")
    bar_to = _finite_time(bar[1], limit, "Bar")
    if bar_to <= bar_from:
        raise BadFile("Bar end must be greater than bar start.")

    data: dict[str, Any]
    if say == "is":
        kind = _validate_kind(item["kind"], "Drum kind")
        data = {"t": _finite_time(item["t"], limit, "Mark"), "kind": kind}
        if "also" in item:
            data["also"] = _validate_also(item["also"], kind)
        if "signs" in item:
            data["signs"] = _validate_signs(item["signs"])
    elif say == "not":
        data = {"t": _finite_time(item["t"], limit, "Mark"), "kind": _validate_kind(item["kind"], "Drum kind")}
    elif say == "right":
        notes_raw = item["notes"]
        if not isinstance(notes_raw, list) or len(notes_raw) > MAX_RIGHT_NOTES:
            raise BadFile(f"A confirmed bar may have at most {MAX_RIGHT_NOTES} notes.")
        notes: list[list[Any]] = []
        for note in notes_raw:
            if not isinstance(note, list) or len(note) != 2:
                raise BadFile("Each note must be a [t, kind] pair.")
            notes.append([_finite_time(note[0], limit, "Note"), _validate_kind(note[1], "Note kind")])
        data = {"notes": notes}
        if "signs" in item:
            data["signs"] = _validate_right_signs(item["signs"], len(notes))
    elif say == "swell":
        t = _finite_time(item["t"], limit, "Swell")
        to = _finite_time(item["to"], limit, "Swell")
        if to <= t:
            raise BadFile("Swell end must be greater than swell start.")
        way = item["way"]
        if not isinstance(way, str) or way not in _SWELL_WAYS:
            raise BadFile("Swell way must be louder, softer or none.")
        data = {"t": t, "to": to, "way": way}
    elif say == "draft":
        data = {}
    else:
        data = {"of": _validate_id_str(item["of"], "Undo target")}

    return {
        "id": mark_id,
        "at": at,
        "base": base,
        "bar_from": bar_from,
        "bar_to": bar_to,
        "say": say,
        "data": data,
    }


def _marks_at(max_saved: float | None) -> int:
    return 0 if max_saved is None else int(round(float(max_saved) * 1000))


def _format_mark(row: Any) -> dict[str, Any]:
    at_val = float(row["at"])
    mark: dict[str, Any] = {
        "id": row["id"],
        "at": int(at_val) if at_val.is_integer() else at_val,
        "base": row["base"],
        "bar": [float(row["bar_from"]), float(row["bar_to"])],
        "say": row["say"],
    }
    data = json.loads(row["data"])
    if data:
        mark.update(data)
    return mark


class Sheets:
    def __init__(
        self, database: Database, library: Library | None = None, now: Callable[[], float] = time.time
    ) -> None:
        self._database = database
        self._library = library
        self._now = now

    def news(self, person_id: int, song: dict[str, Any]) -> dict[str, Any]:
        """The app's small sheet summary inside the answer about a song."""
        if song["status"] != "ready":
            return {"state": "waiting", "run": None, "marksAt": 0, "writes": SHEET_WRITES}
        song_id = song["id"]
        with self._database.read() as db:
            run_row = db.execute(
                "SELECT id FROM section_runs "
                "WHERE song_id = ? AND model LIKE 'hits.%' ORDER BY made DESC, rowid DESC LIMIT 1",
                (song_id,),
            ).fetchone()
            tries_rows = (
                []
                if run_row is not None
                else db.execute(
                    "SELECT tries FROM section_tries WHERE song_id = ? AND model LIKE 'hits.%'",
                    (song_id,),
                ).fetchall()
            )
            saved_row = db.execute(
                "SELECT MAX(saved) AS last_saved FROM sheet_marks WHERE song_id = ? AND person_id = ?",
                (song_id, person_id),
            ).fetchone()
        marks_at = _marks_at(saved_row["last_saved"] if saved_row is not None else None)
        if run_row is not None:
            return {"state": "ready", "run": run_row["id"], "marksAt": marks_at, "writes": SHEET_WRITES}
        exhausted = bool(tries_rows) and all(row["tries"] >= MOST_TRIES for row in tries_rows)
        return {"state": "none" if exhausted else "waiting", "run": None, "marksAt": marks_at, "writes": SHEET_WRITES}

    def answer(self, person_id: int, song: dict[str, Any]) -> dict[str, Any]:
        """The full answer for GET /app/v1/songs/{id}/sheet. `heard` never leaves the NAS."""
        if song["status"] != "ready":
            return {
                "state": "waiting",
                "run": None,
                "hits": [],
                "doubt": None,
                "marks": [],
                "swells": [],
                "marksAt": 0,
                "writes": SHEET_WRITES,
            }
        song_id = song["id"]
        with self._database.read() as db:
            run_row = db.execute(
                "SELECT id, raw FROM section_runs "
                "WHERE song_id = ? AND model LIKE 'hits.%' ORDER BY made DESC, rowid DESC LIMIT 1",
                (song_id,),
            ).fetchone()
            tries_rows = (
                []
                if run_row is not None
                else db.execute(
                    "SELECT tries FROM section_tries WHERE song_id = ? AND model LIKE 'hits.%'",
                    (song_id,),
                ).fetchall()
            )
            mark_rows = db.execute(
                "SELECT id, base, say, bar_from, bar_to, data, at, saved FROM sheet_marks "
                "WHERE song_id = ? AND person_id = ? ORDER BY at ASC, id ASC",
                (song_id, person_id),
            ).fetchall()
        marks: list[dict[str, Any]] = []
        swells: list[dict[str, Any]] = []
        for row in mark_rows:
            formatted = _format_mark(row)
            if row["say"] == "swell":
                swells.append(formatted)
            else:
                marks.append(formatted)
        marks_at = _marks_at(max((float(row["saved"]) for row in mark_rows), default=None))
        if run_row is not None:
            raw = json.loads(run_row["raw"])
            return {
                "state": "ready",
                "run": run_row["id"],
                "hits": raw["hits"],
                "doubt": raw["doubt"],
                "marks": marks,
                "swells": swells,
                "marksAt": marks_at,
                "writes": SHEET_WRITES,
            }
        exhausted = bool(tries_rows) and all(row["tries"] >= MOST_TRIES for row in tries_rows)
        return {
            "state": "none" if exhausted else "waiting",
            "run": None,
            "hits": [],
            "doubt": None,
            "marks": marks,
            "swells": swells,
            "marksAt": marks_at,
            "writes": SHEET_WRITES,
        }

    def save(self, person_id: int, song: dict[str, Any], body: Any) -> dict[str, Any]:
        if song["status"] != "ready":
            raise BadFile("This song isn't ready yet.")
        if not isinstance(body, dict) or set(body) != {"marks"}:
            raise BadFile("The sheet update must contain only marks.")
        marks_raw = body["marks"]
        if not isinstance(marks_raw, list) or len(marks_raw) > MAX_MARKS_BATCH:
            raise BadFile(f"At most {MAX_MARKS_BATCH} marks may be sent at once.")

        now = self._now()
        now_ms = int(round(now * 1000))
        limit = max(0.0, float(song["duration"])) + END_MARGIN
        try:
            cleaned = [_validate_mark(item, limit, now_ms) for item in marks_raw]
        except OverflowError:
            raise BadFile("Mark numbers must fit within the supported range.") from None

        song_id = song["id"]
        with self._database.read() as db:
            has_song = db.execute("SELECT 1 FROM section_songs WHERE song_id = ?", (song_id,)).fetchone() is not None
        beats_json: str | None = None
        if not has_song and cleaned:
            beats = repair_beats(_read_beats(self._library.folder(song_id))) if self._library is not None else []
            beats_json = json.dumps(beats, separators=(",", ":"), allow_nan=False)

        kept: list[str] = []
        kept_ids: set[str] = set()
        inserted = 0
        with self._database.use() as db:
            count = db.execute(
                "SELECT COUNT(*) FROM sheet_marks WHERE song_id = ? AND person_id = ?",
                (song_id, person_id),
            ).fetchone()[0]
            for mark in cleaned:
                existing = db.execute(
                    "SELECT person_id, song_id FROM sheet_marks WHERE id = ?",
                    (mark["id"],),
                ).fetchone()
                if existing is None:
                    if count + inserted >= MAX_MARKS_PER_SONG:
                        raise BadFile(f"At most {MAX_MARKS_PER_SONG} marks are allowed for one song.")
                    if inserted == 0 and beats_json is not None:
                        db.execute(
                            "INSERT OR IGNORE INTO section_songs (song_id, video, title, artist, duration, beats) "
                            "VALUES (?, ?, ?, ?, ?, ?)",
                            (
                                song_id,
                                youtube_of(song),
                                song["title"],
                                song["artist"],
                                float(song["duration"]),
                                beats_json,
                            ),
                        )
                    db.execute(
                        "INSERT INTO sheet_marks "
                        "(id, person_id, song_id, base, say, bar_from, bar_to, data, at, saved) "
                        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                        (
                            mark["id"],
                            person_id,
                            song_id,
                            mark["base"],
                            mark["say"],
                            mark["bar_from"],
                            mark["bar_to"],
                            json.dumps(mark["data"], separators=(",", ":"), allow_nan=False),
                            mark["at"],
                            now,
                        ),
                    )
                    inserted += 1
                    kept.append(mark["id"])
                    kept_ids.add(mark["id"])
                elif existing["person_id"] == person_id and existing["song_id"] == song_id:
                    if mark["id"] not in kept_ids:
                        kept.append(mark["id"])
                        kept_ids.add(mark["id"])
            saved_row = db.execute(
                "SELECT MAX(saved) AS last_saved FROM sheet_marks WHERE song_id = ? AND person_id = ?",
                (song_id, person_id),
            ).fetchone()
        return {"kept": kept, "marksAt": _marks_at(saved_row["last_saved"] if saved_row is not None else None)}
