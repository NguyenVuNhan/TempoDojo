"""Hands songs to the PC worker one at a time, and puts its results in place."""

import errno
import hashlib
import json
import logging
import os
import re
import secrets
import shutil
import tempfile
import threading
import time
from collections.abc import Callable
from pathlib import Path
from typing import Any

from stemapp.nas.db import LEGACY_PROTOCOL, Database
from stemapp.nas.deployment import SharedLock
from stemapp.nas.library import Library, has_room, youtube_of
from stemapp.nas.youtube import song_name
from stemapp.shared import OLDEST_PROTOCOL, PARTS, PROTOCOL, SAMPLE_RATE, expected_files

logger = logging.getLogger(__name__)

SILENCE_LIMIT = 300
# Writing to the database can take a NAS a second, so signs of life are only noted this often.
NOTED_EVERY = 5
MOST_LOSSES = 3
AWAY_AFTER = 60
# Two files of one recording may differ this much in length, in seconds.
MOST_LONGER = 20
# A worker of the wrong version only asks once a minute.
OUTDATED_FOR = 150
ERR_LOST = "The PC stopped three times while working on this song."
MESSAGES = {
    "unreadable": "This file couldn't be read as audio.",
    "split": "Splitting failed. Try again, or check the PC's log.",
    "beats": "Beat detection failed. Try again, or check the PC's log.",
    "nas_disk": "The NAS doesn't have enough disk space.",
    "long": "This recording is too long. The limit is 3 hours.",
    "disk": "The PC doesn't have enough disk space.",
    "slow": "This song took too long to process. Try again, or check the PC's log.",
    "video": "The picture of this video couldn't be prepared. Try again, or check the PC's log.",
    "yt_private": "This video is private.",
    "yt_paid": "This video is only for paying members.",
    "yt_age": "YouTube only shows this video to signed-in adults, so it can't be downloaded.",
    "yt_region": "This video isn't available in your country.",
    "yt_live": "This is a live stream. Add it once the recording is on YouTube.",
    "yt_gone": "This video isn't on YouTube any more.",
    "yt_busy": "YouTube is refusing downloads right now. Try again later.",
    "yt_network": "The PC couldn't reach YouTube. Try again later.",
    "yt_broken": "The download didn't work. YouTube may have changed something. Try again tomorrow, or add a file.",
}
_BUSY = ("downloading", "splitting")
_INCOMING = ".incoming"
_COMPLETE = "complete.json"
_NAMES = ("parts", "small", "beats.json", "peaks.json", "video.mp4")
_part = "|".join(PARTS)
_PATH = re.compile(
    rf"(?:beats|peaks)\.json|video\.mp4|parts/(?:{_part})/\d{{4}}\.flac|small/(?:{_part})/\d{{4}}\.m4a", re.ASCII
)


class Gone(Exception):
    """This job is over. `reason` is "deleted" or "lost"."""

    def __init__(self, reason: str) -> None:
        super().__init__(reason)
        self.reason = reason


class WrongVersion(Exception):
    pass


class LeaseBusy(Exception):
    """A pending result must stay on the PC until the current lease ends."""


class BadFile(Exception):
    pass


class Missing(Exception):
    def __init__(self, paths: list[str]) -> None:
        super().__init__(f"{len(paths)} files missing")
        self.paths = paths


def _digest(path: Path) -> str | None:
    try:
        with path.open("rb") as file:
            return hashlib.file_digest(file, "sha256").hexdigest()
    except FileNotFoundError:
        return None


def _publish(target: Path, data: bytes) -> None:
    with tempfile.NamedTemporaryFile(dir=target.parent, delete_on_close=False) as file:
        file.write(data)
        file.close()
        os.replace(file.name, target)


