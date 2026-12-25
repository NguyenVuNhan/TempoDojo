"""How each person has each song set up."""

import json
import time
from collections.abc import Callable
from typing import Any

from stemapp.nas.db import Database
from stemapp.shared import PARTS


def default_state() -> dict[str, Any]:
    return {
        "speed": 100,
        "click": True,
        "clickVolume": 0.7,
        "loop": None,
        "parts": {part: {"volume": 1, "mute": False} for part in PARTS},
        "beats": None,
    }


class Settings:
    def __init__(self, database: Database, clock: Callable[[], float] = time.time) -> None:
        self._database = database
        self._clock = clock

    def get(self, person_id: int, song_id: str) -> dict[str, Any]:
        with self._database.read() as db:
            row = db.execute(
                "SELECT data FROM settings WHERE person_id = ? AND song_id = ?", (person_id, song_id)
            ).fetchone()
        return {**default_state(), **(json.loads(row["data"]) if row else {})}

    def change(self, person_id: int, song_id: str, changes: dict[str, Any]) -> None:
        with self._database.use() as db:
            data = json.dumps({**self.get(person_id, song_id), **changes}, separators=(",", ":"))
            db.execute("INSERT OR REPLACE INTO settings VALUES (?, ?, ?)", (person_id, song_id, data))

    def opened_now(self, person_id: int, song_id: str) -> None:
        with self._database.use() as db:
            db.execute(
                "INSERT INTO opened (person_id, song_id, at) VALUES (?, ?, ?)"
                " ON CONFLICT(person_id, song_id) DO UPDATE SET at = excluded.at",
                (person_id, song_id, self._clock()),
            )

    def opened(self, person_id: int) -> dict[str, float]:
        with self._database.read() as db:
            rows = db.execute("SELECT song_id, at FROM opened WHERE person_id = ?", (person_id,)).fetchall()
        return {row["song_id"]: row["at"] for row in rows}

    def forget_song(self, song_id: str) -> None:
        with self._database.use() as db:
            db.execute("DELETE FROM settings WHERE song_id = ?", (song_id,))
            db.execute("DELETE FROM opened WHERE song_id = ?", (song_id,))
