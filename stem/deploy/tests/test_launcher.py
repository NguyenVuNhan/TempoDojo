import json
import sys
from pathlib import Path
from unittest.mock import Mock

import pytest

from deploy.release import Release
from deploy.windows import launcher as win
from stemapp.shared import PROTOCOL
from stemapp.worker import __main__ as cli
from stemapp.worker.client import Offline, Refused
from stemapp.worker.loop import Worker


def test_stage_syncs_only_verified_bundle(tmp_path, monkeypatch):
    release = Release.from_dict(json.loads((Path(__file__).parent / "fixtures/release.json").read_text()))
    monkeypatch.setenv("STEMAPP_WORK", str(tmp_path))
    monkeypatch.setattr(win.download, "bundle", lambda _, path: path.write_bytes(b"corrupt"))
    sync = Mock()
    monkeypatch.setattr(win.subprocess, "run", sync)
    with pytest.raises(ValueError, match="checksum"):
        win.stage(release)
    sync.assert_not_called()
    monkeypatch.setattr(win, "extract", lambda _, dest, release: dest.mkdir(parents=True))
    assert win.stage(release) == win.stage(release) == tmp_path / "versions/12"
    sync.assert_called_once()
    assert sync.call_args.args[0] == ["uv", "sync", "--frozen", "--extra", "worker", "--no-dev"]
    assert sync.call_args.kwargs["env"]["UV_CACHE_DIR"] == str(tmp_path / "uv-cache")


def test_check_handshake_without_claim(monkeypatch, tmp_path):
    monkeypatch.setenv("STEMAPP_WORK", str(tmp_path))
    monkeypatch.setenv("STEMAPP_WORKER_KEY", "fake")
    monkeypatch.setattr(sys, "argv", ["worker", "--check"])
    monkeypatch.setattr(cli, "Nas", Mock())
    monkeypatch.setattr(cli, "check_gpu", Mock())
    nas = cli.Nas.return_value
    nas.version.side_effect = [(PROTOCOL + 1, PROTOCOL + 2), (PROTOCOL - 1, PROTOCOL)]
    with pytest.raises(SystemExit, match="needs updating"):
        cli.main()
    assert cli.main() == 0
    cli.check_gpu.assert_called_once()
    nas.claim.assert_not_called()


@pytest.fixture
def host(tmp_path, monkeypatch):
    release = Release.from_dict(json.loads((Path(__file__).parent / "fixtures/release.json").read_text()))
    monkeypatch.setenv("STEMAPP_WORK", str(tmp_path))
    monkeypatch.setattr(win.download, "latest", Mock(return_value=release))
    monkeypatch.setattr(win, "stage", Mock(return_value=tmp_path / "versions/12"))
    monkeypatch.setattr(win, "probe", Mock(return_value=True))
    def start(build, activate=False):
        if activate:
            (tmp_path / "ready").touch()
        child = Mock()
        child.poll.return_value = None
        return child

    monkeypatch.setattr(win, "start", Mock(side_effect=start))
    return win.Launcher(tmp_path)


def test_cold_install(host):
    host.tick(True)
    assert host.current == 12
    win.start.assert_called_once_with(12, activate=True)
    win.probe.assert_called_with(12, "--check")


def test_existing_lock(tmp_path):
    with win.lock(tmp_path / "worker.lock"):
        assert win.lock(tmp_path / "worker.lock") is None


def test_orphan_busy_drain_and_restart(host):
    host.select(2)
    with win.lock(host.home / "worker.lock"):
        host.tick(True)
        assert host.drain.exists()
        assert host.current == 2
        win.start.assert_not_called()
    host = win.Launcher(host.home)
    host.tick(False)
    assert host.current == 12
    win.start.assert_called_once_with(12, activate=True)


def test_restart_pending_work_first(host):
    host.select(2)
    (host.home / "active.json").write_text("{}")
    host.tick(True)
    win.start.assert_called_once_with(2)
    assert host.current == 2


@pytest.mark.parametrize("failure", ["corrupt", "incompatible"])
def test_bad_stage_no_drain(host, failure):
    host.select(2)
    if failure == "corrupt":
        win.stage.side_effect = ValueError
    else:
        win.probe.return_value = False
    host.tick(True)
    assert host.current == 2 and not host.drain.exists()


@pytest.mark.parametrize("rollback", [True, False])
def test_interrupted_selection_and_gpu_failure(host, rollback):
    host.select(2)
    host.drain.write_text("[2,12]")
    host.select(12)
    win.probe.side_effect = lambda build, mode: build == 2 and rollback
    host.tick(False)
    assert host.current == 2 and (host.home / "quarantine-12").exists()
    assert win.start.call_count == int(rollback)
    host.tick(True)
    win.stage.assert_not_called()


