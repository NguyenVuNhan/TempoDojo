"""Use disposable host state and simulate Docker, the clock and GitHub."""
import json
import sqlite3
import subprocess
from dataclasses import replace
from pathlib import Path
from types import SimpleNamespace
from urllib.request import Request

import pytest

from deploy.release import REPOSITORY, Release

FIRST = Release.from_dict(json.loads((Path(__file__).parent / "fixtures/release.json").read_text()))
NEXT = replace(FIRST, build=13, image=FIRST.image.replace("b" * 64, "d" * 64))


def test_pages_and_asset_redirect(monkeypatch):
    from deploy import download

    def row(item):
        return dict(tag_name=f"main-{item.build}", target_commitish=item.commit, draft=False,
                    prerelease=False, assets=[dict(name=name, id=item.build+i, state="uploaded")
                                               for i, name in enumerate(["release.json", "worker.zip"])])

    def api(path, **kwargs):
        if not path:
            return dict(private=False, full_name=REPOSITORY)
        if "page=1&" in path:
            return [row(FIRST)] + [dict(row(NEXT), draft=True)] * 99
        if "page=2&" in path:
            return [row(NEXT)]
        return {"/releases/assets/12": FIRST, "/releases/assets/13": NEXT}[path].to_dict()

    monkeypatch.setattr(download, "_json", api)
    assert download.latest(0) == NEXT
    assert download.latest(13) is None
    request = Request("https://api.github.com/test", headers={"Authorization": "Bearer secret"})
    redirected = download.Redirect().redirect_request(request, None, 302, "", {}, "https://cdn.test/signed")
    assert not redirected.has_header("Authorization")


@pytest.mark.parametrize("name", ["NguyenVuNhan/practice-player", "someone/TempoDojo", None])
def test_another_repository_is_refused(monkeypatch, name):
    from deploy import download

    monkeypatch.setattr(download, "_json", lambda path, **kwargs: {"full_name": name, "private": True})
    with pytest.raises(RuntimeError, match="Unexpected release repository"):
        download.latest(0)


@pytest.fixture
def host(tmp_path, monkeypatch):
    from deploy.dsm import update as u

    for key in ("COMPOSE_PROJECT_NAME", "BLUE_IMAGE", "GREEN_IMAGE", "BLUE_BUILD", "GREEN_BUILD"):
        monkeypatch.delenv(key, raising=False)
        monkeypatch.setenv(key, "fixture")
    for key in ("STATE", "DATA", "CONTROL", "ROUTE"):
        path = tmp_path / key
        path.mkdir()
        monkeypatch.setenv("STEMAPP_" + key, str(path))
    for key in ("PEAK_MB", "IMAGE_MB"):
        monkeypatch.setenv("STEMAPP_" + key, "100")
    h = SimpleNamespace(poll=u.reconcile, now=0, release=FIRST, slots={}, route=None, broken=set(),
                        blocked=False, failures=set(), control=tmp_path / "CONTROL" / "coordinator",
                        data=tmp_path / "DATA", root=tmp_path / "STATE", ram=500, disk=1000,
                        migrations=0, digest=True, protocols={})
    h.journal = lambda: json.loads((h.root / "journal.json").read_text())

    def compose(*args):
        import os

        slot = args[-1].replace("stem-", "")
        if args[0] == "run":
            assert args[-4:] == ("python", "-m", "stemapp.nas.deployment", "migrate")
            h.migrations += 1
        elif args[0] == "ps":
            return slot if slot in h.slots else ""
        elif args[0] == "up":
            h.slots[slot] = int(os.environ[slot.upper() + "_BUILD"])
        elif args[0] == "rm":
            assert slot != h.route
            h.slots.pop(slot, None)
        else:
            raise AssertionError(args)
        return ""

    def ready(slot):
        if slot not in h.slots or slot in h.broken:
            return None
        return dict(build=h.slots[slot], schema=1, protocol=h.protocols.get(h.slots[slot], [1, 1]),
                    coordinator=h.control.exists() and h.control.read_text().strip() == slot)

    def switch(slot, build):
        h.route = slot
        if slot in h.failures:
            raise RuntimeError("reload failed")

    monkeypatch.setattr(u, "time", SimpleNamespace(monotonic=lambda: h.now,
                                                  sleep=lambda n: setattr(h, "now", h.now+n)))
    monkeypatch.setattr(u.download, "latest", lambda n: h.release if h.release.build > n else None)
    monkeypatch.setattr(u, "_ram", lambda: h.ram * 2**20)
    def docker(*args):
        if args[0] == "info":
            return str(tmp_path)
        return json.dumps([h.release.image] if h.digest else [])

    monkeypatch.setattr(u, "_docker", docker)
    monkeypatch.setattr(u.shutil, "disk_usage", lambda p: SimpleNamespace(free=h.disk * 2**20))
    monkeypatch.setattr(u, "_ready", ready)
    monkeypatch.setattr(u.proxy, "_compose", compose)
    monkeypatch.setattr(u.proxy, "bootstrap", lambda: None)
    monkeypatch.setattr(u.proxy, "route", lambda: h.route)
    monkeypatch.setattr(u.proxy, "routed", lambda: dict(ready(h.route), slot=h.route) if ready(h.route) else None)
    monkeypatch.setattr(u.proxy, "switch", switch)
    monkeypatch.setattr(u.proxy, "close", lambda: setattr(h, "route", None))
    monkeypatch.setattr(u.proxy, "drained", lambda slot: not h.blocked)
    return h


