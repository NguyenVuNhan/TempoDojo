"""Stable supervisor. Run with Python 3.12 outside all worker environments."""
import json
import logging
import os
import shutil
import subprocess
import sys
import time
from functools import wraps
from logging.handlers import RotatingFileHandler
from pathlib import Path

from deploy import download, incidents
from deploy.release import Release, extract

# The worker's exit codes when the NAS or the models can't be reached, and when the NAS doesn't take its key.
# Neither says anything about the build.
UNREACHABLE = 75
REFUSED = 77
# Starting for the first time may download the models.
ACTIVATION_LIMIT = 1800
# Polls before reporting trouble that often passes, such as GitHub being away or the NAS updating a little later.
PATIENCE = 6
RETRY_EVERY = 30
WAITING_LIMIT = 60
# A build that was being checked this often when the PC went down may be what brought it down.
MOST_ATTEMPTS = 2


class KeyRefused(Exception):
    pass


def reporting(tell):
    """Trouble with reporting, such as a full disk, must never stop the worker."""
    @wraps(tell)
    def safely(*args):
        try:
            tell(*args)
        except Exception:
            logging.exception("Reporting failed")
    return safely


@reporting
def failure(build, phase, cause, rollback, after=1):
    logging.error("Build %s %s failed (%s), rollback %s", build, phase, cause, rollback)
    home = Path(os.environ["STEMAPP_WORK"])
    book = incidents.Book(home / "incidents.json")
    record = book.report("pc", build, phase, cause, rollback, after)
    if record:
        incidents.post(home / "outbox", record)
    book.save()
    deliver()


@reporting
def success():
    home = Path(os.environ["STEMAPP_WORK"])
    book = incidents.Book(home / "incidents.json")
    if book.resolve("pc"):
        incidents.post(home / "outbox", {"host": "pc", "resolved": True})
    book.save()
    deliver()


def deliver():
    """The NAS sends the email. Trouble here must never stop the worker."""
    home = Path(os.environ["STEMAPP_WORK"])
    try:
        if any((home / "outbox").glob("*.json")):
            incidents.send(home / "outbox", os.environ["STEMAPP_NAS"], (home / "report.txt").read_text("utf-8-sig").strip())
    except Exception as error:
        logging.warning("Reporting to the NAS failed (%s)", type(error).__name__)


def lock(path: Path):
    handle = path.open("a+b")
    handle.seek(0)
    try:
        if sys.platform == "win32":
            import msvcrt

            msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl

            fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        handle.close()
        return None
    return handle


def save(path, value):
    temp = path.with_suffix(".tmp")
    with temp.open("w") as file:  # a power cut leaves either the old file or the whole new one
        json.dump(value, file)
        file.flush()
        os.fsync(file.fileno())
    temp.replace(path)


def version(build):
    return Path(os.environ["STEMAPP_WORK"]) / "versions" / str(build)


def stage(release: Release) -> Path:
    home = Path(os.environ["STEMAPP_WORK"])
    target = version(release.build)
    ready = target / "verified.json"
    if ready.exists() and json.loads(ready.read_text()) == release.to_dict():
        return target
    archive = home / "worker.zip"
    download.bundle(release, archive)
    if target.exists():
        shutil.rmtree(target)
    extract(archive, target, release)
    env = dict(os.environ, UV_CACHE_DIR=str(home / "uv-cache"))
    env.pop("UV_PROJECT_ENVIRONMENT", None)
    subprocess.run(["uv", "sync", "--frozen", "--extra", "worker", "--no-dev"],
                   cwd=target, env=env, check=True, timeout=3600)
    save(ready, release.to_dict())
    return target


def command(build):
    return [str(version(build) / ".venv/Scripts/python.exe"), "-I", "-m", "stemapp.worker"]


def probe(build, mode, *args):
    """True or False for the build itself, None if the NAS couldn't be asked."""
    try:
        code = subprocess.run([*command(build), mode, *args], cwd=version(build), timeout=180).returncode
        if code == REFUSED:
            raise KeyRefused
        return None if code == UNREACHABLE else code == 0
    except (OSError, subprocess.TimeoutExpired):
        return False


def start(build, activate=False):
    args = ["--managed"]
    if activate:
        args.append("--activate")
    return subprocess.Popen([*command(build), *args], cwd=version(build))


