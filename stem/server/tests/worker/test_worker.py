import json
import logging
import shutil
import subprocess
import sys
import threading
import time
from types import SimpleNamespace

import numpy as np
import pytest
import soundfile as sf
import uvicorn

from stemapp.nas.app import build
from stemapp.nas.config import Config
from stemapp.nas.guard import WORKER_KEY
from stemapp.nas.people import fingerprint
from stemapp.shared import PARTS, expected_files
from stemapp.worker import client, loop, process
from stemapp.worker.config import load_settings

KEY = "the-worker-key"
FRAMES = 300_000


@pytest.fixture(autouse=True)
def quick(monkeypatch):
    monkeypatch.setattr(client, "FIRST_WAIT", 0.05)
    monkeypatch.setattr(loop, "REPORT_EVERY", 0.05)


@pytest.fixture
def env(tmp_path, request):
    config = Config(tmp_path / "nas", "https://songs.example.me")
    if getattr(request, "param", None) == "deployed":
        from dataclasses import replace
        from stemapp.nas.deployment import migrate

        migrate(config.data_dir)
        config = replace(config, slot="blue", build=1)
    app, database, _, queue, *_ = build(config)
    database.set(WORKER_KEY, fingerprint(KEY))
    server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=0, log_level="error", proxy_headers=False))
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()
    while not server.started:
        time.sleep(0.01)
    port = server.servers[0].sockets[0].getsockname()[1]
    library = queue._library

    wave = (8000 * np.sin(np.arange(FRAMES) * 0.06)).astype(np.int16)
    sf.write(tmp_path / "song.wav", np.column_stack((wave, wave)), 44100, subtype="PCM_16")

    def add():
        with (tmp_path / "song.wav").open("rb") as file:
            return library.add(file, "Band - Song.wav")["id"]

    splits = []

    def split(wav, out_dir, on_progress, stop):
        splits.append(wav)
        on_progress(50)
        for hook in env.during_split:
            hook()
        if stop.is_set():
            raise process.Stopped
        for part in PARTS:
            shutil.copy2(wav, out_dir / f"{part}.wav")

    def beats(_wav, out_json, _stop):
        out_json.write_text(json.dumps([{"t": 0.5, "down": True}]))

    def fetch(video, folder, on_progress, stop, picture=True):
        env.fetched.append((video, picture))
        on_progress(50)
        for hook in env.during_fetch:
            hook()
        if stop.is_set():
            raise process.Stopped
        shutil.copy2(env.recordings.get(video, tmp_path / "song.wav"), folder / "source.wav")
        return folder / "source.wav", {"title": "Band - Tune (Official Video)", "channel": "c", "track": "", "artist": ""}

    def prepare_video(source, target, stop):
        env.prepared.append(source.name)
        for hook in env.during_prepare:
            hook()
        if stop.is_set():
            raise process.Stopped
        target.write_bytes(b"picture")

    def worker():
        return loop.Worker(f"http://127.0.0.1:{port}", KEY, tmp_path / "work", split, beats, fetch, prepare_video)

    env = SimpleNamespace(
        add=add, worker=worker, splits=splits, during_split=[], during_fetch=[], during_prepare=[],
        prepared=[], fetched=[], recordings={}, library=library, queue=queue, work=tmp_path / "work", wav=tmp_path / "song.wav",
        status=lambda song: library.get(song)["status"],
    )
    yield env
    server.should_exit = True
    thread.join(5)
    database.close()


@pytest.fixture
def network(monkeypatch):
    """Lets a test cut the connection."""
    state = SimpleNamespace(down=False, sent=[], down_after=None)
    real = client.Nas._send

    def send(self, method, path, body, headers):
        piece = method == "PUT" and "/files/" in path
        if piece and state.down_after is not None and len(state.sent) >= state.down_after:
            state.down = True
        if state.down:
            raise ConnectionResetError("cut")
        if piece:
            state.sent.append(path)
        return real(self, method, path, body, headers)

    monkeypatch.setattr(client.Nas, "_send", send)
    return state