def test_first_boot_overlap_and_repair(host):
    from deploy.dsm import state

    with state.lock(host.root):
        host.poll()
        assert host.slots == {}
    host.poll()
    assert host.slots == {"blue": 12} and host.route == "blue"
    assert host.control.read_text().strip() == "blue" and host.now >= 60
    host.route = "green"
    host.control.write_text("green")
    host.slots.clear()
    host.poll()
    assert host.route == "blue" and host.slots == {"blue": 12}
    assert host.control.read_text().strip() == "blue" and host.migrations == 1


@pytest.mark.parametrize("limit", ["ram", "disk"])
def test_resources_defer_without_quarantine(host, limit):
    setattr(host, limit, 10)
    with pytest.raises(RuntimeError):
        host.poll()
    assert not host.migrations
    setattr(host, limit, 1000)
    host.poll()
    assert host.route == "blue"


def test_live_lease_prevents_migration(host):
    with sqlite3.connect(host.data / "app.db") as db:
        db.executescript("""
            PRAGMA user_version=1;
            CREATE TABLE jobs(id, active);
            CREATE TABLE job_protocol(job, protocol);
            INSERT INTO jobs VALUES ('lease',1);
            INSERT INTO job_protocol VALUES ('lease',2);
        """)
    with pytest.raises(RuntimeError):
        host.poll()
    assert not host.migrations


@pytest.mark.parametrize("phase", ["transfer", "observe", "drain"])
def test_persistent_journal_failure_cannot_skip_rollback(host, monkeypatch, phase):
    from deploy.dsm import state

    host.poll()
    host.release = NEXT
    save = state.save
    failed = False

    def full(root, journal):
        nonlocal failed
        if failed or journal["phase"] == phase:
            failed = True
            raise OSError("disk full")
        save(root, journal)

    with monkeypatch.context() as patch:
        patch.setattr(state, "save", full)
        with pytest.raises(RuntimeError, match="restored"):
            host.poll()
    assert host.route == host.control.read_text().strip() == "blue"
    assert host.slots == {"blue": 12}
    host.release = FIRST
    host.poll()
    assert host.journal()["active"]["build"] == 12


def test_wrong_running_build_drains_before_recreation(host, monkeypatch):
    import os

    host.poll()
    host.slots["blue"] = 99
    monkeypatch.setenv("BLUE_IMAGE", NEXT.image)
    host.blocked = True
    with pytest.raises(RuntimeError, match="draining"):
        host.poll()
    assert host.slots == {"blue": 99}
    assert host.route is None
    host.blocked = False
    host.poll()
    assert os.environ["BLUE_IMAGE"] == FIRST.image
    assert host.route == host.control.read_text().strip() == "blue"
    assert host.slots == {"blue": 12}
    assert host.migrations == 1


def test_unresponsive_active_is_not_proof_of_wrong_build(host):
    host.poll()
    host.broken.add("blue")
    with pytest.raises(RuntimeError, match="unavailable"):
        host.poll()
    assert host.route == "blue" and host.slots == {"blue": 12}


def test_failed_digest_closes_and_quarantines_until_retry(host):
    host.digest = False
    with pytest.raises(RuntimeError):
        host.poll()
    assert host.route is None and host.migrations == 0
    host.digest = True
    host.poll()
    assert host.route is None
    host.poll(retry=12)
    assert host.route == "blue"


@pytest.mark.parametrize("fault", ["standby", "switch", "rollback"])
def test_restore_or_preserve_on_failed_activation(host, fault):
    host.poll()
    host.release = NEXT
    if fault == "standby":
        host.broken.add("green")
    else:
        host.failures.add("green")
        if fault == "rollback":
            host.failures.add("blue")
    with pytest.raises(RuntimeError):
        host.poll()
    assert 13 in host.journal()["quarantined"]
    if fault == "rollback":
        assert set(host.slots) == {"blue", "green"}
        host.failures.clear()
        host.poll()
    assert host.route == "blue" and host.slots == {"blue": 12}
    assert host.control.read_text().strip() == "blue"


