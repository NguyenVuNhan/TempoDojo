"""Folder-based song library persisted as JSON files."""

from __future__ import annotations

import contextlib
import filecmp
import json
import logging
import math
import os
import re
import secrets
import shutil
import tempfile
import threading
from collections import OrderedDict
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, BinaryIO

import mutagen
from mutagen.easyid3 import EasyID3

from stemapp.beat_repair import repair_beats
from stemapp.nas.deployment import SharedLock
from stemapp.shared import PARTS

logger = logging.getLogger(__name__)

AppBeats = list[list[float]]

_ID_RE = re.compile(r"[0-9a-f]{12}")
_EXT_RE = re.compile(r"\.[a-z0-9]{1,10}")
_DELETING = ".deleting-"


# Kept free, so that accounts and settings can always be saved.
RESERVE = 2_000_000_000


def has_room(folder: Path, size: int) -> bool:
    return shutil.disk_usage(folder).free - size >= RESERVE


def _validate_id(song_id: str) -> None:
    if not isinstance(song_id, str) or not _ID_RE.fullmatch(song_id):
        raise KeyError(song_id)


def _display_name(filename: str) -> str:
    # Normalize Windows and POSIX separators so traversal segments are stripped.
    return filename.replace("\\", "/").rsplit("/", 1)[-1]


def _safe_ext(filename: str) -> str:
    ext = Path(_display_name(filename)).suffix.lower()
    return ext if _EXT_RE.fullmatch(ext) else ""


def _first_tag(tags: Any, key: str) -> str:
    value = tags.get(key)
    if not value:
        return ""
    if isinstance(value, str):
        return value.strip()
    if isinstance(value, (list, tuple)):
        return str(value[0]).strip()
    return str(value).strip()


def _read_tags(path: Path) -> tuple[str, str]:
    title = ""
    artist = ""
    try:
        audio = mutagen.File(path, easy=True)
    except Exception:
        audio = None
    if audio is not None and audio.tags is not None:
        title = _first_tag(audio.tags, "title")
        artist = _first_tag(audio.tags, "artist")
    # Fall back to raw ID3 parsing when MPEG frames are missing or unreadable.
    if not title and not artist and path.suffix.lower() == ".mp3":
        try:
            tags = EasyID3(path)
        except Exception:
            tags = None
        if tags is not None:
            title = _first_tag(tags, "title")
            artist = _first_tag(tags, "artist")
    return title, artist


def _parse_filename(filename: str) -> tuple[str, str]:
    stem = Path(_display_name(filename)).stem.strip()
    if " - " in stem:
        artist, title = stem.split(" - ", 1)
        artist = artist.strip()
        title = title.strip()
        if artist and title:
            return title, artist
    return stem or "Untitled", ""