def test_a_song_goes_from_added_to_ready(env):
    song = env.add()
    assert env.worker().run_once()
    assert env.status(song) == "ready"
    folder = env.library.folder(song)
    files = {p.relative_to(folder).as_posix() for p in folder.rglob("*") if p.is_file()}
    assert files == expected_files(FRAMES) | {"song.json", "source.wav"}
    assert env.library.detail(song)["beats"] == [{"t": 0.5, "down": True}]
    assert env.library.get(song)["frames"] == FRAMES
    assert list(env.work.iterdir()) == []
    assert not env.worker().run_once()


def test_the_network_drops_during_the_split(env, network):
    song = env.add()
    env.during_split.append(lambda: setattr(network, "down", True))
    worker = env.worker()
    thread = threading.Thread(target=worker.run_once)
    thread.start()
    while not (env.work / song / "result.json").exists():
        time.sleep(0.02)
    assert env.status(song) == "splitting"
    network.down = False
    thread.join(20)
    assert env.status(song) == "ready"
    assert len(env.splits) == 1


@pytest.mark.parametrize("gave_up", [False, True])
def test_the_network_drops_during_the_upload(env, network, gave_up):
    song = env.add()
    network.down_after = 10
    worker = env.worker()
    thread = threading.Thread(target=worker.run_once)
    thread.start()
    while not network.down:
        time.sleep(0.02)
    if gave_up:
        with env.queue._database.use() as db:
            db.execute("UPDATE jobs SET last_seen = 0")
        env.queue.check_silence()
        assert env.status(song) == "waiting"
    network.down_after, network.down = None, False
    thread.join(20)
    if gave_up:
        assert env.worker().run_once()
    assert env.status(song) == "ready"
    assert len(env.splits) == 1
    files = [path.split("/files/")[1] for path in network.sent]
    assert set(files) == expected_files(FRAMES)
    # One more is tried, and refused, when the NAS has given the job up.
    assert len(files) == len(set(files)) + gave_up


def test_a_song_deleted_during_the_split(env):
    song = env.add()

    def delete():
        env.queue.delete(song)
        time.sleep(0.5)

    env.during_split.append(delete)
    assert env.worker().run_once()
    assert list(env.work.iterdir()) == []
    assert not env.worker().run_once()


def test_the_pc_restarts_during_the_split(env):
    song = env.add()

    class PowerCut(BaseException):
        pass

    def cut():
        raise PowerCut

    env.during_split.append(cut)
    with pytest.raises(PowerCut):
        env.worker().run_once()
    assert (env.work / song).exists()
    assert env.status(song) == "splitting"
    env.during_split.clear()
    assert env.worker().run_once()
    assert env.status(song) == "ready"


def test_an_unfinished_result_is_never_sent(env, network):
    leftover = env.work / "0123456789ab" / "result"
    leftover.mkdir(parents=True)
    (leftover / "beats.json").write_text("[]")
    assert not env.worker().run_once()
    assert list(env.work.iterdir()) == []
    assert network.sent == []


def test_a_damaged_piece_is_sent_again(env, monkeypatch):
    song = env.add()
    real = env.queue.finish
    rotted = []

    def finish(job, frames, files):
        if not rotted:
            rotted.append(env.library.folder(song) / ".incoming/parts/drums/0001.flac")
            rotted[0].write_bytes(b"rot")
        return real(job, frames, files)

    monkeypatch.setattr(env.queue, "finish", finish)
    env.worker().run_once()
    assert env.status(song) == "ready"
    assert len(env.splits) == 1


def test_a_file_that_is_not_audio(env):
    import io

    song = env.library.add(io.BytesIO(b"not audio"), "x.mp3")["id"]
    assert env.worker().run_once()
    assert env.library.get(song)["error"] == "This file couldn't be read as audio."
    assert env.splits == []