def test_transient_pull_retries(host, monkeypatch):
    from deploy.dsm import update

    with monkeypatch.context() as patch:
        def offline(*args):
            if args[0] == "info":
                return str(host.data)
            raise subprocess.CalledProcessError(1, args)
        patch.setattr(update, "_docker", offline)
        with pytest.raises(RuntimeError):
            host.poll()
    host.poll()
    assert host.route == "blue"


def test_low_space_on_separate_docker_volume(host, monkeypatch):
    from deploy.dsm import update

    docker = update._docker
    volume = host.root / "docker"
    volume.mkdir()
    monkeypatch.setattr(update, "_docker", lambda *args: str(volume) if args[0] == "info" else docker(*args))
    monkeypatch.setattr(update.shutil, "disk_usage",
                        lambda p: SimpleNamespace(free=0 if Path(p) == volume else 2000 * 2**20))
    with pytest.raises(RuntimeError, match="space"):
        host.poll()
    assert not host.migrations


def test_observation_failure_restores_prior_owner(host, monkeypatch):
    from deploy.dsm import update

    host.poll()
    host.release = NEXT
    routed = update.proxy.routed
    monkeypatch.setattr(update.proxy, "routed", lambda: None if host.route == "green" and host.now >= 80 else routed())
    with pytest.raises(RuntimeError, match="observe"):
        host.poll()
    assert host.route == "blue" and host.control.read_text().strip() == "blue"
    assert host.slots == {"blue": 12}


def test_bundle_checksum_and_sanitized_errors(monkeypatch, tmp_path):
    from deploy import download

    monkeypatch.setenv("STEMAPP_GITHUB_TOKEN_FILE", str(tmp_path / "private-value"))
    with pytest.raises(RuntimeError) as error:
        download.latest(0)
    assert "private-value" not in str(error.value)
    monkeypatch.setattr(download, "_json", lambda path: {"assets": [{"name": "worker.zip", "id": 1}]})
    monkeypatch.setattr(download, "_get", lambda *args, **kwargs: b"bad")
    with pytest.raises(ValueError, match="checksum"):
        download.bundle(FIRST, tmp_path / "worker.zip")


def test_hung_drain_prevents_reuse(host):
    host.poll()
    host.release = NEXT
    host.blocked = True
    with pytest.raises(RuntimeError):
        host.poll()
    assert host.route == "green" and host.now >= 720
    assert host.journal()["previous"]["image"] == FIRST.image
    host.release = replace(NEXT, build=14)
    with pytest.raises(RuntimeError):
        host.poll()
    assert host.slots == {"blue": 12, "green": 13}
    host.blocked = False
    host.release = NEXT
    host.poll()
    assert host.slots == {"green": 13}


@pytest.mark.parametrize("phase", ["pull", "migrate", "start", "switch", "transfer", "observe", "drain"])
def test_power_cut_restores_only_verified_build(host, phase, monkeypatch):
    from deploy.dsm import state

    host.poll()
    host.release = NEXT
    save = state.save

    def interrupt(root, journal):
        save(root, journal)
        if journal["phase"] == phase:
            raise KeyboardInterrupt

    with monkeypatch.context() as patch:
        patch.setattr(state, "save", interrupt)
        with pytest.raises(KeyboardInterrupt):
            host.poll()
    host.release = FIRST
    host.poll()
    assert host.slots == ({"green": 13} if phase == "drain" else {"blue": 12})
    assert host.route == host.control.read_text().strip() == next(iter(host.slots))


def test_going_back_skips_the_version_left(host):
    from deploy.dsm import update as u

    with pytest.raises(ValueError, match="no earlier version"):
        u.reconcile(rollback=True)
    host.poll()
    with pytest.raises(ValueError, match="no earlier version"):
        u.reconcile(rollback=True)
    host.release = NEXT
    host.poll()
    assert (host.route, host.slots) == ("green", {"green": 13})
    host.release = FIRST  # the image the simulated registry answers with
    u.reconcile(rollback=True)
    assert (host.route, host.slots) == ("blue", {"blue": 12})
    host.release = NEXT
    host.poll()
    assert host.slots == {"blue": 12}
    host.release = replace(NEXT, build=14)
    host.poll()
    assert host.slots == {"green": 14}


