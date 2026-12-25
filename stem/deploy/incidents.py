"""Reports each failure once until it is resolved. Shared by both host updaters. Standard library only."""

from __future__ import annotations

import json
import os
import re
import secrets
import stat
import time
from contextlib import contextmanager
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import Request, urlopen

ROLLBACKS = ("restored", "failed", "unnecessary")
MOST_WAITING = 100
_LARGEST = 4096
_PHASE = re.compile(r"[a-z]{1,20}")
_SECRETS = (
    (re.compile(r"\b(?:gh[a-z]_|github_pat_)\w+"), "[secret]"),
    (re.compile(r"(?i)\b(bearer|basic)(\s+)\S+"), r"\1\2[secret]"),
    (re.compile(r"(?i)(token|key|password|secret)(\s*[:=]\s*)\S+"), r"\1\2[secret]"),
    (re.compile(r"://[^/\s@]+@"), "://[secret]@"),
    (re.compile(r"[?]\S+"), "?[removed]"),
    (re.compile(r"[A-Za-z0-9_\-]{40,}"), "[secret]"),
)


def clean(text: object, limit: int = 200) -> str:
    """One printable line without credentials."""
    line = " ".join("".join(c if c.isprintable() else " " for c in str(text)[:4000]).split())
    for pattern, instead in _SECRETS:
        line = pattern.sub(instead, line)
    return line[:limit]


def write(path: Path, value: object) -> None:
    fresh = path.with_suffix(".new")
    with fresh.open("w", encoding="utf-8") as file:
        json.dump(value, file)
        file.flush()
        os.fsync(file.fileno())
    os.replace(fresh, path)


class Book:
    """What is wrong at the moment. Call `save` once the new failures were passed on, so none gets lost."""

    def __init__(self, path: Path, fallback: Path | None = None) -> None:
        """`fallback` is on another volume, for when this one is full."""
        self._path, self._fallback, self._open = path, fallback, {}
        for source in (fallback, path):
            try:
                self._open = json.loads(source.read_text(encoding="utf-8")) if source else None
            except (OSError, ValueError):
                continue
            if isinstance(self._open, dict):
                break
        if not isinstance(self._open, dict):
            self._open = {}
        self._saved = "" if fallback and fallback.exists() else json.dumps(self._open)

    def report(self, host: str, build: int, phase: str, cause: str, rollback: str, after: int = 1) -> dict | None:
        """The failure if it is news. `after` is how often in a row it may happen before it counts."""
        entry = self._open.setdefault(f"{host}:{build}:{phase}", {"times": 0, "told": False})
        if entry["told"]:
            return None
        entry["times"] += 1
        if entry["times"] < after:
            return None
        entry["told"] = True
        return dict(host=host, build=build, phase=phase, cause=clean(cause), rollback=rollback)

    def resolve(self, host: str) -> bool:
        """Returns whether anyone had been told of a failure."""
        mine = [key for key in self._open if key.startswith(host + ":")]
        return any([self._open.pop(key)["told"] for key in mine])

    def save(self) -> bool:
        """Writes only changes, so a full disk doesn't matter while nothing happens."""
        if json.dumps(self._open) == self._saved:
            return True
        for target in filter(None, (self._path, self._fallback)):
            try:
                write(target, self._open)
            except OSError:
                continue
            if self._fallback and target == self._path:
                try:
                    self._fallback.unlink()
                except OSError:
                    pass
            return True
        return False


def post(folder: Path, record: dict) -> None:
    """Leaves a report to be sent. The names sort in the order things happened."""
    folder.mkdir(exist_ok=True)
    name = f"{time.time_ns():020d}-{secrets.token_hex(4)}"
    write(folder / f"{name}.json", {"id": name, **record})


def send(folder: Path, nas: str, key: str) -> None:
    """Delivers in order. Whatever the NAS doesn't confirm stays for the next time."""
    parts = urlsplit(nas)
    if parts.scheme != "https" and parts.hostname not in ("localhost", "127.0.0.1"):
        raise ValueError("The NAS address must start with https://")
    for path in sorted(folder.glob("*.json")):
        request = Request(nas.rstrip("/") + "/deploy/incidents", path.read_bytes(), method="POST")
        request.add_header("Content-Type", "application/json")
        request.add_unredirected_header("Authorization", f"Bearer {key}")
        try:
            with urlopen(request, timeout=10) as response:
                if response.status != 204:
                    return
        except HTTPError as error:
            if error.code not in (400, 413, 422):
                return
            # It would be refused every time and hold up the ones after it.
        except OSError:
            return
        path.unlink()


class Inbox:
    """The app's folder. Root reads it, so nothing the app puts there may lead anywhere else."""

    def __init__(self, folder: Path) -> None:
        self._folder, self._fd, self.names = folder, None, []
        try:
            if os.name == "posix":
                # Everything goes through this handle, even if the folder is replaced meanwhile.
                self._fd = os.open(folder, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
            found = os.listdir(folder if self._fd is None else self._fd)
        except OSError:
            return
        self.names = sorted(name for name in found if name.endswith(".json"))[:MOST_WAITING]

    def _at(self, name: str) -> tuple:
        return (self._folder / name, {}) if self._fd is None else (name, {"dir_fd": self._fd})

    def read(self, name: str) -> dict | None:
        path, where = self._at(name)
        try:
            fd = os.open(path, os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0), **where)
            with open(fd, "rb") as file:
                if not stat.S_ISREG(os.fstat(fd).st_mode):
                    return None
                data = file.read(_LARGEST + 1)
            record = json.loads(data) if len(data) <= _LARGEST else None
        except (OSError, ValueError, RecursionError):
            return None
        return record if _good(record) else None

    def empty(self) -> None:
        for name in self.names:
            path, where = self._at(name)
            try:
                os.unlink(path, **where)
            except OSError:
                pass

    def close(self) -> None:
        if self._fd is not None:
            os.close(self._fd)


@contextmanager
def inbox(folder: Path):
    opened = Inbox(folder)
    try:
        yield opened
    finally:
        opened.close()


def _good(record: object) -> bool:
    if not isinstance(record, dict) or record.get("host") != "pc":
        return False
    return record.get("resolved") is True or bool(
        type(record.get("build")) is int and 0 <= record["build"] < 10**9
        and isinstance(record.get("phase"), str) and _PHASE.fullmatch(record["phase"])
        and isinstance(record.get("cause"), str) and record.get("rollback") in ROLLBACKS)


def collect(opened: Inbox, book: Book) -> list[dict]:
    """New failures reported by the PC. Empty the inbox once they were passed on."""
    news = []
    for name in opened.names:
        record = opened.read(name)
        if record is None:
            continue
        if record.get("resolved") is True:
            book.resolve("pc")
        else:
            news.append(book.report(*(record[field] for field in ("host", "build", "phase", "cause", "rollback"))))
    return [record for record in news if record]


def summary(record: dict) -> str:
    where = {"nas": "NAS", "pc": "PC"}.get(record["host"], record["host"])
    return (f"{where}: build {record['build']} failed during {record['phase']}. {record['cause']}. "
            f"Rollback: {record['rollback']}.")
