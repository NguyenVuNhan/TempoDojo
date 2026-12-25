"""Run from DSM Task Scheduler with python -m deploy.dsm.update."""
from __future__ import annotations

import argparse
import json
import os
import shutil
import sqlite3
import subprocess
import time
import traceback
from contextlib import closing, suppress
from datetime import datetime
from pathlib import Path

from deploy import download, incidents
from deploy.dsm import proxy, state
from deploy.release import IMAGE, Release


# The same as LEGACY_PROTOCOL in stemapp.nas.db, which this host script cannot import.
LEGACY_PROTOCOL = 3
# Polls before reporting trouble that often passes, such as GitHub being away.
PATIENCE = 6
# A build that was being started this often when the NAS went down may be what brought it down.
MOST_INTERRUPTIONS = 2
# Remembers what was reported when the volume is full. In memory, so gone after a restart.
FALLBACK = Path("/run/stemapp-incidents.json")


class DeployFailure(RuntimeError):
    def __init__(self, build, phase, cause, rollback):
        self.build, self.phase, self.rollback = build, phase, rollback
        self.cause = _reason(cause)
        self.passing = phase == "pull" and isinstance(cause, (subprocess.SubprocessError, OSError))
        super().__init__(f"Build {build} failed during {phase}: {self.cause}. Rollback: {rollback}")


def _reason(error):
    """Our own messages are safe to email. Those of other programs only go in the log."""
    if isinstance(error, (RuntimeError, ValueError)) and str(error):
        return incidents.clean(error)
    if isinstance(error, subprocess.CalledProcessError):
        return f"Docker exited with code {error.returncode}"
    return type(error).__name__


def _docker(*args):
    return subprocess.check_output(["docker", *args], text=True, stderr=subprocess.PIPE, timeout=600).strip()


def _ram():
    for line in Path("/proc/meminfo").read_text().splitlines():
        if line.startswith("MemAvailable:"):
            return int(line.split()[1]) * 1024
    raise RuntimeError("Cannot measure available memory")


def _preflight(data: Path, release: Release, active, rollback: bool = False):
    peak, image = (int(os.environ[key]) * 2**20 for key in ("STEMAPP_PEAK_MB", "STEMAPP_IMAGE_MB"))
    if min(peak, image) <= 0 or _ram() < peak:
        raise RuntimeError("Insufficient memory for overlap")
    path = data / "app.db"
    reserve = 2 * (path.stat().st_size if path.exists() else 0) + 512 * 2**20
    storage = Path(_docker("info", "--format", "{{.DockerRootDir}}"))
    if (shutil.disk_usage(storage).free < image
            or shutil.disk_usage(data).free < reserve + (image if storage.stat().st_dev == data.stat().st_dev else 0)):
        raise RuntimeError("Insufficient space for deployment and backup")
    version = 0
    protocols = set()
    if path.exists():
        with closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)) as db:
            version = db.execute("PRAGMA user_version").fetchone()[0]
            tables = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
            if "job_protocol" in tables:
                protocols.update(r[0] for r in db.execute(
                    "SELECT DISTINCT COALESCE(p.protocol,?) FROM jobs j "
                    "LEFT JOIN job_protocol p ON j.id=p.job WHERE j.active=1", (LEGACY_PROTOCOL,)))
            elif "jobs" in tables and db.execute("SELECT 1 FROM jobs WHERE active=1").fetchone():
                protocols.add(LEGACY_PROTOCOL)
    if not release.schema[0] <= version <= release.schema[1]:
        raise RuntimeError("Incompatible current schema")
    if active:
        if not active["schema"][0] <= release.target_schema <= active["schema"][1]:
            raise RuntimeError("Expansion would break rollback")
        # Include protocols a racing claim could acquire during overlap. Going back can't wait for that: a newer worker
        # that the old version doesn't know waits until the PC goes back too.
        if not rollback:
            protocols.update(active["protocol"])
    if any(not release.protocol[0] <= p <= release.protocol[1] for p in protocols):
        raise RuntimeError("Incompatible worker lease")