def test_worker_dies_before_ready(host):
    host.select(2)
    child = Mock()
    child.poll.return_value = 1
    win.start.side_effect = [child, OSError()]
    host.tick(True)
    assert host.current == 2 and host.blocked.exists()
    assert not host.drain.exists()


def test_gpu_required(monkeypatch):
    monkeypatch.setitem(sys.modules, "torch", Mock(cuda=Mock(is_available=lambda: False)))
    with pytest.raises(SystemExit, match="CUDA"):
        cli.check_gpu()


def test_resume_lost_ack_before_drain(tmp_path, monkeypatch):
    worker = Worker("http://localhost", "fake", tmp_path / "songs", None, None, None, managed=True)
    (tmp_path / "active.json").write_text(json.dumps({"song": "s", "job": "a"}))
    folder = worker.work_dir / "s"
    folder.mkdir()
    (folder / "result.json").write_text('{"frames":1,"files":{}}')
    (tmp_path / "drain.json").touch()
    worker.nas = Mock()
    worker.nas.finish.side_effect = [Offline(), None]
    monkeypatch.setattr(worker.stop, "wait", lambda _: False)
    assert worker.run() == 42
    assert worker.nas.finish.call_count == 2
    worker.nas.claim.assert_not_called()
    assert not (tmp_path / "active.json").exists()


def test_claim_racing_drain_finishes(tmp_path, monkeypatch):
    worker = Worker("http://localhost", "fake", tmp_path / "songs", None, None, None, managed=True)
    worker.nas = Mock()

    def race(have):
        (tmp_path / "drain.json").touch()
        return {"song": "s", "job": "a"}

    worker.nas.claim.side_effect = race
    monkeypatch.setattr(worker, "_process", Mock())
    monkeypatch.setattr(worker, "_deliver", Mock())
    assert worker.run() == 42
    worker._deliver.assert_called_once()


def test_check_tells_an_unreachable_nas_from_a_broken_build(monkeypatch, tmp_path):
    monkeypatch.setenv("STEMAPP_WORK", str(tmp_path))
    monkeypatch.setenv("STEMAPP_WORKER_KEY", "fake")
    monkeypatch.setattr(sys, "argv", ["worker", "--check"])
    monkeypatch.setattr(cli, "Nas", Mock())
    monkeypatch.setattr(cli, "check_gpu", Mock())
    cli.Nas.return_value.version.side_effect = [Offline(), Refused("401")]
    assert [cli.main(), cli.main()] == [win.UNREACHABLE, win.REFUSED] == [cli.UNREACHABLE, cli.REFUSED]
    monkeypatch.delenv("STEMAPP_WORKER_KEY")
    assert cli.main() == win.REFUSED, "no key yet"
    monkeypatch.setattr(win.subprocess, "run", Mock(return_value=Mock(returncode=win.REFUSED)))
    with pytest.raises(win.KeyRefused):
        win.probe(2, "--check")
    for code, expected in ((0, True), (win.UNREACHABLE, None), (1, False)):
        monkeypatch.setattr(win.subprocess, "run", Mock(return_value=Mock(returncode=code)))
        assert win.probe(2, "--check") is expected


@pytest.mark.parametrize("quarantined", [False, True])
def test_unreachable_nas_keeps_the_switch_pending(host, quarantined):
    host.select(2)
    win.save(host.drain, [2, 12])
    if quarantined:
        (host.home / "quarantine-12").touch()
    win.probe.return_value = None
    host.tick(False)
    assert host.current == 2 and host.drain.exists() and not host.blocked.exists()
    assert (host.home / "quarantine-12").exists() is quarantined
    win.start.assert_not_called()
    calls = win.probe.call_count
    host.tick(False)
    assert win.probe.call_count == calls  # not again every two seconds
    host.retry_at = 0
    win.probe.return_value = True
    host.tick(False)
    assert host.current == (2 if quarantined else 12) and not host.drain.exists()


def test_older_nas_is_only_reported_after_a_while(host):
    host.select(2)
    win.probe.return_value = False
    for _ in range(win.PATIENCE - 1):
        host.prepare()
    assert not (host.home / "outbox").exists()
    for _ in range(3):
        host.prepare()
    assert len(list((host.home / "outbox").iterdir())) == 1
    assert not host.drain.exists()


def test_hanging_activation_rolls_back(host, monkeypatch):
    host.select(2)
    monkeypatch.setattr(win, "ACTIVATION_LIMIT", 0)
    child = Mock()
    child.poll.return_value = None
    prior = Mock()
    prior.poll.return_value = None

    def start(build, activate=False):
        if build == 2:
            (host.home / "ready").touch()
            return prior
        return child

    win.start.side_effect = start
    host.tick(True)
    child.kill.assert_called_once()
    assert host.current == 2 and host.child is prior
    assert (host.home / "quarantine-12").exists() and not host.blocked.exists()


