"""Asks the NAS for songs, processes them and delivers the results, through crashes and lost connections."""

import hashlib
import json
import logging
import os
import shutil
import threading
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from stemapp.worker.client import DiskError, Gone, Missing, Nas, NasFull, Offline, Refused, Rejected, patiently
from stemapp.shared import SAMPLE_RATE
from stemapp.worker.audio import UnreadableAudio, decode_to_wav
from stemapp.worker.fingerprint import fingerprint, same, shift
from stemapp.worker.process import Failed, RunBeats, RunSplit, Same, Stopped, make_result
from stemapp.worker.sections import SectionWork
from stemapp.worker.video import PrepareVideo, prepare_video
from stemapp.worker.youtube import RunFetch

logger = logging.getLogger(__name__)

ASK_EVERY = 5
ASK_AGAIN_AFTER_REFUSAL = 60
REPORT_EVERY = 10
# A song that stops the whole PC this often is given up, like the NAS does for a worker that asks again.
MOST_STOPS = 3
# Written last, so a result without it is known to be unfinished.
_MARKER = "result.json"


def _save(path: Path, value: Any) -> None:
    """A power cut leaves either the old file or the whole new one."""
    fresh = path.with_name(f"{path.name}.new")
    with fresh.open("w", encoding="utf-8") as file:
        json.dump(value, file)
        file.flush()
        os.fsync(file.fileno())
    fresh.replace(path)


