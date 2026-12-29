"""Finds song sections when the PC worker has no song waiting to split."""

from __future__ import annotations

import json
import logging
import math
import os
import shutil
import subprocess
import sys
import threading
import time
from collections.abc import Callable
from pathlib import Path
from typing import Any

from stemapp.shared import PARTS
from stemapp.worker import section_envs
from stemapp.worker.client import DiskError, Gone, Nas, Offline, Rejected, patiently
from stemapp.worker.process import ProcessFailed, Stopped, _run_subprocess, _TooSlow

logger = logging.getLogger(__name__)

DRUMS_VERSION = "1"
GPU_LIMIT_MIB = 5120
CPU_LIMIT_MIB = 1536
RUN_LIMIT = 30 * 60
CPU_RUN_LIMIT = 10 * 60
ALIVE_EVERY = 5.0
DELIVER_LIMIT = 5 * 60
# 5.75 GiB free on the card, 4.5 GiB free normal memory, under 30% card load.
MIN_VRAM_MIB = 5888
MIN_RAM_MIB = 4608
MAX_GPU_UTIL = 30
ROOM_LOOK_GAP = 10.0
ROOM_LOOK_MAX_GAP = 60.0
NO_ROOM_WAIT = 10 * 60
# With nothing to find, neither the NAS nor the card needs a look every few seconds.
IDLE_WAIT = 60
OLDER_NAS_WAIT = 60 * 60
ERROR_WAIT = 10 * 60
# This many different songs in a row that end as broken mean that the PC is at fault, not the songs.
MOST_BROKEN = 2
MEMINFO = Path("/proc/meminfo")
_LOG_TAIL = 2000


def _read_gpu() -> tuple[float, float] | None:
    try:
        result = subprocess.run(
            ["nvidia-smi", "--query-gpu=memory.free,utilization.gpu", "--format=csv,noheader,nounits"],
            capture_output=True,
            text=True,
            timeout=5.0,
            check=False,
        )
    except (OSError, subprocess.SubprocessError):
        return None
    if result.returncode != 0:
        return None
    for line in result.stdout.splitlines():
        line = line.strip()
        if not line:
            continue
        fields = [part.strip() for part in line.split(",")]
        if len(fields) != 2:
            return None
        try:
            free_mib = float(fields[0])
            util = float(fields[1])
        except ValueError:
            return None
        if not (math.isfinite(free_mib) and math.isfinite(util)):
            return None
        return free_mib, util
    return None


def _read_ram_mib() -> float | None:
    try:
        text = MEMINFO.read_text(encoding="utf-8")
    except OSError:
        return None
    for line in text.splitlines():
        if line.startswith("MemAvailable:"):
            fields = line.split()
            if len(fields) < 2:
                return None
            try:
                return int(fields[1]) / 1024.0
            except ValueError:
                return None
    return None


def has_room() -> bool:
    """Whether the card and normal memory are free enough to start a section model."""
    gpu = _read_gpu()
    ram_mib = _read_ram_mib()
    if gpu is None or ram_mib is None:
        return False
    vram_mib, util = gpu
    return vram_mib >= MIN_VRAM_MIB and ram_mib >= MIN_RAM_MIB and util < MAX_GPU_UTIL


def _default_command(home: Path, model: str) -> list[str]:
    if model == "drums":
        return [sys.executable, "-m", "stemapp.worker.find_drums"]
    return section_envs.command(home, model)


def _model_device(model: str) -> str:
    if model == "drums":
        return "cpu"
    finder = section_envs.finder_for(model)
    return finder.device if finder is not None else "cuda"


def _model_parts(model: str) -> tuple[str, ...]:
    if model == "drums":
        return ("drums",)
    finder = section_envs.finder_for(model)
    return finder.parts if finder is not None else PARTS


def _model_limits(model: str) -> tuple[int, float]:
    finder = section_envs.finder_for(model)
    if finder is not None and finder.device == "cpu":
        return CPU_LIMIT_MIB, CPU_RUN_LIMIT
    return GPU_LIMIT_MIB, RUN_LIMIT


def _tail(text: str) -> str:
    cleaned = text.strip()
    if len(cleaned) <= _LOG_TAIL:
        return cleaned
    return cleaned[-_LOG_TAIL:]


