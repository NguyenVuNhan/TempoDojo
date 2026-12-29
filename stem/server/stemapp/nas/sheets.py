"""Drum sheet drafts for TempoDojo."""

import json
from typing import Any

from stemapp.nas.db import Database
from stemapp.nas.sections import MOST_TRIES


class Sheets:
    def __init__(self, database: Database) -> None:
        self._database = database

    def news(self, person_id: int, song: dict[str, Any]) -> dict[str, Any]:
        """The app's small sheet summary inside the answer about a song."""
        _ = person_id
        if song["status"] != "ready":
            return {"state": "waiting", "run": None, "marksAt": 0}
        song_id = song["id"]
        with self._database.read() as db:
            run_row = db.execute(
                "SELECT id FROM section_runs "
                "WHERE song_id = ? AND model LIKE 'hits.%' ORDER BY made DESC, rowid DESC LIMIT 1",
                (song_id,),
            ).fetchone()
            if run_row is not None:
                return {"state": "ready", "run": run_row["id"], "marksAt": 0}
            tries_rows = db.execute(
                "SELECT tries FROM section_tries WHERE song_id = ? AND model LIKE 'hits.%'",
                (song_id,),
            ).fetchall()
        exhausted = bool(tries_rows) and all(row["tries"] >= MOST_TRIES for row in tries_rows)
        return {"state": "none" if exhausted else "waiting", "run": None, "marksAt": 0}

    def answer(self, person_id: int, song: dict[str, Any]) -> dict[str, Any]:
        """The full answer for GET /app/v1/songs/{id}/sheet. `heard` never leaves the NAS."""
        _ = person_id
        if song["status"] != "ready":
            return {"state": "waiting", "run": None, "hits": [], "doubt": None, "marks": [], "marksAt": 0}
        song_id = song["id"]
        with self._database.read() as db:
            run_row = db.execute(
                "SELECT id, raw FROM section_runs "
                "WHERE song_id = ? AND model LIKE 'hits.%' ORDER BY made DESC, rowid DESC LIMIT 1",
                (song_id,),
            ).fetchone()
            if run_row is not None:
                raw = json.loads(run_row["raw"])
                return {
                    "state": "ready",
                    "run": run_row["id"],
                    "hits": raw["hits"],
                    "doubt": raw["doubt"],
                    "marks": [],
                    "marksAt": 0,
                }
            tries_rows = db.execute(
                "SELECT tries FROM section_tries WHERE song_id = ? AND model LIKE 'hits.%'",
                (song_id,),
            ).fetchall()
        exhausted = bool(tries_rows) and all(row["tries"] >= MOST_TRIES for row in tries_rows)
        return {
            "state": "none" if exhausted else "waiting",
            "run": None,
            "hits": [],
            "doubt": None,
            "marks": [],
            "marksAt": 0,
        }