@dataclass
class Worker:
    address: str
    key: str
    work_dir: Path
    split: RunSplit
    beats: RunBeats
    fetch: RunFetch
    prepare_video: PrepareVideo = prepare_video
    stop: threading.Event = field(default_factory=threading.Event)
    managed: bool = False
    sections: SectionWork | None = None

    def __post_init__(self) -> None:
        self.work_dir.mkdir(parents=True, exist_ok=True)
        self.nas = Nas(self.address, self.key)
        self.active = self.work_dir.parent / "active.json"
        self.drain = self.work_dir.parent / "drain.json"
        if self.sections is not None and self.managed and self.sections.drain is None:
            self.sections.drain = self.drain

    def run(self) -> int:
        logger.info("Asking %s for songs", self.address)
        if self.sections is not None:
            self.sections.start_install(self.stop)
        try:
            while not self.stop.is_set():
                if self.managed and self.drain.exists() and not self.active.exists():
                    return 42
                wait: float = ASK_EVERY
                try:
                    if self.run_once():
                        wait = 0
                except Refused as error:
                    logger.error("The NAS refused this worker: %s", error)
                    wait = ASK_AGAIN_AFTER_REFUSAL
                except Exception:
                    logger.exception("Something unexpected went wrong")
                    wait = ASK_AGAIN_AFTER_REFUSAL
                self.stop.wait(wait)
            return 0
        finally:
            if self.sections is not None:
                self.sections.close()

    def run_once(self) -> bool:
        """Returns whether there was a song to work on."""
        have = self._undelivered()
        resuming = self.managed and self.active.exists()
        if resuming:
            claim = json.loads(self.active.read_text())
            claim["stops"] = claim.get("stops", 0) + 1
            _save(self.active, claim)
        else:
            def ask():
                if self.managed and self.drain.exists():
                    raise Stopped
                return self.nas.claim(have)

            try:
                claim = patiently(ask, self.stop)
            except Stopped:
                return False
            if self.managed and claim is not None:
                _save(self.active, claim)
        if have is not None and (claim is None or claim["song"] != have):
            if self.stop.is_set():
                return False
            logger.info("The NAS no longer needs the result for %s", have)
            shutil.rmtree(self.work_dir / have, ignore_errors=True)
        if claim is None:
            if self.sections is not None and not (self.managed and self.drain.exists()) and not self.stop.is_set():
                return self.sections.run_once(self.stop)
            return False
        folder = self.work_dir / claim["song"]
        try:
            if claim["song"] != have:
                if claim.get("stops", 0) >= MOST_STOPS:
                    logger.error("Giving up on %s, as the PC stopped %d times", claim["song"], claim["stops"])
                    raise Failed("split")
                logger.info("Working on %s", claim["song"])
                self._process(claim, folder)
            if resuming and have == claim["song"]:
                # Finish is idempotent even after completion. A files query on a
                # completed lease would instead return "lost".
                result = json.loads((folder / _MARKER).read_text())
                try:
                    patiently(lambda: self.nas.finish(claim["job"], result["frames"], result["files"]), self.stop)
                except Missing:
                    self._deliver(claim["job"], folder)
                else:
                    if not self.stop.is_set():
                        shutil.rmtree(folder, ignore_errors=True)
            else:
                self._deliver(claim["job"], folder)
        except Gone as gone:
            if gone.reason == "deleted":
                logger.info("Song %s was deleted", claim["song"])
                shutil.rmtree(folder, ignore_errors=True)
            # Otherwise the NAS gave up waiting: the next request offers it the result.
        except Same as found:
            logger.info("%s is the same recording as %s", claim["song"], found.song)
            self._end_early(folder, lambda: self.nas.same(claim["job"], found.song, found.shift))
        except Failed as failed:
            self._give_up(claim["job"], folder, failed.reason)
        except NasFull:
            self._give_up(claim["job"], folder, "nas_disk")
        except DiskError:
            self._give_up(claim["job"], folder, "disk")
        except (Rejected, FileNotFoundError):
            logger.exception("The result for %s is no good", claim["song"])
            self._give_up(claim["job"], folder, "split")
        except Stopped:
            return True
        except Refused:
            if resuming:  # nothing to do with the song
                _save(self.active, {**claim, "stops": claim["stops"] - 1})
            raise
        if self.managed and not self.stop.is_set():
            self.active.unlink(missing_ok=True)
        return True

    def _give_up(self, job: str, folder: Path, reason: str) -> None:
        self._end_early(folder, lambda: self.nas.fail(job, reason))

    def _end_early(self, folder: Path, tell: Callable[[], None]) -> None:
        try:
            patiently(tell, self.stop)
        except Gone:
            pass
        shutil.rmtree(folder, ignore_errors=True)

    def _undelivered(self) -> str | None:
        """A finished result still on disk. Clears away unfinished ones."""
        finished = None
        for folder in sorted(self.work_dir.iterdir()):
            if folder.is_dir():
                if (folder / _MARKER).is_file():
                    if finished is None:
                        finished = folder.name
                else:
                    shutil.rmtree(folder, ignore_errors=True)
        return finished

    def _look_for_same(self, job: str, song: str, wav: Path, folder: Path, stop: threading.Event) -> None:
        """Raises Same if this recording is already there. Any trouble here only means it is split again."""
        try:
            mine = fingerprint(wav)
            self.nas.save_print(job, song, mine)
            for other in self.nas.alike(job, wav.stat().st_size / (4 * SAMPLE_RATE)):
                if stop.is_set():
                    return
                theirs = other["print"]
                if theirs is None:
                    theirs = self._print_of(job, other["song"], folder)
                if mine and theirs and same(mine, theirs):
                    raise Same(other["song"], shift(mine, theirs))
        except Same:
            raise
        except Exception as error:
            logger.warning("Couldn't check whether this song is already there (%s)", error)

    def _print_of(self, job: str, song: str, folder: Path) -> str:
        """For songs from before prints were kept. Done once for each."""
        source, wav = folder / "other", folder / "other.wav"
        try:
            self.nas.download_song(job, song, source)
            decode_to_wav(source, wav)
            text = fingerprint(wav)
        except (Rejected, UnreadableAudio) as error:
            logger.warning("Can't compare with %s (%s)", song, error)
            return ""
        finally:
            source.unlink(missing_ok=True)
            wav.unlink(missing_ok=True)
        self.nas.save_print(job, song, text)
        return text

    def _process(self, claim: dict[str, Any], folder: Path) -> None:
        job = claim["job"]
        shutil.rmtree(folder, ignore_errors=True)
        folder.mkdir()
        video = claim.get("youtube")
        if not video:
            # Only the ending matters: it helps recognise the file type.
            source = folder / f"source{Path(claim['source']).suffix}"
            patiently(lambda: self.nas.download(job, source), self.stop)
            if self.stop.is_set():
                raise Stopped

        stop = threading.Event()
        doing = ("downloading" if video else "splitting", 0)
        deleted = finished = False

        def report() -> None:
            nonlocal deleted
            nas = Nas(self.address, self.key)
            heard = True
            while not finished:
                if self.stop.is_set():
                    stop.set()
                    break
                if heard:
                    try:
                        status, percent = doing
                        nas.progress(job, percent, status)
                    except Offline as error:
                        logger.warning("Can't reach the NAS (%s). Carrying on.", error)
                    except Gone as gone:
                        deleted = gone.reason == "deleted"
                        if deleted:
                            stop.set()
                        heard = False
                    except Exception:
                        logger.exception("Reporting progress failed")
                wake.wait(REPORT_EVERY)
                wake.clear()
            nas.close()

        def on_progress(value: int) -> None:
            nonlocal doing
            status, percent = doing
            doing = (status, max(percent, value))

        wake = threading.Event()
        reporter = threading.Thread(target=report, daemon=True)
        reporter.start()
        watcher = threading.Thread(target=lambda: (self.stop.wait(), stop.set()), daemon=True)
        watcher.start()
        try:
            if video:
                (folder / "download").mkdir()
                source, about = self.fetch(video, folder / "download", on_progress, stop, claim["video"])
                patiently(lambda: self.nas.downloaded(job, about), stop)
                doing = ("splitting", 0)

            def before_split(wav: Path) -> None:
                if not claim["anyway"]:
                    self._look_for_same(job, claim["song"], wav, folder, stop)
                if claim["video"]:  # before the slow part, as it can fail
                    self.prepare_video(source, folder / "result" / "video.mp4", stop)

            frames = make_result(source, folder / "result", self.split, self.beats, on_progress, stop, before_split)
        except Stopped:
            raise (Gone("deleted") if deleted else Stopped()) from None
        finally:
            finished = True
            wake.set()
            reporter.join(timeout=35)
        source.unlink()
        files = {
            path.relative_to(folder / "result").as_posix(): hashlib.sha256(path.read_bytes()).hexdigest()
            for path in (folder / "result").rglob("*")
            if path.is_file()
        }
        _save(folder / _MARKER, {"frames": frames, "files": files})

    def _deliver(self, job: str, folder: Path) -> None:
        result = json.loads((folder / _MARKER).read_text())
        files: dict[str, str] = result["files"]
        there = patiently(lambda: self.nas.received(job), self.stop) or {}
        waiting = sorted(path for path, digest in files.items() if there.get(path) != digest)
        for _ in range(3):
            for path in waiting:
                content = (folder / "result" / path).read_bytes()
                patiently(lambda: self.nas.put(job, path, content, files[path]), self.stop)
                if self.stop.is_set():
                    raise Stopped
            try:
                patiently(lambda: self.nas.finish(job, result["frames"], files), self.stop)
                break
            except Missing as missing:
                waiting = missing.paths
        else:
            raise Failed("split")
        if not self.stop.is_set():
            logger.info("Delivered %s", folder.name)
            shutil.rmtree(folder, ignore_errors=True)