def _read_result(path: Path) -> tuple[dict[str, Any], float, int]:
    data = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(data, dict):
        raise ValueError("result must be a JSON object")
    raw = data["raw"]
    seconds = data["seconds"]
    peak_mib = data["peakMiB"]
    if not isinstance(raw, dict):
        raise ValueError("raw must be a JSON object")
    if type(seconds) not in (int, float) or not math.isfinite(seconds) or seconds < 0:
        raise ValueError("seconds must be a finite non-negative number")
    if type(peak_mib) is not int or peak_mib < 0:
        raise ValueError("peakMiB must be a non-negative integer")
    return raw, float(seconds), peak_mib


class SectionWork:
    """Claims and runs section tasks one at a time without ever disturbing song splitting."""

    def __init__(
        self,
        address: str,
        key: str,
        home: Path,
        *,
        drain: Path | None = None,
        ready: Callable[[Path], dict[str, str]] = section_envs.ready,
        command: Callable[[Path, str], list[str]] = _default_command,
        install: Callable[[Path, threading.Event], None] = section_envs.install,
        check_room: Callable[[], bool] = has_room,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self.address = address
        self.key = key
        self.home = home
        self.drain = drain
        self._ready = ready
        self._command = command
        self._install = install
        self._check_room = check_room
        self._clock = clock
        self.nas = Nas(address, key)
        self._ask_not_before = 0.0
        self._models_not_before = 0.0
        self._room_first_ok: float | None = None
        self._broken: dict[str, set[str]] = {}
        self._install_stop = threading.Event()
        self._watch_done = threading.Event()
        self._install_thread: threading.Thread | None = None
        self._watch_thread: threading.Thread | None = None

    def start_install(self, stop: threading.Event) -> None:
        """Installs missing model environments and files in the background at low priority."""
        if self._install_thread is not None and self._install_thread.is_alive():
            return
        self._install_stop = threading.Event()
        self._watch_done = threading.Event()

        def run_install() -> None:
            if hasattr(os, "nice"):
                try:
                    os.nice(19)
                except OSError:
                    pass
            try:
                self._install(self.home, self._install_stop)
            except Exception:
                logger.exception("Installing section models failed")

        def watch() -> None:
            while not self._watch_done.is_set():
                if self._closing(stop):
                    self._install_stop.set()
                    return
                self._watch_done.wait(0.1)

        self._install_thread = threading.Thread(target=run_install, name="section-install", daemon=True)
        self._watch_thread = threading.Thread(target=watch, name="section-install-watch", daemon=True)
        self._install_thread.start()
        self._watch_thread.start()

    def close(self) -> None:
        self._install_stop.set()
        self._watch_done.set()
        if self._watch_thread is not None:
            self._watch_thread.join(timeout=2.0)
            self._watch_thread = None
        if self._install_thread is not None:
            self._install_thread.join(timeout=10.0)
            self._install_thread = None
        self.nas.close()

    def run_once(self, stop: threading.Event) -> bool:
        """Claims and runs one section task if idle and due. Never raises into the song loop."""
        try:
            return self._run_once(stop)
        except Exception as error:
            self._ask_not_before = self._clock() + ERROR_WAIT
            self._room_first_ok = None
            logger.warning("Section task failed unexpectedly (%s); trying again in 10 minutes", error)
            return False

    def _closing(self, stop: threading.Event) -> bool:
        return stop.is_set() or (self.drain is not None and self.drain.exists())

    def _offered_models(self, now: float) -> dict[str, str]:
        every = {"drums": DRUMS_VERSION, **self._ready(self.home)}
        working = {name: ver for name, ver in every.items() if len(self._broken.get(name, ())) < MOST_BROKEN}
        models = {name: ver for name, ver in working.items() if _model_device(name) == "cpu"}
        gpu_models = {name: ver for name, ver in working.items() if _model_device(name) != "cpu"}
        if not gpu_models or now < self._models_not_before:
            return models
        if self._room_first_ok is not None and now - self._room_first_ok > ROOM_LOOK_MAX_GAP:
            self._room_first_ok = None
        if self._room_first_ok is None:
            if self._check_room():
                self._room_first_ok = now
            else:
                self._models_not_before = now + NO_ROOM_WAIT
                logger.info("No room on the PC for section models; trying again in 10 minutes")
            return models
        if now - self._room_first_ok < ROOM_LOOK_GAP:
            return models
        self._room_first_ok = None
        if self._check_room():
            models.update(gpu_models)
        else:
            self._models_not_before = now + NO_ROOM_WAIT
            logger.info("No room on the PC for section models; trying again in 10 minutes")
        return models

    def _run_once(self, stop: threading.Event) -> bool:
        if self._closing(stop):
            return False
        now = self._clock()
        if now < self._ask_not_before:
            return False
        models = self._offered_models(now)
        try:
            claim = self.nas.section_claim(models)
        except Rejected as error:
            if error.status in (404, 405):  # 405 because its web app answers every unknown address, but only GET
                self._ask_not_before = self._clock() + OLDER_NAS_WAIT
                self._room_first_ok = None
                logger.info("The NAS doesn't support sections yet; asking again in an hour")
                return False
            raise
        except Offline as error:
            logger.warning("Can't reach the NAS for sections (%s)", error)
            return False
        if claim is None:
            if self._room_first_ok is None:  # otherwise the second look at the card is due in 10 s
                self._ask_not_before = now + IDLE_WAIT
            return False
        return self._run_task(claim, stop)

    def _prepare_audio(
        self, task: str, song_id: str, model: str, pieces: int, beats: list[dict[str, Any]], task_stop: threading.Event
    ) -> Path:
        audio_root = self.home / "audio"
        audio_root.mkdir(parents=True, exist_ok=True)
        for entry in audio_root.iterdir():
            if entry.name != song_id:
                if entry.is_dir():
                    shutil.rmtree(entry, ignore_errors=True)
                else:
                    entry.unlink(missing_ok=True)
        parts_dir = audio_root / song_id
        parts_dir.mkdir(parents=True, exist_ok=True)

        needed = _model_parts(model)
        for part in needed:
            part_dir = parts_dir / part
            part_dir.mkdir(parents=True, exist_ok=True)
            for index in range(pieces):
                if task_stop.is_set():
                    raise Stopped
                target = part_dir / f"{index:04d}.flac"
                if target.is_file():
                    continue
                temp = part_dir / f".{index:04d}.flac.part"
                try:
                    fetched = patiently(
                        lambda p=part, i=index, dst=temp: (self.nas.section_part(task, p, i, dst), True)[1],
                        task_stop,
                        limit=DELIVER_LIMIT,
                    )
                    if fetched is None:
                        temp.unlink(missing_ok=True)
                        if task_stop.is_set():
                            raise Stopped
                        raise Offline("timed out downloading audio piece")
                    temp.replace(target)
                except BaseException:
                    temp.unlink(missing_ok=True)
                    raise

        if task_stop.is_set():
            raise Stopped
        beats_temp = parts_dir / ".beats.json.part"
        try:
            beats_temp.write_text(json.dumps(beats), encoding="utf-8")
            beats_temp.replace(parts_dir / "beats.json")
        except BaseException:
            beats_temp.unlink(missing_ok=True)
            raise
        return parts_dir

    def _run_task(self, claim: dict[str, Any], stop: threading.Event) -> bool:
        task = claim["task"]
        song_id = claim["song"]
        model = claim["model"]
        version = claim["version"]
        pieces = int(claim["pieces"])
        beats = claim.get("beats") or []
        device = _model_device(model)
        limit_mib, run_limit = _model_limits(model)
        logger.info("Finding %s (%s) sections for %s", model, version, song_id)

        task_stop = threading.Event()
        alive_done = threading.Event()
        gone_reason: str | None = None

        def keep_alive() -> None:
            nonlocal gone_reason
            nas = Nas(self.address, self.key)
            try:
                next_ping = time.monotonic() + ALIVE_EVERY
                while not alive_done.is_set():
                    if self._closing(stop):
                        task_stop.set()
                        return
                    now = time.monotonic()
                    if now >= next_ping:
                        next_ping = now + ALIVE_EVERY
                        try:
                            if nas.section_alive(task):
                                task_stop.set()
                                return
                        except Offline as error:
                            logger.warning("Can't reach the NAS for section task %s (%s). Carrying on.", task, error)
                        except Gone as error:
                            gone_reason = error.reason
                            task_stop.set()
                            return
                        except Exception as error:
                            logger.warning("Section keep-alive failed (%s). Carrying on.", error)
                        continue
                    step = min(0.1, max(0.01, next_ping - now))
                    alive_done.wait(step)
            finally:
                nas.close()

        keeper = threading.Thread(target=keep_alive, name=f"section-alive-{song_id}", daemon=True)
        keeper.start()

        out_json = self.home / f"out-{task}.json"
        out_part = out_json.with_name(out_json.name + ".part")
        stderr_detail = ""
        try:
            parts_dir = self._prepare_audio(task, song_id, model, pieces, beats, task_stop)
            models_dir = self.home / "models" / f"{model}-{version}"
            base_cmd = self._command(self.home, model)
            out_json.unlink(missing_ok=True)
            out_part.unlink(missing_ok=True)
            cmd = [*base_cmd, str(parts_dir), str(out_json), str(models_dir), device, str(limit_mib)]
            env = {**os.environ, "OMP_NUM_THREADS": "2"}
            stderr_detail = _run_subprocess(cmd, task_stop, env=env, limit=run_limit, low_priority=True)
        except Stopped:
            alive_done.set()
            keeper.join(timeout=5.0)
            if gone_reason is not None:
                logger.info("Section task %s/%s ended on the NAS (%s)", song_id, model, gone_reason)
                return True
            self._report_stopped(task)
            return True
        except Gone as error:
            alive_done.set()
            keeper.join(timeout=5.0)
            logger.info("Section task %s/%s ended on the NAS (%s)", song_id, model, error.reason)
            return True
        except _TooSlow as error:
            alive_done.set()
            keeper.join(timeout=5.0)
            if error.stderr:
                logger.warning("Section task %s/%s timed out: %s", song_id, model, _tail(error.stderr))
            else:
                logger.warning("Section task %s/%s timed out", song_id, model)
            self._report_failed(task, "slow", stop)
            return True
        except ProcessFailed as error:
            alive_done.set()
            keeper.join(timeout=5.0)
            reason = "memory" if error.returncode == 3 else "broken"
            logger.warning(
                "Section task %s/%s exited with code %d (%s): %s",
                song_id,
                model,
                error.returncode,
                reason,
                _tail(error.stderr),
            )
            if reason == "broken":
                self._note_broken(model, song_id)
            self._report_failed(task, reason, stop)
            return True
        except (DiskError, OSError):
            # A full disk is the PC's fault, so it must not use up the song's tries.
            alive_done.set()
            keeper.join(timeout=5.0)
            self._report_stopped(task)
            raise
        except Offline as error:
            alive_done.set()
            keeper.join(timeout=5.0)
            logger.warning("Section task %s/%s stopped because the NAS stayed away (%s)", song_id, model, error)
            return False
        except BaseException:
            alive_done.set()
            keeper.join(timeout=5.0)
            raise
        else:
            alive_done.set()
            keeper.join(timeout=5.0)
            try:
                raw, seconds, peak_mib = _read_result(out_json)
            except (OSError, ValueError, KeyError, TypeError) as error:
                logger.warning(
                    "Section task %s/%s left unreadable output (%s): %s",
                    song_id,
                    model,
                    error,
                    _tail(stderr_detail),
                )
                self._note_broken(model, song_id)
                self._report_failed(task, "broken", stop)
                return True
            self._broken.pop(model, None)
            self._deliver_done(task, song_id, model, raw, seconds, device, peak_mib, stop)
            return True
        finally:
            out_json.unlink(missing_ok=True)
            out_part.unlink(missing_ok=True)

    def _note_broken(self, model: str, song_id: str) -> None:
        songs = self._broken.setdefault(model, set())
        songs.add(song_id)
        if len(songs) == MOST_BROKEN:
            logger.error("%s fails for one song after the other. Not using it until the worker restarts.", model)

    def _deliver_done(
        self,
        task: str,
        song_id: str,
        model: str,
        raw: dict[str, Any],
        seconds: float,
        device: str,
        peak_mib: int,
        stop: threading.Event,
    ) -> None:
        def send() -> bool:
            if self._closing(stop):
                raise Stopped
            self.nas.section_done(task, raw, seconds, device, peak_mib)
            return True

        try:
            sent = patiently(send, stop, limit=DELIVER_LIMIT)
        except Stopped:
            return
        except Gone as error:
            logger.info("Dropping section result for %s/%s (%s)", song_id, model, error.reason)
            return
        except Rejected as error:
            if error.status == 422:
                logger.warning("NAS refused section result for %s/%s: %s", song_id, model, error)
                self._report_failed(task, "broken", stop)
                return
            raise
        if sent is None:
            logger.warning("Dropping section result for %s/%s after 5 minutes offline", song_id, model)
        else:
            logger.info("Finished %s sections for %s in %.1f s", model, song_id, seconds)

    def _report_stopped(self, task: str) -> None:
        try:
            self.nas.section_stopped(task)
        except (Gone, Offline) as error:
            logger.info("Could not report stopped section task %s (%s)", task, error)

    def _report_failed(self, task: str, reason: str, stop: threading.Event) -> None:
        def send() -> bool:
            if self._closing(stop):
                raise Stopped
            self.nas.section_failed(task, reason)
            return True

        try:
            patiently(send, stop, limit=DELIVER_LIMIT)
        except (Stopped, Gone):
            pass
