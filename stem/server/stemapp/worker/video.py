"""Makes the picture of a video play well on phones, without its sound: the player has the parts for that."""

import errno
import logging
import re
import subprocess
import threading
from collections.abc import Callable
from pathlib import Path

import imageio_ffmpeg

from stemapp.worker.children import OWN_GROUP
from stemapp.worker.process import Failed, _run_subprocess, _TooSlow

logger = logging.getLogger(__name__)

PrepareVideo = Callable[[Path, Path, threading.Event], None]

_SMALLER = ["-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-vf", "scale=-2:'trunc(min(720,ih)/2)*2'"]


def _codec(ffmpeg: str, source: Path) -> str | None:
    # Without an output ffmpeg describes the file and calls it an error.
    about = subprocess.run([ffmpeg, "-hide_banner", "-i", str(source)], capture_output=True, timeout=60, **OWN_GROUP)
    found = re.search(r"Video:\s*(\w+)", about.stderr.decode("utf-8", errors="replace"))
    return found[1].lower() if found else None


def prepare_video(source: Path, target: Path, stop: threading.Event) -> None:
    """Writes `target` as H.264, with what a phone needs to start and seek at the front of the file."""
    try:
        ffmpeg = imageio_ffmpeg.get_ffmpeg_exe()
        codec = _codec(ffmpeg, source)
        if codec is None:  # an MP4 can hold only sound
            streams = ["-map", "0:a:0", "-c:a", "aac"]
        else:
            streams = ["-map", "0:v:0", *(["-c:v", "copy"] if codec == "h264" else _SMALLER)]
        command = [ffmpeg, "-v", "error", "-y", "-i", str(source), *streams, "-movflags", "+faststart", str(target)]
        _run_subprocess(command, stop)
    except (_TooSlow, subprocess.TimeoutExpired) as error:
        raise Failed("slow") from error
    except (OSError, RuntimeError) as error:
        logger.warning("Preparing the video failed: %s", error)
        full = getattr(error, "errno", None) == errno.ENOSPC or "No space left" in str(error)
        raise Failed("disk" if full else "video") from error
