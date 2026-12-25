"""Private song lists, known YouTube videos, plays and usage numbers."""

import contextlib
import secrets
import time
from collections.abc import Callable
from typing import Any

from stemapp.nas.db import Database
from stemapp.nas.library import Library, youtube_of
from stemapp.nas.queue import Queue

MOST_WAITING = 5
PLAY_AGAIN_AFTER = 1800
UNNAMED = "YouTube video"
_ENTRY_COLS = "id, person_id, video, title, artist, song_id, shift, added"


class TooMany(Exception):
    """The message can be shown to the person."""


class Entries:
    def __init__(self, database: Database, library: Library, queue: Queue, now: Callable[[], float] = time.time) -> None:
        self._database = database
        self._library = library
        self._queue = queue
        self._now = now

    def add(self, person_id: int, video: str, name: tuple[str, str] | None) -> dict:
        with self._queue.adding:
            try:
                return self._add(person_id, video, name)
            except KeyError:  # the owner deleted the song just now, so this time it gets a new one
                return self._add(person_id, video, name)

    def _add(self, person_id: int, video: str, name: tuple[str, str] | None) -> dict:
        title, artist = name if name is not None else (UNNAMED, "")
        with self._database.read() as db:
            own = db.execute(
                f"SELECT {_ENTRY_COLS} FROM entries WHERE person_id = ? AND video = ?",
                (person_id, video),
            ).fetchone()
        if own is not None:
            song = self._song_or_none(own["song_id"])
            if song is not None:
                if song["status"] == "failed":
                    self._queue.retry(song["id"])
                if own["title"] != UNNAMED or name is None:
                    return dict(own)
                with self._database.use() as db:
                    db.execute("UPDATE entries SET title = ?, artist = ? WHERE id = ?", (title, artist, own["id"]))
                return {**dict(own), "title": title, "artist": artist}

        song: dict[str, Any] | None = None
        shift = 0.0
        stale_known = False
        from_library = False
        with self._database.read() as db:
            known = db.execute("SELECT song_id, shift FROM known WHERE video = ?", (video,)).fetchone()
        if known is not None:
            song = self._song_or_none(known["song_id"])
            if song is not None:
                shift = known["shift"]
            else:
                stale_known = True

        if song is None:
            found = self._library.find_video(video)
            if found is not None:
                song = found
                from_library = True

        ready = song is not None and song["status"] == "ready" and not (from_library and song.get("sameAs"))
        if not ready and self._waiting_count(person_id) >= MOST_WAITING:
            raise TooMany(f"{MOST_WAITING} songs are already waiting. Add more when one is done.")

        if song is not None:
            if song["status"] == "failed" or (from_library and song.get("sameAs")):
                song = self._queue.retry(song["id"])
        else:
            song = self._library.add_video(video, title, artist, sound_only=True)

        entry = {
            "id": secrets.token_hex(8),
            "person_id": person_id,
            "video": video,
            "title": title,
            "artist": artist,
            "song_id": song["id"],
            "shift": shift,
            "added": self._now(),
        }
        with self._database.use() as db:
            if stale_known:
                db.execute("DELETE FROM known WHERE video = ?", (video,))
            if own is not None:
                db.execute("DELETE FROM entries WHERE id = ?", (own["id"],))
            db.execute(
                f"INSERT INTO entries ({_ENTRY_COLS})"
                " VALUES (:id, :person_id, :video, :title, :artist, :song_id, :shift, :added)",
                entry,
            )
        return entry

    def get(self, person_id: int, entry_id: str) -> tuple[dict, dict]:
        with self._database.read() as db:
            row = db.execute(
                f"SELECT {_ENTRY_COLS} FROM entries WHERE id = ? AND person_id = ?",
                (entry_id, person_id),
            ).fetchone()
        if row is None:
            raise KeyError(entry_id)
        try:
            song = self._library.get(row["song_id"])
        except KeyError:
            raise KeyError(entry_id) from None
        return dict(row), song

    def remove(self, person_id: int, entry_id: str) -> None:
        with self._queue.adding:
            with self._database.use() as db:
                row = db.execute(
                    "DELETE FROM entries WHERE id = ? AND person_id = ? RETURNING song_id", (entry_id, person_id)
                ).fetchone()
                if row is None:
                    raise KeyError(entry_id)
                wanted = db.execute("SELECT 1 FROM entries WHERE song_id = ?", (row["song_id"],)).fetchone()
            if wanted is None:
                with contextlib.suppress(KeyError):  # deleted already
                    self._queue.unwanted(row["song_id"])

    def played(self, person_id: int, entry_id: str) -> None:
        entry, _ = self.get(person_id, entry_id)
        now = self._now()
        song_id = entry["song_id"]
        with self._database.use() as db:
            row = db.execute(
                "SELECT MAX(at) AS latest FROM plays WHERE person_id = ? AND song_id = ?",
                (person_id, song_id),
            ).fetchone()
            if row["latest"] is None or now - row["latest"] >= PLAY_AGAIN_AFTER:
                db.execute("INSERT INTO plays (person_id, song_id, at) VALUES (?, ?, ?)", (person_id, song_id, now))

    def moved(self, old: str, new: str, shift: float) -> None:
        """Called when song `old` turned out to be the same recording as `new`."""
        old_song = self._song_or_none(old)
        old_video = youtube_of(old_song) if old_song is not None else None
        with self._database.use() as db:
            known_old = {
                row["video"] for row in db.execute("SELECT video FROM known WHERE song_id = ?", (old,)).fetchall()
            }
            videos = {
                row["video"] for row in db.execute("SELECT video FROM entries WHERE song_id = ?", (old,)).fetchall()
            }
            if old_video is not None:
                videos.add(old_video)
            db.execute("UPDATE entries SET song_id = ?, shift = ? WHERE song_id = ?", (new, shift, old))
            db.execute("UPDATE known SET song_id = ?, shift = shift + ? WHERE song_id = ?", (new, shift, old))
            db.execute("UPDATE plays SET song_id = ? WHERE song_id = ?", (new, old))
            for video in videos - known_old:
                db.execute(
                    "INSERT OR REPLACE INTO known (video, song_id, shift) VALUES (?, ?, ?)",
                    (video, new, shift),
                )

    def named(self, song_id: str, title: str, artist: str) -> None:
        """Fills in entries of this song that are still called UNNAMED."""
        with self._database.use() as db:
            db.execute(
                "UPDATE entries SET title = ?, artist = ? WHERE song_id = ? AND title = ?",
                (title, artist, song_id, UNNAMED),
            )

    def forget_song(self, song_id: str) -> None:
        """Removes entries and known rows for a song, keeping plays for usage history."""
        with self._database.use() as db:
            db.execute("DELETE FROM entries WHERE song_id = ?", (song_id,))
            db.execute("DELETE FROM known WHERE song_id = ?", (song_id,))

    def listeners(self) -> dict[str, list[str]]:
        with self._database.read() as db:
            rows = db.execute(
                "SELECT DISTINCT e.song_id, p.name FROM entries e JOIN people p ON p.id = e.person_id"
            ).fetchall()
        result: dict[str, list[str]] = {}
        for row in rows:
            result.setdefault(row["song_id"], []).append(row["name"])
        for names in result.values():
            names.sort(key=str.casefold)
        return result

    def usage(self) -> dict[int, dict]:
        now = self._now()
        week = now - 7 * 86400
        month = now - 30 * 86400
        with self._database.read() as db:
            rows = db.execute(
                """
                SELECT
                    p.id,
                    COALESCE(e.songs, 0) AS songs,
                    COALESCE(pl.plays7, 0) AS plays7,
                    COALESCE(pl.plays30, 0) AS plays30,
                    CASE
                        WHEN pa.last_used IS NULL THEN pl.last_played
                        WHEN pl.last_played IS NULL THEN pa.last_used
                        WHEN pa.last_used >= pl.last_played THEN pa.last_used
                        ELSE pl.last_played
                    END AS last_used
                FROM people p
                LEFT JOIN (
                    SELECT person_id, COUNT(*) AS songs FROM entries GROUP BY person_id
                ) e ON e.person_id = p.id
                LEFT JOIN (
                    SELECT
                        person_id,
                        SUM(CASE WHEN at >= ? THEN 1 ELSE 0 END) AS plays7,
                        SUM(CASE WHEN at >= ? THEN 1 ELSE 0 END) AS plays30,
                        MAX(at) AS last_played
                    FROM plays
                    GROUP BY person_id
                ) pl ON pl.person_id = p.id
                LEFT JOIN (
                    SELECT person_id, MAX(last_used) AS last_used FROM passes GROUP BY person_id
                ) pa ON pa.person_id = p.id
                """,
                (week, month),
            ).fetchall()
        return {
            row["id"]: {
                "songs": row["songs"],
                "plays7": row["plays7"],
                "plays30": row["plays30"],
                "last_used": row["last_used"],
            }
            for row in rows
        }

    def of(self, person_id: int) -> list[dict]:
        with self._database.read() as db:
            rows = db.execute(
                f"""
                SELECT
                    e.id, e.person_id, e.video, e.title, e.artist, e.song_id, e.shift, e.added,
                    COUNT(pl.at) AS plays,
                    MAX(pl.at) AS last_played
                FROM entries e
                LEFT JOIN plays pl ON pl.person_id = e.person_id AND pl.song_id = e.song_id
                WHERE e.person_id = ?
                GROUP BY e.id
                ORDER BY e.added DESC, e.rowid DESC
                """,
                (person_id,),
            ).fetchall()
        items: list[dict] = []
        for row in rows:
            song = self._song_or_none(row["song_id"])
            item = dict(row)
            item["status"] = song["status"] if song is not None else "gone"
            items.append(item)
        return items

    def _song_or_none(self, song_id: str) -> dict[str, Any] | None:
        try:
            return self._library.get(song_id)
        except KeyError:
            return None

    def _waiting_count(self, person_id: int) -> int:
        with self._database.read() as db:
            rows = db.execute("SELECT song_id FROM entries WHERE person_id = ?", (person_id,)).fetchall()
        count = 0
        for row in rows:
            song = self._song_or_none(row["song_id"])
            if song is not None and song["status"] not in ("ready", "failed"):
                count += 1
        return count
