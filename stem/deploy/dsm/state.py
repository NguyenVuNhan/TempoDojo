"""Host-local deployment state. A dead process automatically releases its lock."""
from __future__ import annotations

import json
import os
from contextlib import contextmanager
from pathlib import Path


@contextmanager
def lock(root: Path, name: str = "update.lock"):
    with (root / name).open("a+b") as stream:
        try:
            if os.name == "nt":
                import msvcrt

                stream.seek(0)
                msvcrt.locking(stream.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl

                fcntl.flock(stream, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except (BlockingIOError, PermissionError):
            yield False
        else:
            yield True


def write(path: Path, content: str, mode: int):
    temporary = path.with_suffix(".tmp")
    with temporary.open("w", encoding="ascii") as stream:
        temporary.chmod(mode)
        stream.write(content)
        stream.flush()
        os.fsync(stream.fileno())
    os.replace(temporary, path)
    if os.name == "posix":
        fd = os.open(path.parent, os.O_RDONLY)
        try:
            os.fsync(fd)
        finally:
            os.close(fd)


def load(root: Path) -> dict:
    path = root / "journal.json"
    if path.exists():
        return json.loads(path.read_text("ascii"))
    return dict(phase="idle", active=None, previous=None, candidate=None, quarantined=[])


def save(root: Path, journal: dict):
    write(root / "journal.json", json.dumps(journal), 0o600)