class Launcher:
    def __init__(self, home):
        self.home = home
        self.pointer = home / "current.json"
        self.drain = home / "drain.json"
        self.blocked = home / "blocked"
        self.child = None
        self.retry_at = 0

    @property
    def current(self):
        return json.loads(self.pointer.read_text()) if self.pointer.exists() else 0

    def select(self, build):
        save(self.pointer, build)

    def running(self):
        if self.child is not None and self.child.poll() is None:
            return True
        # A previous supervisor may have exited while its worker was busy.
        handle = lock(self.home / "worker.lock")
        if handle is None:
            return True
        handle.close()
        return False

    def prepare(self):
        build = self.current
        try:
            release = download.latest(build)
            if release is None:
                if not self.blocked.exists():
                    success()
                return
            build = release.build
            if (self.home / f"quarantine-{build}").exists():
                return
            stage(release)
            accepted = probe(build, "--protocol", *map(str, release.protocol))
            if accepted is None:
                logging.warning("The NAS can't be reached, so build %s waits", build)
                return
            if not accepted:
                failure(build, "protocol", "NAS handshake failed", "unnecessary", PATIENCE)
                return
            # Also serves as the recovery journal until the check and rollback complete.
            save(self.drain, [self.current, build])
        except KeyRefused:
            failure(build, "key", "The NAS refused the worker key", "unnecessary", PATIENCE)
        except Exception as error:
            after = PATIENCE if isinstance(error, download.Unavailable) else 1
            failure(build, "stage", type(error).__name__, "unnecessary", after)

    def activate(self, build):
        """Keep the drain in place until even model setup and initialization succeeded."""
        ready = self.home / "ready"
        ready.unlink(missing_ok=True)
        try:
            self.child = start(build, activate=True)
        except OSError:
            return False
        deadline = time.monotonic() + ACTIVATION_LIMIT
        while (code := self.child.poll()) is None:
            if ready.exists():
                return True
            if time.monotonic() >= deadline:
                self.child.kill()
                self.child.wait()
                self.child = None
                return False
            time.sleep(0.25)
        return None if code == UNREACHABLE else False

    def check(self, build):
        try:
            return probe(build, "--check")
        except KeyRefused:
            return None

    def verify(self, build):
        """None if something else is in the way. Then the switch stays pending."""
        return self.check(build) and self.activate(build)

    def attempts(self, build):
        """How often this build was being checked when the PC went down."""
        path = self.home / "attempts.json"
        try:
            tried, times = json.loads(path.read_text())
        except (OSError, ValueError):
            return 0
        return times if tried == build else 0

    def prune(self, *keep):
        """Each version has gigabytes of packages of its own."""
        for old in (self.home / "versions").glob("*"):
            if old.name not in map(str, keep):
                shutil.rmtree(old, ignore_errors=True)

    def switch(self):
        prior, build = json.loads(self.drain.read_text())
        quarantine = self.home / f"quarantine-{build}"
        attempts, marker = self.attempts(build), self.home / "attempts.json"
        if attempts >= MOST_ATTEMPTS:
            quarantine.touch()
        if not quarantine.exists():
            save(marker, [build, attempts + 1])
            self.select(build)
            verified = self.verify(build)
            marker.unlink()
            if verified is None:
                self.select(prior)
                if prior and self.child is not None and self.child.poll() == UNREACHABLE:
                    # Only this build lacks its models, so the one before goes on until the next poll.
                    self.drain.unlink()
                    failure(build, "models", "Downloading the models failed", "restored", PATIENCE)
                return
            if verified:
                self.blocked.unlink(missing_ok=True)
                self.drain.unlink()
                success()
                self.prune(prior, build)
                return
            quarantine.touch()
        self.select(prior)
        restored = self.verify(prior) if prior else False
        if restored is None:
            return
        if not restored:
            self.blocked.touch()
            logging.error("The PC needs updating")
        else:
            self.blocked.unlink(missing_ok=True)
        self.drain.unlink()
        marker.unlink(missing_ok=True)
        failure(build, "check", "Worker check failed", "restored" if restored else "failed")

    def tick(self, poll):
        pending = self.home / "active.json"
        if pending.exists() and self.current and not self.running():
            self.child = start(self.current)
        if poll:
            deliver()
        if poll and not self.drain.exists() and not (self.home / "paused").exists():
            self.prepare()
        if self.running() or pending.exists():
            return
        if self.drain.exists():
            if time.monotonic() < self.retry_at:
                return
            self.switch()
            if self.drain.exists():
                self.retry_at = time.monotonic() + RETRY_EVERY
                failure(self.current, "waiting", "The NAS or the models can't be reached, or the key was refused",
                        "unnecessary", WAITING_LIMIT)
                return
        elif self.blocked.exists() and poll and self.current and self.check(self.current):
            self.blocked.unlink()
        if self.current and not self.blocked.exists() and not self.running():
            self.child = start(self.current)


def main():
    default = Path(os.environ.get("LOCALAPPDATA", Path.home())) / "stemapp-worker"
    home = Path(os.environ.setdefault("STEMAPP_WORK", str(default)))
    home.mkdir(parents=True, exist_ok=True)
    if (home / "nas.txt").exists():
        os.environ["STEMAPP_NAS"] = (home / "nas.txt").read_text(encoding="utf-8-sig").strip()
    os.environ.setdefault("STEMAPP_GITHUB_TOKEN_FILE", str(home / "github.txt"))
    logging.basicConfig(level=logging.INFO, handlers=[
        RotatingFileHandler(home / "launcher.log", maxBytes=2_000_000, backupCount=3)
    ])
    guard = lock(home / "launcher.lock")
    if guard is None:
        return
    with guard:
        launcher = Launcher(home)
        next_poll = 0
        while True:
            now = time.monotonic()
            poll = now >= next_poll
            if poll:
                next_poll = now + 300
            try:
                launcher.tick(poll)
            except Exception:
                logging.exception("Something unexpected went wrong. Trying again in a minute.")
                time.sleep(58)
            time.sleep(2)


if __name__ == "__main__":
    main()