def _write_json(path: Path, data: Any) -> None:
    fd, tmp_name = tempfile.mkstemp(dir=path.parent, prefix=f".{path.name}.", suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            json.dump(data, fh, ensure_ascii=False, indent=2)
            fh.flush()
            os.fsync(fh.fileno())
        os.replace(tmp_name, path)
    except BaseException:
        try:
            os.unlink(tmp_name)
        except OSError:
            pass
        raise


def _read_json(path: Path) -> Any:
    with path.open("r", encoding="utf-8") as fh:
        return json.load(fh)


def _read_json_or(path: Path, default: Any) -> Any:
    try:
        return _read_json(path)
    except FileNotFoundError:
        return default


def _added_at_key(song: dict[str, Any]) -> datetime:
    raw = song.get("addedAt")
    if isinstance(raw, str):
        try:
            dt = datetime.fromisoformat(raw)
            return dt if dt.tzinfo is not None else dt.replace(tzinfo=timezone.utc)
        except ValueError:
            pass
    return datetime.min.replace(tzinfo=timezone.utc)


def watch_address(video: str) -> str:
    return f"https://www.youtube.com/watch?v={video}"


def youtube_of(song: dict[str, Any]) -> str | None:
    """The id of the video a song came from. A few older songs have it as `youtube`."""
    return song.get("youtube") or (song.get("sourceUrl") or "").partition("v=")[2] or None


class Library:
    def __init__(self, root: Path, *, deployed: bool = False) -> None:
        self.root = Path(root)
        self.songs_dir = self.root / "songs"
        self.songs_dir.mkdir(parents=True, exist_ok=True)
        self.deployed = deployed
        self.lock = SharedLock(self.root / ".songs.lock") if deployed else threading.RLock()
        self._beats_lock = threading.Lock()
        self._beats: OrderedDict[str, tuple[int, int, AppBeats]] = OrderedDict()
        if not deployed:
            self.cleanup()

    def cleanup(self):
        with self.lock:
            for leftover in self.songs_dir.glob(f"{_DELETING}*"):
                shutil.rmtree(leftover, ignore_errors=True)

    def folder(self, song_id: str) -> Path:
        _validate_id(song_id)
        return self.songs_dir / song_id

    def _load_song(self, song_dir: Path, song_id: str) -> dict[str, Any]:
        try:
            data = _read_json(song_dir / "song.json")
        except FileNotFoundError as exc:
            raise KeyError(song_id) from exc
        if not isinstance(data, dict):
            raise KeyError(song_id)
        data.setdefault("hasVideo", False)
        return data

    def add(self, file: BinaryIO, filename: str) -> dict[str, Any]:
        ext = _safe_ext(filename)
        song_dir = self._new_folder()
        source_path = song_dir / f"source{ext}"
        try:
            with source_path.open("wb") as out:
                shutil.copyfileobj(file, out)
            tag_title, tag_artist = _read_tags(source_path)
            file_title, file_artist = _parse_filename(filename)
            title = tag_title or file_title
            artist = tag_artist if tag_title else (tag_artist or file_artist)
            return self._write_new(song_dir, title, artist, hasVideo=ext == ".mp4")
        except BaseException:
            shutil.rmtree(song_dir, ignore_errors=True)
            raise

    def add_video(self, video: str, title: str, artist: str, *, sound_only: bool = False) -> dict[str, Any]:
        """A song that the PC fetches from YouTube, so there is no source file here."""
        kind = {"soundOnly": True} if sound_only else {}
        song_dir = self._new_folder()
        try:
            return self._write_new(song_dir, title, artist, hasVideo=not sound_only, sourceUrl=watch_address(video), **kind)
        except BaseException:
            shutil.rmtree(song_dir, ignore_errors=True)
            raise

    def find_video(self, video: str) -> dict[str, Any] | None:
        return next((song for song in self.list() if youtube_of(song) == video), None)

    def size(self, song_id: str) -> int:
        """Bytes on the disk."""
        total = 0
        for path in self.folder(song_id).rglob("*"):
            with contextlib.suppress(FileNotFoundError):  # moved while the song is being split
                if path.is_file():
                    total += path.stat().st_size
        return total

    def source(self, song_id: str) -> Path | None:
        """The file the song was added as. Songs from YouTube have none."""
        return next((path for path in self.folder(song_id).glob("source*") if path.is_file()), None)

    def same_file(self, song_id: str) -> dict[str, Any] | None:
        """Another song that was added as exactly the same file."""
        mine = self.source(song_id)
        for song in self.list():
            theirs = self.source(song["id"]) if song["id"] != song_id else None
            if mine and theirs and filecmp.cmp(mine, theirs, shallow=False):  # looks at the sizes first
                return song
        return None

    def _new_folder(self) -> Path:
        with self.lock:
            song_id = secrets.token_hex(6)
            while (self.songs_dir / song_id).exists():
                song_id = secrets.token_hex(6)
            song_dir = self.songs_dir / song_id
            song_dir.mkdir(parents=True)
            return song_dir

    def _write_new(self, song_dir: Path, title: str, artist: str, **more: Any) -> dict[str, Any]:
        song: dict[str, Any] = {
            "id": song_dir.name,
            "title": title,
            "artist": artist,
            "duration": 0.0,
            "frames": 0,
            "status": "waiting",
            "progress": 0,
            "error": None,
            "addedAt": datetime.now(timezone.utc).isoformat(),
            **more,
        }
        with self.lock:
            _write_json(song_dir / "song.json", song)
        return song

    def list(self) -> list[dict[str, Any]]:
        songs: list[dict[str, Any]] = []
        with self.lock:
            for entry in self.songs_dir.iterdir():
                if not entry.is_dir() or not _ID_RE.fullmatch(entry.name):
                    continue
                song_path = entry / "song.json"
                if not song_path.is_file():
                    continue
                try:
                    data = _read_json(song_path)
                    if not isinstance(data, dict) or "id" not in data:
                        raise ValueError("invalid song.json structure")
                except (OSError, json.JSONDecodeError, ValueError):
                    logger.warning("Skipping corrupt song metadata: %s", song_path)
                    continue
                data.setdefault("hasVideo", False)
                songs.append(data)
        songs.sort(key=_added_at_key, reverse=True)
        return songs

    def get(self, song_id: str) -> dict[str, Any]:
        with self.lock:
            song_dir = self.folder(song_id)
            return self._load_song(song_dir, song_id)

    def update(self, song_id: str, **fields: Any) -> dict[str, Any]:
        with self.lock:
            song_dir = self.folder(song_id)
            song = self._load_song(song_dir, song_id)
            if "id" in fields and fields["id"] != song_id:
                raise ValueError("Cannot change song id.")
            song.update(fields)
            _write_json(song_dir / "song.json", song)
            return song

    def delete(self, song_id: str) -> None:
        with self.lock:
            song_dir = self.folder(song_id)
            if not song_dir.exists():
                raise KeyError(song_id)
            # Windows refuses the rename while any file is open, so a delete is all or nothing.
            doomed = self.songs_dir / f"{_DELETING}{song_id}"
            os.replace(song_dir, doomed)
            shutil.rmtree(doomed, ignore_errors=True)

    def app_beats(self, song_id: str) -> AppBeats:
        path = self.folder(song_id) / "beats.json"
        with self._beats_lock:
            try:
                stat = path.stat()
                cached = self._beats.get(song_id)
                if cached and cached[:2] == (stat.st_mtime_ns, stat.st_size):
                    self._beats.move_to_end(song_id)
                    return cached[2]

                raw = _read_json(path)
                if not isinstance(raw, list) or not all(
                    isinstance(b, dict) and type(b.get("t")) in (int, float)
                    and math.isfinite(b["t"]) and isinstance(b.get("down"), bool) for b in raw
                ):
                    return []
                beats = [[round(b["t"], 3), int(b["down"])] for b in repair_beats(raw)]
            except (OSError, ValueError, ArithmeticError, RecursionError):
                return []

            self._beats[song_id] = (stat.st_mtime_ns, stat.st_size, beats)
            self._beats.move_to_end(song_id)
            if len(self._beats) > 32:
                self._beats.popitem(last=False)
            return beats

    def detail(self, song_id: str) -> dict[str, Any]:
        with self.lock:
            song_dir = self.folder(song_id)
            song = self._load_song(song_dir, song_id)
            beats = _read_json_or(song_dir / "beats.json", [])
            peaks = _read_json_or(song_dir / "peaks.json", {part: [] for part in PARTS})
            return {
                "song": song,
                "beats": repair_beats(beats),
                "peaks": peaks,
            }