def test_scheduled_run_reports_a_failure_once(host, capsys):
    """Also runs on the Python that DSM ships, unlike test_incidents.py."""
    from deploy.dsm import update as u

    host.ram = 10
    (host.data / "incidents").mkdir()
    (host.data / "incidents/1.json").write_text(json.dumps(
        dict(id="1", host="pc", build=11, phase="check", cause="Broken", rollback="restored")))
    assert [u.run(), u.run()] == [1, 0]
    told = capsys.readouterr().out.splitlines()
    assert len(told) == 2 and told[0].startswith("NAS: build 12") and told[1].startswith("PC: build 11")
    assert "Insufficient memory" in (host.root / "update.log").read_text()


def test_build_that_brings_the_nas_down_is_given_up(host, monkeypatch):
    from deploy.dsm import update as u

    host.poll()
    host.release = NEXT
    with monkeypatch.context() as patch:
        def cut(slot, build):
            raise KeyboardInterrupt
        patch.setattr(u.proxy, "switch", cut)
        for _ in range(u.MOST_INTERRUPTIONS):
            with pytest.raises(KeyboardInterrupt):
                host.poll()
    with pytest.raises(u.DeployFailure, match="twice"):
        host.poll()
    assert host.slots == {"blue": 12} and host.journal()["quarantined"] == [13]
    host.poll()
    assert host.slots == {"blue": 12}
    host.poll(13)
    assert host.slots == {"green": 13} and not host.journal()["interrupted"]


def test_going_back_needs_no_internet_and_says_how_it_went(host, monkeypatch, capsys):
    from deploy.dsm import update as u

    host.poll()
    host.release = NEXT
    host.poll()
    docker = u._docker
    pulls, local = [], [False]

    def offline(*args):
        if args[0] == "pull":
            pulls.append(args)
            raise subprocess.CalledProcessError(1, args)
        return json.dumps([FIRST.image] if local[0] else []) if args[0] == "image" else docker(*args)

    monkeypatch.setattr(u, "_docker", offline)
    assert u.run(rollback=True) == 1
    assert "That did not work" in capsys.readouterr().out
    assert host.slots == {"green": 13} and host.journal()["quarantined"] == []
    local[0] = True
    assert u.run(rollback=True) == 0
    assert capsys.readouterr().out == "Active build: 12.\n" and len(pulls) == 1
    assert host.slots == {"blue": 12} and host.journal()["quarantined"] == [13]


def test_only_the_last_two_images_stay(monkeypatch):
    from deploy.dsm import update as u

    old = FIRST.image.replace("b" * 64, "e" * 64)
    removed = []

    def docker(*args):
        if args[1] == "ls":
            return "\n".join([old, FIRST.image, NEXT.image, u.IMAGE + "@<none>", "other@sha256:" + "f" * 64])
        removed.append(args[-1])

    monkeypatch.setattr(u, "_docker", docker)
    u._prune(NEXT.to_dict(), FIRST.to_dict())
    assert removed == [old]


def test_full_volume_sends_one_email(host, monkeypatch, capsys, tmp_path):
    from deploy.dsm import update as u

    monkeypatch.setattr(u, "FALLBACK", tmp_path / "memory.json")
    assert u.run() == 0
    host.ram, host.release = 10, NEXT
    write = u.incidents.write

    def full(path, value):
        if path.parent == host.root:
            raise OSError(28, "No space left on device")
        write(path, value)

    with monkeypatch.context() as patch:
        patch.setattr(u.incidents, "write", full)
        assert [u.run(), u.run(), u.run()] == [1, 0, 0]
    host.ram = 500
    assert u.run() == 0 and not (tmp_path / "memory.json").exists()


def test_going_back_to_a_version_that_does_not_know_the_newest_worker(host):
    from deploy.dsm import update as u

    host.poll()
    host.release, host.protocols[13] = replace(NEXT, protocol=(1, 2)), [1, 2]
    host.poll()
    assert host.journal()["active"]["build"] == 13
    host.release = FIRST  # the image the simulated registry answers with
    with sqlite3.connect(host.data / "app.db") as db:
        db.executescript("""
            PRAGMA user_version=1;
            CREATE TABLE jobs(id, active);
            CREATE TABLE job_protocol(job, protocol);
            INSERT INTO jobs VALUES ('lease',1);
            INSERT INTO job_protocol VALUES ('lease',2);
        """)
    with pytest.raises(RuntimeError, match="Incompatible worker lease"):
        u.reconcile(rollback=True)  # the PC is in the middle of a song that build 12 couldn't take over
    with sqlite3.connect(host.data / "app.db") as db:
        db.execute("UPDATE jobs SET active=0")
    u.reconcile(rollback=True)
    assert host.journal()["active"]["build"] == 12