def test_only_the_last_two_versions_stay(host):
    host.select(2)
    for build in (1, 2, 12):
        (host.home / "versions" / str(build)).mkdir(parents=True)
    host.tick(True)
    assert {path.name for path in (host.home / "versions").iterdir()} == {"2", "12"}


def resumed(tmp_path):
    worker = Worker("http://localhost", "fake", tmp_path / "songs", None, None, None, managed=True)
    worker.nas = Mock()
    return worker


def test_song_that_keeps_stopping_the_pc_is_given_up(tmp_path, monkeypatch):
    (tmp_path / "active.json").write_text(json.dumps({"song": "s", "job": "a"}))
    process = Mock(side_effect=KeyboardInterrupt)  # as abrupt as a crash
    monkeypatch.setattr(Worker, "_process", process)
    for _ in range(2):
        with pytest.raises(KeyboardInterrupt):
            resumed(tmp_path).run_once()
    worker = resumed(tmp_path)
    assert worker.run_once()
    assert process.call_count == 2
    worker.nas.fail.assert_called_once_with("a", "split")
    assert not (tmp_path / "active.json").exists()


def test_refused_worker_does_not_use_up_tries(tmp_path, monkeypatch):
    (tmp_path / "active.json").write_text(json.dumps({"song": "s", "job": "a"}))
    monkeypatch.setattr(Worker, "_process", Mock(side_effect=Refused("401")))
    worker = resumed(tmp_path)
    for _ in range(5):
        with pytest.raises(Refused):
            worker.run_once()
    worker.nas.fail.assert_not_called()


def test_paused_keeps_working_without_updating(host):
    host.select(2)
    (host.home / "paused").touch()
    host.tick(True)
    win.download.latest.assert_not_called()
    win.start.assert_called_once_with(2)


def test_going_back_by_hand(host):
    """The steps from docs/deployment.md."""
    host.select(12)
    (host.home / "quarantine-12").touch()
    host.drain.write_text("[2, 12]")
    host.tick(False)
    assert host.current == 2 and not host.drain.exists()
    host.tick(True)
    assert host.current == 2


def test_refused_key_is_reported_and_blames_no_build(host):
    host.select(2)
    win.probe.side_effect = win.KeyRefused
    for _ in range(win.PATIENCE + 2):
        host.prepare()
    report, = (host.home / "outbox").iterdir()
    assert json.loads(report.read_text())["phase"] == "key"
    assert not host.drain.exists() and not (host.home / "quarantine-12").exists()
    win.save(host.drain, [2, 12])
    host.tick(False)
    assert host.drain.exists() and not (host.home / "quarantine-12").exists()


def test_models_that_cannot_be_downloaded_blame_no_build(host):
    child = Mock()
    child.poll.return_value = win.UNREACHABLE
    win.start.side_effect = lambda *args, **more: child
    host.tick(True)
    assert host.drain.exists() and not (host.home / "quarantine-12").exists() and not host.blocked.exists()


def test_build_that_brings_the_pc_down_is_given_up(host):
    host.select(2)
    win.save(host.drain, [2, 12])

    def probe(build, mode):
        if build == 12:
            raise KeyboardInterrupt  # as abrupt as a power cut
        return True

    win.probe.side_effect = probe
    for _ in range(win.MOST_ATTEMPTS):
        with pytest.raises(KeyboardInterrupt):
            win.Launcher(host.home).tick(False)
    host = win.Launcher(host.home)
    host.tick(False)
    assert host.current == 2 and (host.home / "quarantine-12").exists() and not host.drain.exists()


def test_full_disk_does_not_stop_the_worker(host, monkeypatch):
    host.select(2)
    win.stage.side_effect = OSError(28, "No space left on device")
    monkeypatch.setattr(win.incidents, "write", Mock(side_effect=OSError(28, "No space left on device")))
    host.tick(True)
    win.start.assert_called_once_with(2)


def test_working_version_carries_on_while_models_cannot_be_downloaded(host):
    host.select(2)
    works = win.start.side_effect

    def start(build, activate=False):
        if build == 2:
            return works(build, activate)
        child = Mock()
        child.poll.return_value = win.UNREACHABLE
        return child

    win.start.side_effect = start
    for _ in range(win.PATIENCE):
        host.child = None  # the worker finished its song for the next try
        host.tick(True)
        assert host.current == 2 and host.child.poll() is None and not host.drain.exists()
    assert not (host.home / "quarantine-12").exists()
    report, = (host.home / "outbox").iterdir()
    assert json.loads(report.read_text())["phase"] == "models"