def _ready(slot):
    try:
        return json.loads(proxy._get(f"http://stem-{slot}:8420/internal/ready"))
    except (subprocess.SubprocessError, ValueError):
        return None


def _wait(check, message, timeout=60):
    deadline = time.monotonic() + timeout
    while not (result := check()):
        if time.monotonic() >= deadline:
            raise RuntimeError(message)
        time.sleep(2)
    return result


def _configure(item):
    name = item["slot"].upper()
    os.environ[name + "_IMAGE"] = item["image"]
    os.environ[name + "_BUILD"] = str(item["build"])


def _matches(item, result):
    return bool(result and result.get("build") == item["build"]
                and result.get("protocol") == item["protocol"]
                and item["schema"][0] <= result["schema"] <= item["schema"][1])


def _serving(item):
    live = proxy.routed()
    return (proxy.route() == item["slot"] and _matches(item, live)
            and live["slot"] == item["slot"] and live["coordinator"] is True)


def _running(slot):
    return bool(proxy._compose("ps", "-q", "--status", "running", "stem-" + slot))


def _retire(slot, exposed=True):
    if exposed and _running(slot):
        _wait(lambda: proxy.drained(slot), "Retired slot still draining", 600)
    proxy._compose("rm", "-sf", "stem-" + slot)


def _restore(active, control):
    if not active:
        proxy.close()
        state.write(control, "closed", 0o644)
        return
    slot = active["slot"]
    _configure(active)
    running = _running(slot)
    if running:
        ready = _wait(lambda: _ready(slot), "Last verified build unavailable")
        if type(ready.get("build")) is int and ready["build"] != active["build"]:
            # A confirmed wrong build may still have in-flight requests.
            if proxy.route() == slot or (proxy.routed() or {}).get("slot") == slot:
                proxy.close()
            if control.exists() and control.read_text("ascii").strip() == slot:
                state.write(control, "closed", 0o644)
            _retire(slot)
            running = False
    if not running:
        proxy._compose("up", "-d", "--no-deps", "stem-" + slot)
    _wait(lambda: _matches(active, _ready(slot)), "Last verified build unavailable")
    if not _serving(active):
        proxy.switch(slot, active["build"])
    if not control.exists() or control.read_text("ascii").strip() != slot:
        state.write(control, slot, 0o644)
    _wait(lambda: _serving(active), "Failed to restore coordinator")


def _recover(journal, control):
    active = journal["active"]
    _restore(active, control)
    candidate = journal["candidate"]
    if candidate:
        _retire(candidate["slot"], journal["phase"] not in ("pull", "migrate", "start"))
    elif active:
        other = "green" if active["slot"] == "blue" else "blue"
        if journal["phase"] == "drain" or _running(other):
            _retire(other)
    elif any(_running(slot) for slot in proxy.SLOTS):
        raise RuntimeError("Untracked containers without a verified journal")
    journal.update(candidate=None, phase="idle")


def _local(image):
    try:
        return image in json.loads(_docker("image", "inspect", "--format", "{{json .RepoDigests}}", image))
    except subprocess.CalledProcessError:
        return False


def _prune(*keep):
    """Every build leaves an image behind. The last two are for going back."""
    wanted = {item["image"] for item in keep if item}
    with suppress(subprocess.SubprocessError, OSError):
        for name in _docker("image", "ls", "--digests", "--format", "{{.Repository}}@{{.Digest}}", IMAGE).splitlines():
            if name.startswith(IMAGE + "@sha256:") and name not in wanted:
                with suppress(subprocess.SubprocessError):
                    _docker("image", "rm", name)


def _interrupted(journal, candidate, phase):
    """Whether this build was cut off once too often."""
    build = candidate["build"]
    if phase == "pull" or build in journal["quarantined"]:
        return False
    times = journal.setdefault("interrupted", {})
    times[str(build)] = times.get(str(build), 0) + 1
    if times[str(build)] < MOST_INTERRUPTIONS:
        return False
    journal["quarantined"].append(build)
    return True


