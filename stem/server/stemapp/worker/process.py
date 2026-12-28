"""Turns one song file into everything the player needs."""

import errno
import json
import logging
import os
import re
import shutil
import signal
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
    def __init__(self, stderr: str = "") -> None:
        super().__init__("too slow")
        self.stderr = stderr


class ProcessFailed(RuntimeError):
    """A subprocess ended with a non-zero exit code."""

    def __init__(self, returncode: int, stderr: str, message: str) -> None:
        super().__init__(message)
        self.returncode = returncode
        self.stderr = stderr


def parse_progress(text: str) -> int | None:
    """Return the last `NN%|` percentage in `text`, or None if absent."""
    matches = _PROGRESS_RE.findall(text)
    if not matches:
        return None
    return min(100, int(matches[-1]))


def _group_alive(pgid: int) -> bool:
    try:
        os.killpg(pgid, 0)
    except OSError:
        return False
    proc_root = Path("/proc")
    if not proc_root.is_dir():
        return True
    for entry in proc_root.iterdir():
        if not entry.name.isdigit():
            continue
        try:
            fields = (entry / "stat").read_text(encoding="ascii").rsplit(")", 1)[1].split()
            if int(fields[2]) == pgid and fields[0] != "Z":
                return True
        except (OSError, IndexError, ValueError):
            continue
    return False


def _wait_gone(proc: subprocess.Popen[bytes]) -> None:
    try:
        proc.wait(timeout=30.0)
    except subprocess.TimeoutExpired:
        logger.error("Process %d doesn't end. Carrying on without waiting for it.", proc.pid)


def _kill_process(proc: subprocess.Popen[bytes]) -> None:
    """Kills the whole process group and waits until it is gone so graphics memory is free."""
    if proc.poll() is not None:
        return
    if sys.platform != "win32":
        try:
            os.killpg(proc.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
        except OSError:
            try:
                proc.kill()
            except OSError:
                pass
        _wait_gone(proc)
        deadline = time.monotonic() + 10.0
        while time.monotonic() < deadline and _group_alive(proc.pid):
            time.sleep(0.05)
    else:
        try:
            subprocess.run(
                ["taskkill", "/F", "/T", "/PID", str(proc.pid)],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                check=False,
                timeout=5.0,
            )
        except (OSError, subprocess.SubprocessError):
            pass
        if proc.poll() is None:
            try:
                proc.kill()
            except OSError:
                pass
        _wait_gone(proc)


def _run_subprocess(
    cmd: list[str],
    stop_event: threading.Event,
    on_progress: Callable[[int], None] | None = None,
    env: dict[str, str] | None = None,
    limit: float | None = None,
    low_priority: bool = False,
) -> str:
    options = dict(OWN_GROUP)
    if low_priority and sys.platform == "win32" and hasattr(subprocess, "IDLE_PRIORITY_CLASS"):
        options["creationflags"] = options.get("creationflags", 0) | subprocess.IDLE_PRIORITY_CLASS
    proc = subprocess.Popen(
        cmd,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE,
        env=env,
        **options,
    )
    if low_priority and sys.platform != "win32" and hasattr(os, "setpriority"):
        try:
            os.setpriority(os.PRIO_PROCESS, proc.pid, 19)
        except OSError:
            pass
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
    deadline = time.monotonic() + (STEP_LIMIT if limit is None else limit)
    try:
        while proc.poll() is None:
            if time.monotonic() > deadline:
                _kill_process(proc)
                reader.join(timeout=2.0)
                detail = b"".join(stderr_chunks).decode("utf-8", errors="replace").strip()
                raise _TooSlow(detail)
            if stop_event.wait(0.05):
                _kill_process(proc)
                reader.join(timeout=2.0)
                raise Stopped
        reader.join(timeout=2.0)
    except (Stopped, _TooSlow):
        raise
    except BaseException:
        _kill_process(proc)
        reader.join(timeout=2.0)
        raise

    if stop_event.is_set():
        raise Stopped
    detail = b"".join(stderr_chunks).decode("utf-8", errors="replace").strip()
    if proc.returncode != 0:
        label = cmd[2] if len(cmd) > 2 and cmd[1] == "-m" else cmd[0]
        raise ProcessFailed(proc.returncode, detail, f"Command {label} failed with exit code {proc.returncode}: {detail}")
    return detail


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