class Queue:
    def __init__(self, database: Database, library: Library, now: Callable[[], float] = time.time) -> None:
        self._database = database
        self._library = library
        self._now = now
        # Long result verification must not block metadata reads during playback.
        self._lock = SharedLock(library.root / ".queue.lock") if library.deployed else threading.RLock()
        # Two people may add the same thing at the same moment.
        self.adding = threading.Lock()
        # Told when a song (first) turns out to be another one (second), and what YouTube calls a song. See entries.py.
        self.on_same: Callable[[str, str, float], None] = lambda *_: None
        self.on_named: Callable[[str, str, str], None] = lambda *_: None
        self.coordinator = False
        self._heard: float | None = None
        self._outdated = False
        if not library.deployed:
            self.recover()

    def recover(self):
        with self._lock:
            self._library.cleanup()
            # Time the NAS itself was off doesn't count against the worker.
            with self._database.use() as db:
                db.execute("UPDATE jobs SET last_seen = ? WHERE active = 1", (self._now(),))
            self._recover()

    # Asked by the app

    def worker_state(self) -> str:
        with self._lock:
            silence = self._now() - self._heard if self._heard is not None else float("inf")
            if self._outdated and silence <= OUTDATED_FOR:
                return "outdated"
            return "ok" if silence <= AWAY_AFTER else "away"

    def heard(self) -> None:
        """Notes that the worker is alive while it is doing something other than splitting."""
        with self._lock:
            self._heard = self._now()

    def busy(self) -> bool:
        """Whether any song is waiting to be split or being split right now."""
        with self._lock:
            return any(song["status"] in ("waiting", *_BUSY) for song in self._library.list())

    def check_silence(self, *, background: bool = False) -> None:
        """Gives up on a job whose worker has gone quiet."""
        if self._library.deployed and not (background and self.coordinator):
            return
        with self._lock:
            for job, song_id, last_seen in self._active():
                if self._now() - last_seen >= SILENCE_LIMIT:
                    self._lose(job, song_id)

    def retry(self, song_id: str) -> dict[str, Any]:
        with self._lock:
            self._forget(song_id)
            fields: dict[str, Any] = {"status": "waiting", "progress": 0, "error": None}
            if self._library.get(song_id).get("sameAs"):
                fields |= {"sameAs": None, "anyway": True}
            return self._library.update(song_id, **fields)

    def already_there(self, song: dict[str, Any]) -> dict[str, Any]:
        """What someone gets who adds `song` again."""
        if song.get("sameAs"):
            try:
                return self._library.get(song["sameAs"])
            except KeyError:
                pass
        return self.retry(song["id"]) if song["status"] == "failed" else song

    def with_picture(self, song: dict[str, Any]) -> dict[str, Any]:
        """The owner wants the picture too of a song that so far only the app needed, if it isn't too late for that."""
        with self._lock:
            if song.get("soundOnly") and self._library.get(song["id"])["status"] in ("waiting", "failed"):
                return self._library.update(song["id"], soundOnly=False, hasVideo=True)
            return song

    def delete(self, song_id: str) -> None:
        """Holds the lock throughout, so a piece arriving now can't bring the folder back."""
        with self._lock:
            self._library.delete(song_id)
            with self._database.use() as db:
                db.execute("UPDATE jobs SET active = 0 WHERE song_id = ?", (song_id,))
                db.execute("DELETE FROM prints WHERE song_id = ?", (song_id,))
            self._forget(song_id)

    def unwanted(self, song_id: str) -> None:
        """Nobody has this song on a list any more. If only the app needed it, there is no point in splitting it."""
        with self._lock:
            song = self._library.get(song_id)
            if song.get("soundOnly") and song["status"] == "waiting":
                self.delete(song_id)

    # Asked by the worker

    def claim(self, protocol: int, have: str | None) -> dict[str, Any] | None:
        """`have` is a song the worker has already finished but not delivered."""
        with self._lock:
            self._heard = self._now()
            self._outdated = not OLDEST_PROTOCOL <= protocol <= PROTOCOL
            if self._outdated:
                raise WrongVersion
            for job, song_id, _ in self._active():
                if self._library.deployed:
                    # An overlapping claim must not revoke the current lease.
                    if have is not None:
                        # A 204 tells older workers to discard their pending result.
                        raise LeaseBusy
                    return None
                # There is one worker, so asking again means it restarted.
                self._lose(job, song_id, wanted=song_id != have)
            song = self._next(have)
            if song is None:
                return None
            song_id = song["id"]
            if song_id == have:
                self._reset_losses(song_id)
            else:
                self._clear_incoming(song_id)
            job = secrets.token_hex(16)
            with self._database.use() as db:
                db.execute("DELETE FROM jobs WHERE active = 0 AND last_seen < ?", (self._now() - 7 * 86_400,))
                db.execute("INSERT INTO jobs VALUES (?, ?, 1, ?, 0)", (job, song_id, self._now()))
                db.execute("INSERT INTO job_protocol(job,protocol) VALUES (?, ?)", (job, protocol))
            video = youtube_of(song)
            status = "downloading" if video and song_id != have else "splitting"
            # False in a song added before there were pictures.
            has_video = not song.get("soundOnly") and (song["hasVideo"] or status == "downloading")
            self._library.update(song_id, status=status, progress=0, error=None, hasVideo=has_video)
            where = {"youtube": video} if video else {"source": self._source_file(song_id).name}
            return {"job": job, "song": song_id, "anyway": bool(song.get("anyway")), "video": has_video, **where}

    def source(self, job: str) -> Path:
        return self._source_file(self._touch(job))

    def _source_file(self, song_id: str) -> Path:
        path = self._library.source(song_id)
        if path is None:
            raise Gone("deleted")
        return path

    def alike(self, job: str, seconds: float) -> list[dict[str, str | None]]:
        """Finished songs of about this length, with their prints. Older ones have none yet."""
        mine = self._touch(job)
        with self._database.use() as db:
            prints = {row["song_id"]: row["print"] for row in db.execute("SELECT song_id, print FROM prints")}
        return [
            {"song": song["id"], "print": prints.get(song["id"])}
            for song in self._library.list()
            if song["id"] != mine
            and song["status"] == "ready"
            and abs(song["duration"] - seconds) <= MOST_LONGER
            and (song["id"] in prints or self._library.source(song["id"]))
        ]

    def source_of(self, job: str, song_id: str) -> Path:
        self._touch(job)
        return self._source_file(song_id)

    def save_print(self, job: str, song_id: str, text: str) -> None:
        with self._lock:
            self._touch(job)
            self._library.get(song_id)
            with self._database.use() as db:
                db.execute("INSERT OR REPLACE INTO prints VALUES (?, ?)", (song_id, text))

    def same(self, job: str, other: str, shift: float | None = None) -> None:
        """The worker found this to be a recording that is already here, where everything comes `shift` seconds earlier."""
        with self._lock:
            song_id = self._touch(job)
            self._clear_incoming(song_id)
            try:
                title = self._library.get(other)["title"]
                app_only = self._library.get(song_id).get("soundOnly")
                if shift is None and app_only:
                    # Without the shift the picture wouldn't fit, so it gets a split of its own.
                    self._library.update(song_id, status="waiting", progress=0, anyway=True)
                    self._end(job)
                    return
                if shift is not None:
                    self.on_same(song_id, other, shift)
                if app_only:  # nobody looks at this one any more
                    self._end(job)
                    self.delete(song_id)
                    return
                self._library.update(
                    song_id, status="failed", sameAs=other, error=f"This is the same recording as “{title}”."
                )
            except KeyError:  # deleted just now, so this one is wanted after all
                self._library.update(song_id, status="waiting", progress=0)
            self._end(job)

    def downloaded(self, job: str, about: dict[str, str]) -> None:
        """The worker has the YouTube video, and knows its name better than we did."""
        with self._lock:
            song_id = self._touch(job)
            fields: dict[str, Any] = {"status": "splitting", "progress": 0}
            title, artist = song_name(**about)
            if not self._library.get(song_id).get("renamed"):
                fields |= {"title": title, "artist": artist}
            self._library.update(song_id, **fields)
            self.on_named(song_id, title, artist)

    def progress(self, job: str, value: int, status: str = "splitting") -> None:
        """`status` is what the worker was doing, as a report may arrive after the next step began."""
        with self._lock:
            song_id = self._touch(job)
            value = max(0, min(99, value))
            song = self._library.get(song_id)
            if song["status"] == status and value > song["progress"]:
                self._library.update(song_id, progress=value)

    def received(self, job: str) -> dict[str, str]:
        """What an earlier try has sent, judged by the files themselves. Noting each one in the database is slow on a NAS."""
        incoming = self._library.folder(self._touch(job)) / _INCOMING
        paths = [path.relative_to(incoming).as_posix() for path in incoming.rglob("*")]
        digests = {path: _digest(incoming / path) for path in paths if _PATH.fullmatch(path)}
        return {path: digest for path, digest in digests.items() if digest}

    def put(self, job: str, path: str, content: bytes, sha256: str) -> None:
        if not _PATH.fullmatch(path):
            raise BadFile("Unexpected file.")
        if hashlib.sha256(content).hexdigest() != sha256.lower():
            raise BadFile("The file was damaged on the way.")
        with self._lock:
            song_id = self._touch(job)
            if not has_room(self._library.root, len(content)):
                raise OSError(errno.ENOSPC, "Not enough disk space")
            incoming = self._library.folder(song_id) / _INCOMING
            # From here on the pieces may no longer be the complete set.
            (incoming / _COMPLETE).unlink(missing_ok=True)
            target = incoming / path
            target.parent.mkdir(parents=True, exist_ok=True)
            _publish(target, content)

    def finish(self, job: str, frames: int, files: dict[str, str]) -> None:
        with self._lock:
            with self._database.read() as db:
                if db.execute("SELECT 1 FROM job_protocol WHERE job=? AND completed=1", (job,)).fetchone():
                    return
            song_id = self._touch(job)
            expected = expected_files(frames, self._library.get(song_id)["hasVideo"])
            if set(files) != expected:
                raise BadFile("The list of files is wrong.")
            incoming = self._library.folder(song_id) / _INCOMING
            if (incoming / _COMPLETE).exists():  # an earlier try was cut short, perhaps by a full disk
                self._put_in_place(song_id)
                self._end(job, completed=True)
                return
            missing = sorted(path for path in expected if _digest(incoming / path) != files[path].lower())
            if missing:
                raise Missing(missing)
            self._check_json(incoming)
            for path in incoming.rglob("*"):
                if path.is_file() and path.relative_to(incoming).as_posix() not in expected:
                    path.unlink()
            _publish(incoming / _COMPLETE, json.dumps({"frames": frames}).encode())
            if hasattr(os, "sync"):
                os.sync()  # the worker deletes its copy after this, so a power cut mustn't lose ours
            self._put_in_place(song_id)
            self._end(job, completed=True)

    def fail(self, job: str, reason: str) -> None:
        with self._lock:
            song_id = self._touch(job)
            self._clear_incoming(song_id)
            self._library.update(song_id, status="failed", error=MESSAGES[reason])
            self._end(job)
            logger.warning("Song %s failed: %s", song_id, reason)

    # Internal

    def _active(self) -> list[tuple[str, str, float]]:
        with self._database.use() as db:
            rows = db.execute("SELECT id, song_id, last_seen FROM jobs WHERE active = 1").fetchall()
        return [(row["id"], row["song_id"], row["last_seen"]) for row in rows]

    def _touch(self, job: str) -> str:
        """The song this job is for, noting that the worker is alive."""
        with self._lock:
            self._heard = self._now()
            self.check_silence()
            with self._database.use() as db:
                row = db.execute("SELECT song_id, active, last_seen, used FROM jobs WHERE id = ?", (job,)).fetchone()
                if row is None:
                    raise Gone("lost")
                try:
                    self._library.get(row["song_id"])
                except KeyError:
                    raise Gone("deleted") from None
                if not row["active"]:
                    raise Gone("lost")
                if not row["used"] or abs(self._now() - row["last_seen"]) >= NOTED_EVERY:
                    db.execute("UPDATE jobs SET last_seen = ?, used = 1 WHERE id = ? AND active=1", (self._now(), job))
            return row["song_id"]

    def _end(self, job: str, *, completed: bool = False) -> None:
        with self._database.use() as db:
            if not db.execute("UPDATE jobs SET active=0 WHERE id=? AND active=1", (job,)).rowcount:
                raise Gone("lost")
            if completed:
                db.execute(
                    "INSERT INTO job_protocol(job,protocol,completed) VALUES (?,?,1) "
                    "ON CONFLICT(job) DO UPDATE SET completed=1", (job, LEGACY_PROTOCOL)
                )

    def _lose(self, job: str, song_id: str, wanted: bool = True) -> None:
        self._end(job)
        times = 0
        with self._database.use() as db:
            used = db.execute("SELECT used FROM jobs WHERE id = ?", (job,)).fetchone()["used"]
        # A job that was never used means the answer got lost on the way, not that the PC stopped.
        if wanted and used:
            with self._database.use() as db:
                db.execute(
                    "INSERT INTO lost VALUES (?, 1) ON CONFLICT (song_id) DO UPDATE SET times = times + 1", (song_id,)
                )
                times = db.execute("SELECT times FROM lost WHERE song_id = ?", (song_id,)).fetchone()["times"]
            logger.warning("The worker stopped while working on %s (%d)", song_id, times)
        try:
            if times >= MOST_LOSSES:
                self._library.update(song_id, status="failed", error=ERR_LOST)
            else:
                self._library.update(song_id, status="waiting", progress=0)
        except KeyError:
            pass

    def _next(self, have: str | None) -> dict[str, Any] | None:
        songs = self._library.list()
        for song in songs:
            if song["id"] == have and song["status"] in ("waiting", "failed"):
                return song
        waiting = [song for song in reversed(songs) if song["status"] == "waiting"]
        with self._database.use() as db:
            lost = {row["song_id"] for row in db.execute("SELECT song_id FROM lost")}
        # Oldest first, after any that was interrupted.
        return min(waiting, key=lambda song: song["id"] not in lost, default=None)

    def _reset_losses(self, song_id: str) -> None:
        with self._database.use() as db:
            db.execute("DELETE FROM lost WHERE song_id = ?", (song_id,))

    def _clear_incoming(self, song_id: str) -> None:
        with self._database.use() as db:
            db.execute("DELETE FROM received WHERE song_id = ?", (song_id,))  # only older versions write there
        shutil.rmtree(self._library.folder(song_id) / _INCOMING, ignore_errors=True)

    def _forget(self, song_id: str) -> None:
        self._reset_losses(song_id)
        self._clear_incoming(song_id)

    def _check_json(self, incoming: Path) -> None:
        try:
            beats = json.loads((incoming / "beats.json").read_bytes())
            peaks = json.loads((incoming / "peaks.json").read_bytes())
            good = all(isinstance(beat["t"], (int, float)) and isinstance(beat["down"], bool) for beat in beats)
            good = good and set(peaks) == set(PARTS)
        except (ValueError, TypeError, KeyError):
            good = False
        if not good:
            raise BadFile("The beats or waveforms can't be read.")

    def _put_in_place(self, song_id: str) -> None:
        """Can be repeated from any point if the NAS stops halfway. The song is only ready at the very end."""
        folder = self._library.folder(song_id)
        incoming = folder / _INCOMING
        frames = json.loads((incoming / _COMPLETE).read_text())["frames"]
        for name in _NAMES:
            if (incoming / name).exists():
                if (folder / name).is_dir():
                    shutil.rmtree(folder / name)
                os.replace(incoming / name, folder / name)
        self._library.update(
            song_id, status="ready", progress=100, error=None, frames=frames, duration=frames / SAMPLE_RATE
        )
        self._forget(song_id)

    def _recover(self) -> None:
        for song in self._library.list():
            if (self._library.folder(song["id"]) / _INCOMING / _COMPLETE).exists():
                self._put_in_place(song["id"])
        active = {song_id for _, song_id, _ in self._active()}
        for song in self._library.list():
            if song["status"] in _BUSY and song["id"] not in active:
                self._library.update(song["id"], status="waiting", progress=0)
        for job, song_id, _ in self._active():
            try:
                status = self._library.get(song_id)["status"]
                if status not in _BUSY:
                    self._end(job, completed=status == "ready")
            except KeyError:
                self._end(job)
