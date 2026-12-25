"""Makes the small compressed copy of a part, for listening away from the studio."""

import subprocess
from collections import deque
from concurrent.futures import Future, ThreadPoolExecutor
from pathlib import Path

import imageio_ffmpeg
import numpy as np
import soundfile as sf

from stemapp.shared import PIECE_FRAMES, SAMPLE_RATE, piece_count
from stemapp.worker.children import OWN_GROUP

# Compressed audio is damaged at its edges, so each piece carries some of its
# neighbours on both sides, which the player cuts off again.
SMALL_PAD = 4096
# Starting ffmpeg takes longer than its work, so a few run side by side.
AT_ONCE = 4


def _encode(samples: np.ndarray, path: Path) -> None:
    command = [imageio_ffmpeg.get_ffmpeg_exe(), "-v", "error", "-y"]
    command += ["-f", "s16le", "-ar", str(SAMPLE_RATE), "-ac", "2", "-i", "-"]
    command += ["-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", str(path)]
    result = subprocess.run(
        command,
        input=samples.astype("<i2").tobytes(),
        capture_output=True,
        timeout=120,
        **OWN_GROUP,
    )
    if result.returncode:
        path.unlink(missing_ok=True)
        raise RuntimeError(result.stderr.decode("utf-8", errors="replace").strip())


def write_small_pieces(part_dir: Path, out_dir: Path, frames: int) -> None:
    """Turns NNNN.flac files into NNNN.m4a files."""
    out_dir.mkdir(parents=True, exist_ok=True)
    silence = np.zeros((SMALL_PAD, 2), dtype=np.int16)
    count = piece_count(frames)

    def read(index: int) -> np.ndarray:
        return sf.read(part_dir / f"{index:04d}.flac", dtype="int16", always_2d=True)[0]

    before, piece = silence, read(0)
    running: deque[Future[None]] = deque()
    with ThreadPoolExecutor(AT_ONCE) as pool:
        for index in range(count):
            following = read(index + 1) if index + 1 < count else silence
            after = np.concatenate((following[:SMALL_PAD], silence))[:SMALL_PAD]
            samples = np.concatenate((before, piece, after))
            running.append(pool.submit(_encode, samples, out_dir / f"{index:04d}.m4a"))
            if len(running) > AT_ONCE:  # so the whole part isn't in memory at once
                running.popleft().result()
            before, piece = piece[-SMALL_PAD:], following
        for task in running:
            task.result()


def write_calibration(path: Path) -> None:
    """A single click at frame SMALL_PAD, so a player can measure how much delay it adds."""
    samples = np.zeros((PIECE_FRAMES // 10, 2), dtype=np.int16)
    samples[SMALL_PAD] = 20000
    _encode(samples, path)
