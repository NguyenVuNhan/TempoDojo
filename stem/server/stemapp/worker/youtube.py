"""Fetches YouTube videos, with a downloader that is kept up to date by itself.

YouTube changes often and breaks older downloaders, so it isn't one of the app's own packages: the newest
version is put in a folder of its own, and an update never waits for a new version of the app.
"""

import json
import logging
import os
import shutil
import subprocess
import sys
import threading
import time
from collections.abc import Callable
from pathlib import Path

from stemapp.worker.process import Failed, Stopped, _run_subprocess, _TooSlow

logger = logging.getLogger(__name__)

PACKAGES = ("yt-dlp[default]", "deno")
UPDATE_EVERY = 24 * 3600
# After a failed download, unless the newest version was fetched this recently.
FRESH_ENOUGH = 3600

# The last one is whether the picture is wanted too.
RunFetch = Callable[[str, Path, Callable[[int], None], threading.Event, bool], tuple[Path, dict[str, str]]]


class Downloader:
    def __init__(self, home: Path, cookies: Path | None = None) -> None:
        """`cookies` is a cookies.txt the owner exported, for when YouTube insists on a sign-in."""
        self._home = home
        self._cookies = cookies
        self._tools = home / "current"
        self._stamp = home / "checked"

    def fetch(
        self, video: str, folder: Path, on_progress: Callable[[int], None], stop: threading.Event, picture: bool = True
    ) -> tuple[Path, dict[str, str]]:
        """Returns the file with the sound, and the picture if wanted, and what YouTube says about the video."""
        self._update(UPDATE_EVERY, stop)
        about = self._download(video, folder, on_progress, stop, picture)
        if about.get("failed") == "yt_broken" and self._update(FRESH_ENOUGH, stop):
            about = self._download(video, folder, on_progress, stop, picture)
        if "failed" in about:
            raise Failed(about["failed"])
        return folder / about.pop("file"), about

    def _update(self, older_than: float, stop: threading.Event) -> bool:
        """Returns whether there is a newly fetched version."""
        there = (self._tools / "yt_dlp").is_dir()
        if there and self._age() < older_than:
            return False
        fresh = self._home / "new"
        shutil.rmtree(fresh, ignore_errors=True)
        self._home.mkdir(parents=True, exist_ok=True)
        try:
            self._install(fresh, stop)
            old = self._home / "old"
            shutil.rmtree(old, ignore_errors=True)
            if self._tools.exists():
                self._tools.replace(old)
            fresh.replace(self._tools)
            shutil.rmtree(old, ignore_errors=True)
        except Stopped:
            raise
        except Exception as error:
            shutil.rmtree(fresh, ignore_errors=True)
            if not (self._tools / "yt_dlp").is_dir():
                logger.exception("Getting the YouTube downloader failed")
                raise Failed("yt_network") from error
            logger.warning("Updating the YouTube downloader failed (%s). Using the one from before.", error)
            return False
        self._stamp.touch()
        logger.info("Fetched the newest YouTube downloader")
        return True

    def _age(self) -> float:
        try:
            return abs(time.time() - self._stamp.stat().st_mtime)
        except FileNotFoundError:
            return float("inf")

    def _install(self, target: Path, stop: threading.Event) -> None:
        uv = shutil.which("uv")
        if uv is None:
            raise RuntimeError("uv isn't installed")
        command = [uv, "pip", "install", "--python", sys.executable, "--target", str(target), "--upgrade", *PACKAGES]
        _run_subprocess(command, stop)

    def _download(
        self, video: str, folder: Path, on_progress: Callable[[int], None], stop: threading.Event, picture: bool
    ) -> dict[str, str]:
        for leftover in folder.iterdir():
            leftover.unlink()
        path = os.pathsep.join(filter(None, (os.environ.get("PYTHONPATH"), str(self._tools))))
        command = [sys.executable, "-m", "stemapp.worker.youtube_cli", video, str(folder), str(self._tools)]
        if self._cookies:
            command.append(str(self._cookies))
        if not picture:
            command.append("--sound-only")
        try:
            _run_subprocess(command, stop, on_progress, env={**os.environ, "PYTHONPATH": path})
            return json.loads((folder / "about.json").read_text(encoding="utf-8"))
        except Stopped:
            raise
        except (_TooSlow, subprocess.TimeoutExpired) as error:
            raise Failed("slow") from error
        except Exception:
            logger.exception("Downloading %s failed", video)
            return {"failed": "yt_broken"}