def test_a_failing_split_reports_and_the_next_song_runs(env):
    first, second = env.add(), env.add()

    def boom():
        raise RuntimeError("boom")

    env.during_split.append(boom)
    worker = env.worker()
    worker.run_once()
    assert env.library.get(first)["error"].startswith("Splitting failed")
    env.during_split.clear()
    worker.run_once()
    assert env.status(second) == "ready"


def test_a_step_that_hangs_is_ended(monkeypatch, tmp_path):

    monkeypatch.setattr(process, "STEP_LIMIT", 0.5)
    started = time.monotonic()
    with pytest.raises(process._TooSlow):
        process._run_subprocess([sys.executable, "-c", "import time; time.sleep(60)"], threading.Event())
    assert time.monotonic() - started < 10

    source = tmp_path / "a.wav"
    sf.write(source, np.zeros((5000, 2)), 44100)

    def slow(*_):
        raise process._TooSlow

    with pytest.raises(process.Failed) as failed:
        process.make_result(source, tmp_path / "out", slow, slow, lambda _: None, threading.Event())
    assert failed.value.reason == "slow"


@pytest.mark.parametrize("env", ["local", "deployed"], indirect=True)
def test_stopping_the_worker_keeps_a_finished_result(env, network, monkeypatch):
    song = env.add()
    network.down_after = 5
    worker = env.worker()
    thread = threading.Thread(target=worker.run)
    thread.start()
    while not network.down:
        time.sleep(0.02)
    worker.stop.set()
    thread.join(10)
    assert not thread.is_alive()
    network.down_after, network.down = None, False
    restarted = env.worker()
    if env.library.deployed:
        # Advance the lease clock on the first retry, keeping the real HTTP client.
        def expire(_delay):
            assert (env.work / song / "result.json").is_file()
            assert env.status(song) == "splitting"
            with env.queue._database.use() as db:
                db.execute("UPDATE jobs SET last_seen = 0")
            env.queue.coordinator = True
            env.queue.check_silence(background=True)
            return False

        monkeypatch.setattr(restarted.stop, "wait", expire)
    restarted.run_once()
    assert (env.status(song), len(env.splits)) == ("ready", 1)


def test_the_key_is_never_logged(env, caplog):
    caplog.set_level(logging.DEBUG)
    env.add()
    env.worker().run_once()
    bad = loop.Worker(env.worker().address, "wrong-secret-key", env.work, None, None, None)
    with pytest.raises(client.Refused):
        bad.run_once()
    assert KEY not in caplog.text
    assert "wrong-secret-key" not in caplog.text


def test_an_idle_connection_closed_by_the_nas_is_simply_opened_again(env, caplog):
    worker = env.worker()
    assert not worker.run_once()
    worker.nas._connection.sock.shutdown(2)
    assert not worker.run_once()
    assert caplog.text == ""


def test_plain_http_is_refused_except_on_this_machine():
    with pytest.raises(ValueError):
        client.Nas("http://songs.example.me", KEY)
    client.Nas("https://songs.example.me", KEY)
    client.Nas("http://localhost:8420", KEY)


def test_parse_progress():
    assert process.parse_progress(" 12%|█ | 1/8\r 84%|████ | 7/8") == 84
    assert process.parse_progress("no progress here") is None


def test_ctrl_c_in_the_window_does_not_reach_the_child_process(monkeypatch):
    seen = {}

    class Started(Exception):
        pass

    def popen(_command, **options):
        seen.update(options)
        raise Started

    monkeypatch.setattr(process.subprocess, "Popen", popen)
    with pytest.raises(Started):
        process._run_subprocess(["x"], threading.Event())
    if sys.platform == "win32":
        assert seen["creationflags"] & subprocess.CREATE_NEW_PROCESS_GROUP
    else:
        assert seen["process_group"] == 0


def test_only_one_worker_runs(tmp_path):
    from stemapp.worker.__main__ import _only_one

    first = _only_one(tmp_path / "lock")
    with pytest.raises(SystemExit, match="already running"):
        _only_one(tmp_path / "lock")
    first.close()
    _only_one(tmp_path / "lock").close()