def _activate(root, journal, control):
    item = journal["candidate"]
    slot = item["slot"]
    service = "stem-" + slot
    _configure(item)

    def phase(name):
        journal["phase"] = name
        state.save(root, journal)

    phase("pull")
    if not _local(item["image"]):  # going back must work without the internet
        _docker("pull", "--platform", "linux/amd64", item["image"])
        if not _local(item["image"]):
            raise RuntimeError("Image digest mismatch")
    phase("migrate")
    proxy._compose("run", "--rm", "--no-deps", "-T", service, "python", "-m",
                   "stemapp.nas.deployment", "migrate")
    phase("start")
    proxy._compose("up", "-d", "--no-deps", service)

    def standby():
        ready = _ready(slot)
        return (_matches(item, ready) and ready["schema"] == item["target_schema"]
                and ready["coordinator"] is False)

    _wait(standby, "Standby readiness failed")
    phase("switch")
    proxy.switch(slot, item["build"])
    phase("transfer")
    state.write(control, slot, 0o644)

    def leader():
        prior = journal["active"]
        old = _ready(prior["slot"]) if prior else None
        return _serving(item) and (not prior or (_matches(prior, old) and old["coordinator"] is False))

    _wait(leader, "Coordinator handoff failed")
    phase("observe")
    deadline = time.monotonic() + 60
    while time.monotonic() < deadline:
        time.sleep(2)
        if not leader():
            raise RuntimeError("Unhealthy after activation")


def _go_back(journal):
    active, previous = journal["active"], journal["previous"]
    if not active or not previous or active["build"] == previous["build"]:
        raise ValueError("There is no earlier version to go back to")
    return Release.from_dict({name: value for name, value in previous.items() if name != "slot"})


def reconcile(retry: int | None = None, rollback: bool = False) -> None:
    paths = {}
    for key in ("DATA", "CONTROL", "ROUTE", "STATE"):
        name = "STEMAPP_" + key
        paths[key] = Path(os.environ[name]).resolve()
        os.environ[name] = str(paths[key])
    data, control, root = paths["DATA"], paths["CONTROL"] / "coordinator", paths["STATE"]
    if any(data in (path, *path.parents) for path in (root, control.parent, paths["ROUTE"])):
        raise ValueError("Deployment files must be outside application storage")
    os.environ.setdefault("COMPOSE_PROJECT_NAME", "stemapp")
    root.mkdir(mode=0o700, parents=True, exist_ok=True)
    with state.lock(root) as acquired:
        if not acquired:
            return
        journal = state.load(root)
        proxy.bootstrap()
        phase, candidate = journal["phase"], journal["candidate"]
        _recover(journal, control)
        if phase != "idle":
            suspect = candidate and _interrupted(journal, candidate, phase)
            state.save(root, journal)
            if suspect:
                raise DeployFailure(candidate["build"], phase, RuntimeError("The NAS stopped while starting it, twice"),
                                    "restored")
        active = journal["active"]
        installed = active["build"] if active else 0
        if retry in journal["quarantined"]:
            journal["quarantined"].remove(retry)
            journal.get("interrupted", {}).pop(str(retry), None)
            state.save(root, journal)
        if rollback:
            release = _go_back(journal)
        else:
            release = download.latest(max([installed, *journal["quarantined"]]))
        if release is None:
            return
        try:
            _preflight(data, release, active, rollback)
        except Exception as exc:
            raise DeployFailure(release.build, "preflight", exc, "unnecessary") from exc
        slot = "green" if active and active["slot"] == "blue" else "blue"
        journal["candidate"] = dict(release.to_dict(), slot=slot)
        try:
            _activate(root, journal, control)
            # Keep the old active record for rollback until promotion is durable.
            promoted = dict(journal, previous=active, active=journal["candidate"], candidate=None, phase="drain",
                            interrupted={})
            if rollback:
                promoted["quarantined"] = [*journal["quarantined"], active["build"]]
            state.save(root, promoted)
        except Exception as exc:
            phase = journal["phase"]
            if phase != "pull" or not isinstance(exc, (subprocess.SubprocessError, OSError)):
                journal["quarantined"].append(release.build)
            # A full journal volume must not prevent restoring traffic and ownership.
            with suppress(OSError):
                state.save(root, journal)
            try:
                _recover(journal, control)
            except Exception as trouble:
                raise DeployFailure(release.build, phase, exc, "failed") from trouble
            try:
                state.save(root, journal)
            except OSError as error:
                raise DeployFailure(release.build, phase, exc, "restored") from error
            raise DeployFailure(release.build, phase, exc, "restored") from exc
        if active:
            _retire(active["slot"])
        promoted.update(phase="idle")
        state.save(root, promoted)
        _prune(promoted["active"], promoted["previous"])


