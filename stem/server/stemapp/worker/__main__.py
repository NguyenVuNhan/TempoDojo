"""Runs the PC worker: python -m stemapp.worker"""

import argparse
import logging
import signal
import subprocess
import sys
import time
from logging.handlers import RotatingFileHandler
from pathlib import Path
from typing import IO

from stemapp.shared import PROTOCOL
from stemapp.worker.client import Nas, Offline, Refused, Rejected
from stemapp.worker.config import load_settings
from stemapp.worker.fetch_models import have_models
from stemapp.worker.loop import Worker
from stemapp.worker.process import run_beats, run_split
from stemapp.worker.sections import SectionWork
from stemapp.worker.youtube import Downloader

# These tell the launcher that the trouble isn't this version's fault. The same numbers are in deploy/windows/launcher.py.
UNREACHABLE = 75
REFUSED = 77


def _only_one(path: Path) -> IO[str]:
    """Two workers would keep taking each other's songs. The lock ends with the process."""
    file = path.open("w")
    try:
        if sys.platform == "win32":
            import msvcrt

            msvcrt.locking(file.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl

            fcntl.flock(file, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        raise SystemExit("The worker is already running.") from None
    return file


def check_gpu() -> None:
    import torch

    if not torch.cuda.is_available():
        raise SystemExit("CUDA is unavailable")
    from audio_separator.separator import Separator
    from beat_this.inference import Audio2Beats, split_piece

    torch.zeros(1, device="cuda")


def main() -> int:
    parser = argparse.ArgumentParser()
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--protocol", type=int, nargs=2)
    mode.add_argument("--check", action="store_true")
    mode.add_argument("--managed", action="store_true")
    parser.add_argument("--activate", action="store_true")
    args = parser.parse_args()
    settings = load_settings()
    home = settings.work_dir.parent
    home.mkdir(parents=True, exist_ok=True)
    if args.check or args.protocol:
        try:
            key = settings.key or settings.key_file.read_text(encoding="utf-8").strip()
        except FileNotFoundError:
            return REFUSED
        nas = Nas(settings.nas, key)
        try:
            low, high = nas.version()
        except Offline as error:
            print(f"The NAS gave no answer: {error}", file=sys.stderr)
            return UNREACHABLE
        except (Refused, Rejected) as error:
            print(f"The NAS refused this worker: {error}", file=sys.stderr)
            return REFUSED
        finally:
            nas.close()
        if args.protocol:
            low, high = max(low, args.protocol[0]), min(high, args.protocol[1])
        if not low <= PROTOCOL <= high:
            raise SystemExit("The PC needs updating")
        if args.check:
            check_gpu()
        return 0
    lock = _only_one(home / "worker.lock")
    handlers: list[logging.Handler] = [
        RotatingFileHandler(home / "worker.log", maxBytes=2_000_000, backupCount=3, encoding="utf-8")
    ]
    if sys.stderr is not None:
        handlers.append(logging.StreamHandler())
    logging.basicConfig(
        level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s", handlers=handlers
    )
    try:
        key = settings.key or settings.key_file.read_text(encoding="utf-8").strip()
    except FileNotFoundError:
        raise SystemExit(f"Put the worker's key in {settings.key_file}. The NAS set-up guide says how.") from None
    models = settings.models_dir
    if not have_models(models):
        # In its own process, so that the graphics memory is free again afterwards.
        if subprocess.run([sys.executable, "-m", "stemapp.worker.fetch_models"]).returncode:
            if args.managed:
                logging.error("Downloading the models failed.")
                return UNREACHABLE
            raise SystemExit("Downloading the models failed.")
    fetch = Downloader(home / "youtube", settings.cookies_file).fetch
    sections = SectionWork(
        settings.nas, key, home / "sections", drain=home / "drain.json" if args.managed else None
    )
    worker = Worker(
        settings.nas,
        key,
        settings.work_dir,
        run_split(models),
        run_beats(models),
        fetch,
        managed=args.managed,
        sections=sections,
    )
    for name in (signal.SIGINT, signal.SIGTERM):
        signal.signal(name, lambda *_: worker.stop.set())
    try:
        if args.managed and args.activate:
            (home / "ready").touch()
            # If the supervisor disappeared, let its successor retry activation.
            deadline = time.monotonic() + 30
            while worker.drain.exists():
                if time.monotonic() >= deadline:
                    return 42
                time.sleep(0.25)
        return worker.run()
    finally:
        lock.close()


if __name__ == "__main__":
    raise SystemExit(main())
