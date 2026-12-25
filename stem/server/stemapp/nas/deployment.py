"""Slot coordination on a shared local filesystem and explicit schema expansion."""

import os
import sys
import threading
import time
from contextlib import contextmanager
from pathlib import Path

from stemapp.nas.config import Config, load_config
from stemapp.nas.db import Database


@contextmanager
def exclusive(path: Path, *, wait: bool = True):
    # Closing the descriptor releases the lease, including on process death.
    with path.open("a+b") as file:
        try:
            if os.name == "nt":
                import msvcrt

                file.seek(0)
                while True:
                    try:
                        msvcrt.locking(file.fileno(), msvcrt.LK_NBLCK, 1)
                        break
                    except PermissionError:
                        if not wait:
                            raise
                        time.sleep(0.01)
            else:
                import fcntl

                fcntl.flock(file, fcntl.LOCK_EX | (0 if wait else fcntl.LOCK_NB))
        except (BlockingIOError, PermissionError):
            if wait:
                raise
            yield False
        else:
            yield True


class SharedLock:
    """Thread-reentrant lock with exclusion across slot processes."""

    def __init__(self, path: Path):
        self.path = path
        self._threads = threading.RLock()
        self._depth = 0

    def __enter__(self):
        self._threads.acquire()
        try:
            if not self._depth:
                self._lease = exclusive(self.path)
                self._lease.__enter__()
            self._depth += 1
        except BaseException:
            self._threads.release()
            raise

    def __exit__(self, *exc):
        try:
            self._depth -= 1
            if not self._depth:
                self._lease.__exit__(*exc)
        finally:
            self._threads.release()


def designated(config: Config) -> bool:
    if not config.slot:
        return True
    try:
        return (config.control / "coordinator").read_text(encoding="ascii").strip() == config.slot
    except (OSError, UnicodeError):
        return False


@contextmanager
def leadership(config: Config):
    if not designated(config):
        yield False
        return
    with exclusive(config.data_dir / ".coordinator.lock", wait=False) as held:
        yield held and designated(config)


def migrate(root: Path) -> None:
    root.mkdir(parents=True, exist_ok=True)
    with exclusive(root / ".migration.lock"):
        Database(root / "app.db", backup_first=True).close()


if __name__ == "__main__":
    if sys.argv[1:] != ["migrate"]:
        raise SystemExit("Usage: python -m stemapp.nas.deployment migrate")
    migrate(load_config().data_dir)