def _log(root, error):
    path = root / "update.log"
    if path.exists() and path.stat().st_size > 1_000_000:
        os.replace(path, root / "update.old.log")
    with path.open("a", encoding="utf-8") as file:
        file.write(f"{datetime.now():%Y-%m-%d %H:%M:%S} " + "".join(traceback.format_exception(type(error), error, error.__traceback__)))
        while error:
            if getattr(error, "stderr", None):
                file.write(f"{error.stderr}\n")
            error = error.__cause__ or error.__context__


def _describe(error, root):
    if isinstance(error, DeployFailure):
        return (error.build, error.phase, error.cause, error.rollback), PATIENCE if error.passing else 1
    build, phase = 0, "poll"
    with suppress(OSError, ValueError):
        journal = state.load(root)
        build = (journal["candidate"] or journal["active"] or {}).get("build", 0)
        phase = journal["phase"] if journal["phase"] != "idle" else "poll"
    after = PATIENCE if isinstance(error, download.Unavailable) else 1
    return (build, phase, _reason(error), "unnecessary" if phase in ("poll", "drain") else "failed"), after


def run(retry: int | None = None, rollback: bool = False) -> int:
    """Silent unless something new went wrong. DSM emails what is printed when the result isn't 0."""
    root = Path(os.environ["STEMAPP_STATE"]).resolve()
    root.mkdir(mode=0o700, parents=True, exist_ok=True)
    asked = rollback or retry is not None  # someone is waiting for an answer
    with state.lock(root, "poll.lock") as acquired:
        if not acquired:
            if asked:
                print("An update is running. Try again when it is done.")
            return int(asked)
        book = incidents.Book(root / "incidents.json", FALLBACK)
        news, failed = [], None
        try:
            reconcile(retry, rollback)
        except Exception as error:
            with suppress(OSError):
                _log(root, error)
            failed = error
            details, after = _describe(error, root)
            news.append(book.report("nas", *details, after=after))
        else:
            book.resolve("nas")
        with incidents.inbox(Path(os.environ["STEMAPP_DATA"]) / "incidents") as inbox:
            news = [record for record in (*news, *incidents.collect(inbox, book)) if record]
            for record in news:
                print(incidents.summary(record), flush=True)
            # Only now, so that a power cut leads to a second email instead of none.
            if book.save():
                inbox.empty()
        if asked:
            build = (state.load(root)["active"] or {}).get("build", "none")
            print(f"{'That did not work: ' + _reason(failed) + '. ' if failed else ''}Active build: {build}.")
            return int(failed is not None)
        return int(bool(news))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    choice = parser.add_mutually_exclusive_group()
    choice.add_argument("--retry", type=int, metavar="BUILD", help="try a build again that failed before")
    choice.add_argument("--rollback", action="store_true", help="return to the version before, and skip this one")
    args = parser.parse_args()
    raise SystemExit(run(args.retry, args.rollback))