def test_a_full_nas_fails_the_song_instead_of_blocking_the_rest(env, monkeypatch):
    import errno

    first, second = env.add(), env.add()
    real = env.queue.put

    def full(*_):
        raise OSError(errno.ENOSPC, "No space left on device")

    monkeypatch.setattr(env.queue, "put", full)
    worker = env.worker()
    worker.run_once()
    assert env.library.get(first)["error"] == "The NAS doesn't have enough disk space."
    monkeypatch.setattr(env.queue, "put", real)
    worker.run_once()
    assert env.status(second) == "ready"


@pytest.mark.parametrize("harm", ["damage", "remove"])
def test_a_result_spoiled_on_the_pc_does_not_block_the_queue(env, network, harm):
    first = env.add()
    network.down_after = 3
    worker = env.worker()
    thread = threading.Thread(target=worker.run)
    thread.start()
    while not network.down:
        time.sleep(0.02)
    worker.stop.set()
    thread.join(10)
    for path in (env.work / first / "result" / "small" / "vocals").iterdir():
        path.write_bytes(b"rot") if harm == "damage" else path.unlink()
    network.down_after, network.down = None, False
    second = env.add()
    env.worker().run_once()
    assert env.status(first) == "failed"
    env.worker().run_once()
    assert env.status(second) == "ready"


def test_a_full_pc_disk_while_downloading_is_reported(env, monkeypatch):
    import errno

    song = env.add()

    def full(*_args, **_kwargs):
        raise OSError(errno.ENOSPC, "No space left on device")

    monkeypatch.setattr(client, "_write", full)
    env.worker().run_once()
    assert env.library.get(song)["error"] == "The PC doesn't have enough disk space."


def test_recordings_over_three_hours_are_refused_early(monkeypatch, tmp_path):
    monkeypatch.setattr(process.audio, "decode_to_wav", lambda *_: 44100 * 3600 * 3 + 1)
    with pytest.raises(process.Failed) as failed:
        process.make_result(tmp_path / "a", tmp_path / "out", None, None, lambda _: None, threading.Event())
    assert failed.value.reason == "long"


def add_mp4(env):
    with env.wav.open("rb") as file:  # the ending says video; the sound inside is what gets split
        return env.library.add(file, "Band - Live.mp4")["id"]


def test_an_uploaded_video_keeps_its_picture(env):
    song = add_mp4(env)
    assert env.worker().run_once()
    assert (env.status(song), env.prepared) == ("ready", ["source.mp4"])
    folder = env.library.folder(song)
    files = {p.relative_to(folder).as_posix() for p in folder.rglob("*") if p.is_file()}
    assert files == expected_files(FRAMES, True) | {"song.json", "source.mp4"}
    assert (folder / "video.mp4").read_bytes() == b"picture"
    assert list(env.work.iterdir()) == []


@pytest.mark.parametrize(
    ("reason", "message"),
    [
        ("disk", "The PC doesn't have enough disk space."),
        ("video", "The picture of this video couldn't be prepared. Try again, or check the PC's log."),
    ],
)
def test_a_picture_that_cannot_be_prepared_is_found_before_the_split(env, reason, message):
    song = add_mp4(env)

    def fail():
        raise process.Failed(reason)

    env.during_prepare.append(fail)
    env.worker().run_once()
    assert (env.status(song), env.library.get(song)["error"], env.splits) == ("failed", message, [])


def test_a_video_deleted_while_its_picture_is_prepared(env):
    song = add_mp4(env)
    env.during_prepare.append(lambda: (env.queue.delete(song), time.sleep(1)))
    env.worker().run_once()
    assert (env.splits, list(env.work.iterdir())) == ([], [])


def test_the_cookies_file_is_optional(monkeypatch, tmp_path):
    monkeypatch.delenv("STEMAPP_YTDLP_COOKIES", raising=False)
    assert load_settings().cookies_file is None
    monkeypatch.setenv("STEMAPP_YTDLP_COOKIES", str(tmp_path / "cookies.txt"))
    assert load_settings().cookies_file == tmp_path / "cookies.txt"
