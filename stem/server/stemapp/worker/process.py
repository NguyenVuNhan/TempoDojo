"""Turns one song file into everything the player needs."""

import errno
import json
import logging
import re
import shutil
import subprocess
import sys
import threading
import time
from collections.abc import Callable
from pathlib import Path

from stemapp.shared import PARTS
from stemapp.worker import audio
from stemapp.worker.children import OWN_GROUP
from stemapp.worker.small import write_small_pieces

logger = logging.getLogger(__name__)

STEP_LIMIT = 20 * 60
LONGEST_FRAMES = 3 * 3600 * audio.SAMPLE_RATE
_PROGRESS_RE = re.compile(r"(\d{1,3})%\|")
_MAX_STDERR_TAIL = 65536

RunSplit = Callable[[Path, Path, Callable[[int], None], threading.Event], None]
RunBeats = Callable[[Path, Path, threading.Event], None]


class Failed(Exception):
    """This song can't be processed. `reason` is one the NAS knows."""

    def __init__(self, reason: str) -> None:
        super().__init__(reason)
        self.reason = reason


class Same(Failed):
    """This recording is already in the library, as `song`. The same moment comes `shift` seconds later in this one."""

    def __init__(self, song: str, shift: float) -> None:
        super().__init__("same")
        self.song = song
        self.shift = shift


class Stopped(Exception):
    """Asked to stop, because the song was deleted or the worker is closing."""


class _TooSlow(Exception):
    pass


def parse_progress(text: str) -> int | None:
    """Return the last `NN%|` percentage in `text`, or None if absent."""
    matches = _PROGRESS_RE.findall(text)
    if not matches:
        return None
    return min(100, int(matches[-1]))


def _kill_process(proc: subprocess.Popen[bytes]) -> None:
    if proc.poll() is not None:
        return
    try:
        proc.kill()
    except OSError:
        return
    try:
        proc.wait(timeout=5.0)
    except subprocess.TimeoutExpired:
        pass


def _run_subprocess(
    cmd: list[str],
    stop_event: threading.Event,
    on_progress: Callable[[int], None] | None = None,
    env: dict[str, str] | None = None,
) -> None:
    proc = subprocess.Popen(
        cmd,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE,
        env=env,
        **OWN_GROUP,
    )
    stderr_chunks: list[bytes] = []
    tail_size = 0

    def _drain_stderr() -> None:
        nonlocal tail_size
        assert proc.stderr is not None
        carry = ""
        try:
            while True:
                # read1 returns as soon as any bytes arrive so tqdm '\r' updates aren't buffered.
                chunk = proc.stderr.read1(4096)  # type: ignore[attr-defined]
                if not chunk:
                    break
                stderr_chunks.append(chunk)
                tail_size += len(chunk)
                while tail_size > _MAX_STDERR_TAIL and len(stderr_chunks) > 1:
                    tail_size -= len(stderr_chunks.pop(0))
                if on_progress is not None:
                    text = carry + chunk.decode("utf-8", errors="replace")
                    matches = list(_PROGRESS_RE.finditer(text))
                    if matches:
                        on_progress(min(100, int(matches[-1].group(1))))
                        carry = text[matches[-1].end() :][-16:]
                    else:
                        carry = text[-16:]
        finally:
            proc.stderr.close()

    reader = threading.Thread(target=_drain_stderr, daemon=True)
    reader.start()
    deadline = time.monotonic() + STEP_LIMIT
    try:
        while proc.poll() is None:
            if time.monotonic() > deadline:
                raise _TooSlow
            if stop_event.wait(0.05):
                _kill_process(proc)
                raise Stopped
        reader.join(timeout=2.0)
    except Stopped:
        reader.join(timeout=2.0)
        raise
    except BaseException:
        _kill_process(proc)
        reader.join(timeout=2.0)
        raise

    if stop_event.is_set():
        raise Stopped
    if proc.returncode != 0:
        detail = b"".join(stderr_chunks).decode("utf-8", errors="replace").strip()
        raise RuntimeError(f"Command {cmd[2]} failed with exit code {proc.returncode}: {detail}")


def run_split(models_dir: Path) -> RunSplit:
    def run(wav: Path, out_dir: Path, on_progress: Callable[[int], None], stop: threading.Event) -> None:
        command = [sys.executable, "-m", "stemapp.worker.split_cli", str(wav), str(out_dir), str(models_dir)]
        _run_subprocess(command, stop, on_progress)

    return run


def run_beats(models_dir: Path) -> RunBeats:
    def run(wav: Path, out_json: Path, stop: threading.Event) -> None:
        _run_subprocess(
            [sys.executable, "-m", "stemapp.worker.beats_cli", str(wav), str(out_json), str(models_dir)], stop
        )

    return run


def make_result(
    source: Path,
    out_dir: Path,
    split: RunSplit,
    beats: RunBeats,
    on_progress: Callable[[int], None],
    stop: threading.Event,
    before_split: Callable[[Path], None] = lambda _wav: None,
) -> int:
    """Fills `out_dir` with the files in `expected_files` and returns the length in frames.

    `before_split` gets the plain sound, and may raise Same to save the slow part."""
    work = out_dir.with_name(f"{out_dir.name}-work")
    for folder in (work, out_dir):
        shutil.rmtree(folder, ignore_errors=True)
        folder.mkdir(parents=True)
    step = "unreadable"

    def check() -> None:
        if stop.is_set():
            raise Stopped

    try:
        wav = work / "source.wav"
        frames = audio.decode_to_wav(source, wav)
        check()
        if frames > LONGEST_FRAMES:
            raise Failed("long")
        before_split(wav)
        check()

        step = "split"
        stems = {part: work / "stems" / f"{part}.wav" for part in PARTS}
        (work / "stems").mkdir()
        split(wav, work / "stems", lambda percent: on_progress(round(percent * 0.8)), stop)
        check()
        on_progress(80)

        step = "beats"
        beats(wav, out_dir / "beats.json", stop)
        check()
        json.loads((out_dir / "beats.json").read_text(encoding="utf-8"))
        on_progress(88)

        step = "split"
        (out_dir / "peaks.json").write_text(json.dumps(audio.compute_peaks(stems)), encoding="utf-8")
        for done, part in enumerate(PARTS, 1):
            audio.write_pieces(stems[part], out_dir / "parts" / part, frames)
            check()
            write_small_pieces(out_dir / "parts" / part, out_dir / "small" / part, frames)
            check()
            on_progress(88 + round(11 * done / len(PARTS)))
        return frames
    except (Stopped, Failed):
        raise
    except Exception as error:
        check()
        logger.exception("Step %r failed", step)
        if isinstance(error, (_TooSlow, subprocess.TimeoutExpired)):
            step = "slow"
        elif isinstance(error, OSError) and error.errno == errno.ENOSPC:
            step = "disk"
        raise Failed(step) from error
    finally:
        shutil.rmtree(work, ignore_errors=True)
