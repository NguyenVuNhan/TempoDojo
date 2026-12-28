import ctypes
import errno
import json
import logging
import os
import shutil
import subprocess
import sys
import threading
import time
from pathlib import Path
from types import SimpleNamespace

import numpy as np
import pytest
import soundfile as sf
import uvicorn

from stemapp.nas.app import build
from stemapp.nas.config import Config
from stemapp.nas.guard import WORKER_KEY
from stemapp.nas.people import fingerprint
from stemapp.shared import PARTS, SECTIONS_PROTOCOL, piece_count
from stemapp.worker import client, loop, process, sections

KEY = "the-worker-key"
FRAMES = 300_000  # ~6.8 seconds -> 2 pieces

FAKE_FINDER = r"""
import json, os, subprocess, sys, time
from pathlib import Path

parts, out, models = Path(sys.argv[1]), Path(sys.argv[2]), Path(sys.argv[3])
device, limit = sys.argv[4], int(sys.argv[5])
model = os.environ["FAKE_MODEL"]
state = json.loads(Path(os.environ["FAKE_STATE"]).read_text(encoding="utf-8"))
log_path = Path(os.environ["FAKE_LOG"])

beats = json.loads((parts / "beats.json").read_text(encoding="utf-8"))
files = sorted(p.relative_to(parts).as_posix() for p in parts.rglob("*.flac"))
record = {
    "model": model,
    "device": device,
    "limit": limit,
    "omp": os.environ.get("OMP_NUM_THREADS"),
    "models_dir": str(models),
    "beats": beats,
    "files": files,
}
with log_path.open("a", encoding="utf-8") as fh:
    fh.write(json.dumps(record) + "\n")

mode = state.get(model, "ok")
sys.stderr.write(f"fake {model} starting mode={mode}\n")
sys.stderr.flush()

if mode == "memory":
    sys.stderr.write("CUDA out of memory while running model\n")
    sys.exit(3)
if mode == "broken":
    sys.stderr.write("unexpected crash inside model\n")
    sys.exit(1)
if mode == "slow":
    sys.stderr.write("still thinking slowly...\n")
    sys.stderr.flush()
    time.sleep(60)
    sys.exit(0)
if mode == "sleep_group":
    child = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(60)"])
    Path(os.environ["FAKE_PIDS"]).write_text(
        json.dumps({"parent": os.getpid(), "child": child.pid}), encoding="utf-8"
    )
    time.sleep(60)
    sys.exit(0)
if mode == "signal_and_wait":
    Path(os.environ["FAKE_STARTED"]).write_text("1", encoding="utf-8")
    go = Path(os.environ["FAKE_GO"])
    deadline = time.monotonic() + 30
    while not go.exists() and time.monotonic() < deadline:
        time.sleep(0.02)
if mode == "no_out":
    sys.exit(0)
if mode == "bad_out":
    out.write_text("not json{{{", encoding="utf-8")
    sys.exit(0)
if mode == "bad_raw":
    payload = {"raw": {"segments": [{"start": 5.0, "end": 2.0, "label": "verse"}]}, "seconds": 0.2, "peakMiB": 128}
    out.write_text(json.dumps(payload), encoding="utf-8")
    sys.exit(0)

if model == "drums":
    raw = {"changes": [2.0], "fills": [[1.5, 2.0]]}
else:
    raw = {"segments": [{"start": 0.0, "end": 3.0, "label": "intro"}, {"start": 3.0, "end": 6.0, "label": "verse"}]}
payload = {"raw": raw, "seconds": 0.25, "peakMiB": 0 if model == "drums" else 1024}
tmp = out.with_name(out.name + ".part")
tmp.write_text(json.dumps(payload), encoding="utf-8")
tmp.replace(out)
sys.stderr.write(f"fake {model} done\n")
"""


def _pid_alive(pid: int) -> bool:
    if sys.platform == "win32":
        PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
        STILL_ACTIVE = 259
        kernel32 = ctypes.windll.kernel32
        handle = kernel32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, pid)
        if not handle:
            return False
        try:
            code = ctypes.c_ulong()
            if not kernel32.GetExitCodeProcess(handle, ctypes.byref(code)):
                return False
            return code.value == STILL_ACTIVE
        finally:
            kernel32.CloseHandle(handle)
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    stat_path = Path(f"/proc/{pid}/stat")
    if stat_path.is_file():
        try:
            fields = stat_path.read_text(encoding="ascii").rsplit(")", 1)[1].split()
            if fields[0] == "Z":
                return False
        except (OSError, IndexError):
            pass
    return True


def _wait_until(predicate, timeout: float = 10.0, step: float = 0.02) -> None:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if predicate():
            return
        time.sleep(step)
    raise AssertionError(f"condition not met within {timeout}s")


@pytest.fixture(autouse=True)
def quick(monkeypatch):
    monkeypatch.setattr(client, "FIRST_WAIT", 0.02)
    monkeypatch.setattr(client, "LONGEST_WAIT", 0.05)
    monkeypatch.setattr(loop, "REPORT_EVERY", 0.05)
    monkeypatch.setattr(loop, "ASK_EVERY", 0.05)
    monkeypatch.setattr(sections, "ALIVE_EVERY", 0.05)


@pytest.fixture
def env(tmp_path, monkeypatch):
    config = Config(tmp_path / "nas", "https://songs.example.me")
    app, database, _, queue, *_, nas_sections = build(config)
    database.set(WORKER_KEY, fingerprint(KEY))
    server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=0, log_level="error", proxy_headers=False))
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()
    _wait_until(lambda: server.started, timeout=10)
    port = server.servers[0].sockets[0].getsockname()[1]
    address = f"http://127.0.0.1:{port}"
    library = queue._library

    song_counter = [0]

    def make_wav(tag: int) -> Path:
        # Distinct frequency modulation per song so fingerprint duplicate detection treats them as different songs.
        t = np.arange(FRAMES) / 44100.0
        freq = 220.0 + tag * 137.0
        mod = 1.0 + 0.4 * np.sin(2.0 * np.pi * (1.5 + tag * 0.7) * t)
        wave = (8000 * mod * np.sin(2.0 * np.pi * freq * t)).astype(np.int16)
        path = tmp_path / f"song_{tag}.wav"
        sf.write(path, np.column_stack((wave, wave)), 44100, subtype="PCM_16")
        return path

    wav_path = make_wav(0)

    script = tmp_path / "fake_finder.py"
    script.write_text(FAKE_FINDER, encoding="utf-8")
    state_file = tmp_path / "finder_state.json"
    state_file.write_text("{}", encoding="utf-8")
    log_file = tmp_path / "finder_log.jsonl"
    pids_file = tmp_path / "finder_pids.json"
    started_file = tmp_path / "finder_started"
    go_file = tmp_path / "finder_go"

    monkeypatch.setenv("FAKE_STATE", str(state_file))
    monkeypatch.setenv("FAKE_LOG", str(log_file))
    monkeypatch.setenv("FAKE_PIDS", str(pids_file))
    monkeypatch.setenv("FAKE_STARTED", str(started_file))
    monkeypatch.setenv("FAKE_GO", str(go_file))

    def set_modes(**modes: str) -> None:
        state_file.write_text(json.dumps(modes), encoding="utf-8")

    def finder_calls() -> list[dict]:
        if not log_file.exists():
            return []
        return [json.loads(line) for line in log_file.read_text(encoding="utf-8").splitlines() if line]

    def add_song(name: str = "Band - Song.wav") -> str:
        song_counter[0] += 1
        path = make_wav(song_counter[0])
        with path.open("rb") as fh:
            return library.add(fh, name)["id"]

    splits: list[Path] = []
    during_split: list = []

    def split(wav, out_dir, on_progress, stop):
        splits.append(wav)
        on_progress(50)
        for hook in list(during_split):
            hook()
        if stop.is_set():
            raise process.Stopped
        for part in PARTS:
            shutil.copy2(wav, out_dir / f"{part}.wav")

    def beats(_wav, out_json, _stop):
        out_json.write_text(json.dumps([{"t": i * 0.5, "down": i % 4 == 0} for i in range(12)]))

    def fetch(_video, folder, _on_progress, _stop, _picture=True):
        shutil.copy2(wav_path, folder / "source.wav")
        return folder / "source.wav", {"title": "Band - Song", "channel": "c", "track": "", "artist": ""}

    fake_clock = [1000.0]

    def advance(seconds: float) -> None:
        fake_clock[0] += seconds

    home = tmp_path / "worker_home"
    work_dir = home / "songs"
    sections_home = home / "sections"

    def make_command(_home: Path, model: str) -> list[str]:
        wrapper = tmp_path / f"run_{model}.py"
        if not wrapper.exists():
            wrapper.write_text(
                f"import os, runpy\nos.environ['FAKE_MODEL'] = {model!r}\nrunpy.run_path({str(script)!r}, run_name='__main__')\n",
                encoding="utf-8",
            )
        return [sys.executable, str(wrapper)]

    ready_models: dict[str, str] = {"songformer": "sf-1", "allinone": "ai-1"}
    room_ok = [True]

    def make_sections(**overrides) -> sections.SectionWork:
        kwargs = dict(
            address=address,
            key=KEY,
            home=sections_home,
            ready=lambda _h: dict(ready_models),
            command=make_command,
            install=lambda _h, _s: None,
            check_room=lambda: room_ok[0],
            clock=lambda: fake_clock[0],
        )
        kwargs.update(overrides)
        return sections.SectionWork(**kwargs)

    def make_worker(sec_work: sections.SectionWork | None = None, managed: bool = False) -> loop.Worker:
        return loop.Worker(
            address,
            KEY,
            work_dir,
            split,
            beats,
            fetch,
            managed=managed,
            sections=sec_work,
        )

    def runs_for(song_id: str) -> list[dict]:
        with database.read() as db:
            rows = db.execute(
                "SELECT model, version, raw, seconds, device, peak_mib FROM section_runs WHERE song_id = ? ORDER BY rowid",
                (song_id,),
            ).fetchall()
        return [dict(row) for row in rows]

    def tries_for(song_id: str) -> list[dict]:
        with database.read() as db:
            rows = db.execute(
                "SELECT model, version, task, tries, not_before, reason FROM section_tries WHERE song_id = ? ORDER BY model",
                (song_id,),
            ).fetchall()
        return [dict(row) for row in rows]

    yield SimpleNamespace(
        address=address,
        database=database,
        library=library,
        queue=queue,
        nas_sections=nas_sections,
        home=home,
        work_dir=work_dir,
        sections_home=sections_home,
        add_song=add_song,
        splits=splits,
        during_split=during_split,
        ready_models=ready_models,
        room_ok=room_ok,
        clock=fake_clock,
        advance=advance,
        set_modes=set_modes,
        finder_calls=finder_calls,
        make_command=make_command,
        make_sections=make_sections,
        make_worker=make_worker,
        runs_for=runs_for,
        tries_for=tries_for,
        pids_file=pids_file,
        started_file=started_file,
        go_file=go_file,
        tmp_path=tmp_path,
    )
    server.should_exit = True
    thread.join(5)
    database.close()


def test_order_against_songs_caching_and_arguments(env, monkeypatch):
    # Track which part URLs are actually downloaded from the NAS.
    fetched_parts: list[str] = []
    real_part = env.nas_sections.part

    def spy_part(task: str, part: str, index: str) -> Path:
        fetched_parts.append(f"{part}/{index}")
        return real_part(task, part, index)

    monkeypatch.setattr(env.nas_sections, "part", spy_part)

    first = env.add_song("Band - First.wav")
    time.sleep(0.02)
    second = env.add_song("Band - Second.wav")

    sec = env.make_sections()
    worker = env.make_worker(sec)

    # Songs always split before any section task runs.
    assert worker.run_once()
    assert worker.run_once()
    assert env.library.get(first)["status"] == "ready"
    assert env.library.get(second)["status"] == "ready"
    assert env.finder_calls() == []
    assert list(env.work_dir.iterdir()) == []

    # First idle pass: room look #1 passes, offers only drums -> claims newest song's drums.
    assert worker.run_once()
    calls = env.finder_calls()
    assert len(calls) == 1
    assert calls[0]["model"] == "drums"
    assert calls[0]["device"] == "cpu"
    assert calls[0]["limit"] == 5120
    assert calls[0]["omp"] == "2"
    assert calls[0]["beats"] == [{"t": i * 0.5, "down": i % 4 == 0} for i in range(12)]
    assert calls[0]["files"] == ["drums/0000.flac", "drums/0001.flac"]
    assert fetched_parts == ["drums/0000", "drums/0001"]
    assert list(env.work_dir.iterdir()) == []  # nothing ever placed into Worker.work_dir

    # Advance 10s for room look #2 -> claims songformer for newest song, reusing cached drums pieces!
    env.advance(10)
    fetched_parts.clear()
    assert worker.run_once()
    calls = env.finder_calls()
    assert len(calls) == 2
    assert calls[1]["model"] == "songformer"
    assert calls[1]["device"] == "cuda"
    assert calls[1]["models_dir"] == str(env.sections_home / "models" / "songformer-sf-1")
    assert len(calls[1]["files"]) == 6 * piece_count(FRAMES)
    # drums pieces were already on disk so only the other 5 parts were fetched.
    assert not any(p.startswith("drums/") for p in fetched_parts)
    assert len(fetched_parts) == 5 * piece_count(FRAMES)

    # First song's drums, then songformer; old song's audio folder is evicted.
    assert worker.run_once()  # first drums (look #1)
    assert [p.name for p in (env.sections_home / "audio").iterdir()] == [first]
    env.advance(10)
    assert worker.run_once()  # first songformer (look #2)

    # Now allinone for newest song, then first song.
    assert not worker.run_once()  # look #1, no drums left -> 204
    env.advance(10)
    assert worker.run_once()  # second allinone
    assert [p.name for p in (env.sections_home / "audio").iterdir()] == [second]
    assert not worker.run_once()  # look #1
    env.advance(10)
    assert worker.run_once()  # first allinone

    # Nothing left.
    assert not worker.run_once()
    env.advance(10)
    assert not worker.run_once()

    assert [r["model"] for r in env.runs_for(second)] == ["drums", "songformer", "allinone"]
    assert [r["device"] for r in env.runs_for(second)] == ["cpu", "cuda", "cuda"]
    assert [r["model"] for r in env.runs_for(first)] == ["drums", "songformer", "allinone"]
    sec.close()


def test_all_exit_codes_and_invalid_results(env, monkeypatch, caplog):
    caplog.set_level(logging.WARNING, logger=sections.__name__)
    song = env.add_song()
    worker = env.make_worker()
    assert worker.run_once()

    sec = env.make_sections(ready=lambda _h: {"songformer": "sf-1", "allinone": "ai-1"})
    worker = env.make_worker(sec)

    # Exit code 3 -> memory, stderr tail logged.
    env.set_modes(drums="ok", songformer="memory", allinone="broken")
    assert worker.run_once()  # drums ok
    env.advance(10)
    assert worker.run_once()  # songformer memory (exit 3)
    tries = {t["model"]: t for t in env.tries_for(song)}
    assert tries["songformer"]["reason"] == "memory"
    assert tries["songformer"]["tries"] == 1
    assert "CUDA out of memory" in caplog.text

    # Non-zero exit code (1) -> broken.
    assert not worker.run_once()  # look #1
    env.advance(10)
    assert worker.run_once()  # allinone broken (exit 1)
    tries = {t["model"]: t for t in env.tries_for(song)}
    assert tries["allinone"]["reason"] == "broken"
    assert "unexpected crash" in caplog.text

    # Timeout -> slow.
    monkeypatch.setattr(sections, "RUN_LIMIT", 0.3)
    env.set_modes(songformer="slow", allinone="no_out")
    with env.database.use() as db:
        db.execute("UPDATE section_tries SET not_before = 0")
    assert not worker.run_once()
    env.advance(10)
    t0 = time.monotonic()
    assert worker.run_once()  # songformer slow
    assert time.monotonic() - t0 < 5
    tries = {t["model"]: t for t in env.tries_for(song)}
    assert tries["songformer"]["reason"] == "slow"
    assert tries["songformer"]["tries"] == 2
    assert "still thinking slowly" in caplog.text

    # Exit code 0 with missing out.json -> broken.
    monkeypatch.setattr(sections, "RUN_LIMIT", 30)
    assert not worker.run_once()
    env.advance(10)
    assert worker.run_once()  # allinone no_out
    tries = {t["model"]: t for t in env.tries_for(song)}
    assert tries["allinone"]["reason"] == "broken"
    assert tries["allinone"]["tries"] == 2

    # Exit code 0 with corrupt out.json -> broken.
    env.set_modes(songformer="bad_out", allinone="bad_raw")
    with env.database.use() as db:
        db.execute("UPDATE section_tries SET not_before = 0")
    assert not worker.run_once()
    env.advance(10)
    assert worker.run_once()  # songformer bad_out
    tries = {t["model"]: t for t in env.tries_for(song)}
    assert tries["songformer"]["reason"] == "broken"
    assert tries["songformer"]["tries"] == 3

    # Exit code 0 with raw refused by NAS (422) -> broken.
    assert not worker.run_once()
    env.advance(10)
    assert worker.run_once()  # allinone bad_raw -> NAS 422 -> reported broken
    tries = {t["model"]: t for t in env.tries_for(song)}
    assert tries["allinone"]["reason"] == "broken"
    assert tries["allinone"]["tries"] == 3
    sec.close()


def test_stopping_within_6s_for_waiting_song_kills_process_group(env, monkeypatch):
    # Use realistic 1s alive interval so stopping is well under 6s even without tiny polling.
    monkeypatch.setattr(sections, "ALIVE_EVERY", 0.2)
    monkeypatch.setattr(sections, "ROOM_LOOK_GAP", 0)
    first = env.add_song("Band - Ready.wav")
    assert env.make_worker().run_once()

    env.set_modes(drums="sleep_group")
    stopped_when: list[tuple[float, dict[str, bool]]] = []
    real_stopped = env.nas_sections.stopped

    def spy_stopped(task: str) -> None:
        pids = json.loads(env.pids_file.read_text(encoding="utf-8"))
        # Both parent and child must already be gone before stopped is answered.
        stopped_when.append((time.monotonic(), {k: _pid_alive(v) for k, v in pids.items()}))
        real_stopped(task)

    monkeypatch.setattr(env.nas_sections, "stopped", spy_stopped)

    sec = env.make_sections(ready=lambda _h: {})
    worker = env.make_worker(sec)
    thread = threading.Thread(target=worker.run, daemon=True)
    thread.start()
    try:
        _wait_until(lambda: env.pids_file.exists(), timeout=10)
        pids = json.loads(env.pids_file.read_text(encoding="utf-8"))
        assert _pid_alive(pids["parent"])
        assert _pid_alive(pids["child"])

        # Add a waiting song while drums is running!
        t0 = time.monotonic()
        second = env.add_song("Band - Urgent.wav")
        _wait_until(lambda: env.library.get(second)["status"] == "ready", timeout=10)
        elapsed = time.monotonic() - t0
        assert elapsed < 6.0
        assert stopped_when, "expected stopped call to NAS"
        stop_time, alive_at_stop = stopped_when[0]
        assert stop_time - t0 < 6.0
        assert alive_at_stop == {"parent": False, "child": False}
        assert not _pid_alive(pids["parent"])
        assert not _pid_alive(pids["child"])
        # Stopping didn't cost a try on the NAS.
        assert env.tries_for(first) == [] or env.tries_for(first)[0]["tries"] == 0
    finally:
        worker.stop.set()
        thread.join(10)
        assert not thread.is_alive()


def test_no_room_offers_only_drums_and_rechecks_after_ten_minutes(env):
    song = env.add_song()
    assert env.make_worker().run_once()

    looks = 0

    def check_room() -> bool:
        nonlocal looks
        looks += 1
        return env.room_ok[0]

    env.room_ok[0] = False
    sec = env.make_sections(check_room=check_room)
    worker = env.make_worker(sec)

    # No room -> checks once, offers only drums, sets 10-minute cooldown.
    assert worker.run_once()
    assert looks == 1
    assert [r["model"] for r in env.runs_for(song)] == ["drums"]

    # Within 10 minutes: doesn't even probe GPU again, offers only drums (204).
    env.advance(300)
    assert not worker.run_once()
    assert looks == 1

    # After 10 minutes, room is free on look #1, fails on look #2 -> another 10-minute wait.
    env.advance(300)
    env.room_ok[0] = True
    assert not worker.run_once()  # look #1 passes
    assert looks == 2
    env.advance(5)
    assert not worker.run_once()  # too early for look #2 (< 10s), doesn't probe or sleep
    assert looks == 2
    env.advance(5)
    env.room_ok[0] = False
    assert not worker.run_once()  # look #2 fails -> 10 min cooldown
    assert looks == 3

    env.advance(540)
    assert not worker.run_once()
    assert looks == 3

    # After another 10 minutes, both looks pass -> songformer runs!
    env.advance(60)
    env.room_ok[0] = True
    assert not worker.run_once()  # look #1
    assert looks == 4
    env.advance(10)
    assert worker.run_once()  # look #2 -> claims songformer!
    assert looks == 5
    assert [r["model"] for r in env.runs_for(song)] == ["drums", "songformer"]
    sec.close()


def test_a_model_that_fails_for_two_songs_is_left_out_until_a_restart(env):
    songs = [env.add_song(f"Band - {n}.wav") for n in ("One", "Two", "Three")]
    splitter = env.make_worker()
    for _ in songs:
        assert splitter.run_once()
    ready = {"songformer": "sf-1", "allinone": "ai-1"}
    env.set_modes(drums="ok", songformer="broken", allinone="ok")

    def work(sec) -> None:
        worker = env.make_worker(sec)
        for _ in range(60):
            worker.run_once()
            env.advance(10)

    first = env.make_sections(ready=lambda _h: ready)
    work(first)
    first.close()
    failed = [t for song in songs for t in env.tries_for(song) if t["tries"]]
    assert [(t["model"], t["tries"]) for t in failed] == [("songformer", 1)] * 2
    assert all({r["model"] for r in env.runs_for(song)} == {"drums", "allinone"} for song in songs)

    env.set_modes(drums="ok", songformer="ok", allinone="ok")
    with env.database.use() as db:
        db.execute("UPDATE section_tries SET not_before = 0")
    second = env.make_sections(ready=lambda _h: ready)
    work(second)
    second.close()
    assert all("songformer" in {r["model"] for r in env.runs_for(song)} for song in songs)


def test_a_full_disk_uses_up_no_tries(env, monkeypatch):
    song = env.add_song()
    assert env.make_worker().run_once()

    def full(*_args, **_kwargs):
        raise client.DiskError("No space left on device")

    monkeypatch.setattr(client.Nas, "section_part", full)
    sec = env.make_sections(ready=lambda _h: {})
    assert not env.make_worker(sec).run_once()
    assert not [t for t in env.tries_for(song) if t["tries"] or t["task"]]
    sec.close()


def test_nothing_to_find_asks_once_a_minute(env, monkeypatch):
    claims = 0
    real_claim = client.Nas.section_claim

    def counted(self, models):
        nonlocal claims
        claims += 1
        return real_claim(self, models)

    monkeypatch.setattr(client.Nas, "section_claim", counted)
    sec = env.make_sections(ready=lambda _h: {})
    worker = env.make_worker(sec)
    assert not worker.run_once()
    env.advance(59)
    assert not worker.run_once()
    assert claims == 1
    env.advance(1)
    assert not worker.run_once()
    assert claims == 2
    sec.close()


def test_room_probe_reads_nvidia_smi_and_meminfo(tmp_path, monkeypatch):
    meminfo = tmp_path / "meminfo"
    monkeypatch.setattr(sections, "MEMINFO", meminfo)

    def set_mem(kb: int) -> None:
        meminfo.write_text(f"MemTotal:       16000000 kB\nMemAvailable:   {kb} kB\n", encoding="utf-8")

    def fake_smi(stdout: str, returncode: int = 0):
        return lambda *_a, **_kw: SimpleNamespace(returncode=returncode, stdout=stdout)

    # Plenty of VRAM (7000 MiB), plenty of RAM (6000 MiB), low util (12%).
    set_mem(6000 * 1024)
    monkeypatch.setattr(sections.subprocess, "run", fake_smi("7000, 12\n"))
    assert sections.has_room() is True

    # Low VRAM (< 5888 MiB).
    monkeypatch.setattr(sections.subprocess, "run", fake_smi("5800, 5\n"))
    assert sections.has_room() is False

    # High GPU utilization (>= 30%).
    monkeypatch.setattr(sections.subprocess, "run", fake_smi("7000, 30\n"))
    assert sections.has_room() is False

    # Low RAM (< 4608 MiB).
    set_mem(4000 * 1024)
    monkeypatch.setattr(sections.subprocess, "run", fake_smi("7000, 5\n"))
    assert sections.has_room() is False

    # Unreadable nvidia-smi.
    set_mem(6000 * 1024)
    monkeypatch.setattr(sections.subprocess, "run", fake_smi("", returncode=1))
    assert sections.has_room() is False

    def missing_smi(*_a, **_kw):
        raise FileNotFoundError("nvidia-smi")

    monkeypatch.setattr(sections.subprocess, "run", missing_smi)
    assert sections.has_room() is False

    # Missing /proc/meminfo.
    meminfo.unlink()
    monkeypatch.setattr(sections.subprocess, "run", fake_smi("7000, 5\n"))
    assert sections.has_room() is False


@pytest.mark.parametrize("status", [404, 405])
def test_older_nas_waits_one_hour_without_disturbing_songs(env, monkeypatch, status):
    song = env.add_song()
    assert env.make_worker().run_once()

    claims = 0
    real_call = client.Nas._call

    def fake_call(self, method, path, *args, **kwargs):
        nonlocal claims
        if path == "/sections/claim":
            claims += 1
            if claims == 1:
                raise client.Rejected("Not there", status=status)
        return real_call(self, method, path, *args, **kwargs)

    monkeypatch.setattr(client.Nas, "_call", fake_call)

    sec = env.make_sections(ready=lambda _h: {})
    worker = env.make_worker(sec)

    # It is swallowed and starts a 1-hour cooldown.
    assert not worker.run_once()
    assert claims == 1

    # Songs still split normally during the cooldown.
    second = env.add_song("Band - Second.wav")
    assert worker.run_once()
    assert env.library.get(second)["status"] == "ready"
    assert claims == 1

    # Still in cooldown at 59 minutes.
    env.advance(3599)
    assert not worker.run_once()
    assert claims == 1

    # After 1 hour it asks again and succeeds.
    env.advance(1)
    assert worker.run_once()
    assert claims == 2
    assert len(env.runs_for(second)) == 1
    sec.close()


def test_errors_in_sections_are_caught_and_wait_ten_minutes(env, monkeypatch):
    song = env.add_song()
    assert env.make_worker().run_once()

    attempts = 0
    real_claim = client.Nas.section_claim

    def fail_claim(self, models):
        nonlocal attempts
        attempts += 1
        if attempts == 1:
            raise client.Refused("409 wrong sections protocol")
        if attempts == 2:
            raise client.DiskError("disk full")
        return real_claim(self, models)

    monkeypatch.setattr(client.Nas, "section_claim", fail_claim)

    sec = env.make_sections(ready=lambda _h: {})
    worker = env.make_worker(sec)

    # 409 Refused does NOT escape SectionWork.run_once!
    assert not worker.run_once()
    assert attempts == 1
    env.advance(599)
    assert not worker.run_once()
    assert attempts == 1

    # After 10 minutes, DiskError is also caught.
    env.advance(1)
    assert not worker.run_once()
    assert attempts == 2
    env.advance(600)
    assert worker.run_once()
    assert attempts == 3
    assert len(env.runs_for(song)) == 1
    sec.close()


def test_lost_connection_during_run_delivers_when_nas_returns(env, monkeypatch):
    song = env.add_song()
    assert env.make_worker().run_once()

    env.set_modes(drums="signal_and_wait")
    net_down = [False]
    real_send = client.Nas._send

    def flaky_send(self, method, path, body, headers):
        if net_down[0]:
            raise ConnectionResetError("network cut")
        return real_send(self, method, path, body, headers)

    monkeypatch.setattr(client.Nas, "_send", flaky_send)

    sec = env.make_sections(ready=lambda _h: {})
    result_holder: list[bool] = []
    stop = threading.Event()
    t = threading.Thread(target=lambda: result_holder.append(sec.run_once(stop)), daemon=True)
    t.start()
    try:
        _wait_until(lambda: env.started_file.exists(), timeout=10)
        # Cut network while program is running; program must NOT be killed!
        net_down[0] = True
        time.sleep(0.25)
        env.go_file.write_text("1", encoding="utf-8")
        time.sleep(0.25)
        # Still retrying delivery while NAS is offline.
        assert t.is_alive()
        net_down[0] = False
        t.join(10)
        assert not t.is_alive()
        assert result_holder == [True]
        assert [r["model"] for r in env.runs_for(song)] == ["drums"]
    finally:
        net_down[0] = False
        stop.set()
        t.join(5)
        sec.close()


def test_lost_connection_drops_result_after_deliver_limit(env, monkeypatch):
    monkeypatch.setattr(sections, "DELIVER_LIMIT", 0.25)
    song = env.add_song()
    assert env.make_worker().run_once()

    env.set_modes(drums="signal_and_wait")
    net_down = [False]
    real_send = client.Nas._send

    def flaky_send(self, method, path, body, headers):
        if net_down[0]:
            raise ConnectionResetError("network cut")
        return real_send(self, method, path, body, headers)

    monkeypatch.setattr(client.Nas, "_send", flaky_send)

    sec = env.make_sections(ready=lambda _h: {})
    stop = threading.Event()
    t = threading.Thread(target=lambda: sec.run_once(stop), daemon=True)
    t.start()
    try:
        _wait_until(lambda: env.started_file.exists(), timeout=10)
        net_down[0] = True
        env.go_file.write_text("1", encoding="utf-8")
        t.join(5)
        assert not t.is_alive()
        # Result was dropped after DELIVER_LIMIT without hanging.
        assert env.runs_for(song) == []
    finally:
        net_down[0] = False
        stop.set()
        t.join(5)
        sec.close()


def test_restart_halfway_reuses_downloaded_pieces_and_finishes(env, monkeypatch):
    song = env.add_song()
    assert env.make_worker().run_once()

    fetched: list[str] = []
    real_part = client.Nas.section_part

    class PowerCut(BaseException):
        pass

    crash_once = [True]

    def spy_part(self, task: str, part: str, index: int, target: Path) -> None:
        fetched.append(f"{part}/{index:04d}")
        if crash_once[0] and len(fetched) == 2:
            crash_once[0] = False
            # Simulate an ungraceful worker crash leaving a half-written .part file and an open NAS task.
            target.write_bytes(b"half")
            raise PowerCut
        real_part(self, task, part, index, target)

    monkeypatch.setattr(client.Nas, "section_part", spy_part)

    # First worker downloads piece 0, crashes abruptly on piece 1 without calling stopped.
    sec1 = env.make_sections(ready=lambda _h: {})
    with pytest.raises(PowerCut):
        sec1.run_once(threading.Event())
    assert (env.sections_home / "audio" / song / "drums" / "0000.flac").is_file()
    assert not list((env.sections_home / "audio" / song / "drums").glob("*.part"))
    assert list(env.work_dir.iterdir()) == []
    sec1.close()

    # Restarted worker reclaims the task, reuses piece 0, fetches only piece 1, and finishes.
    fetched.clear()
    sec2 = env.make_sections(ready=lambda _h: {})
    assert sec2.run_once(threading.Event())
    assert fetched == ["drums/0001"]
    assert [r["model"] for r in env.runs_for(song)] == ["drums"]
    sec2.close()


def test_alive_stops_during_piece_fetching_for_waiting_song(env, monkeypatch):
    monkeypatch.setattr(sections, "ALIVE_EVERY", 0.05)
    first = env.add_song("Band - Ready.wav")
    assert env.make_worker().run_once()

    piece_started = threading.Event()
    release_piece = threading.Event()
    real_part = client.Nas.section_part
    calls = 0

    def slow_first_piece(self, task: str, part: str, index: int, target: Path) -> None:
        nonlocal calls
        calls += 1
        real_part(self, task, part, index, target)
        if calls == 1:
            piece_started.set()
            release_piece.wait(timeout=5)

    monkeypatch.setattr(client.Nas, "section_part", slow_first_piece)

    sec = env.make_sections(ready=lambda _h: {})
    stop = threading.Event()
    done: list[bool] = []
    t = threading.Thread(target=lambda: done.append(sec.run_once(stop)), daemon=True)
    t.start()
    try:
        assert piece_started.wait(timeout=5)
        # Add a waiting song while piece 0 is still finishing -> alive sees stop=True!
        env.add_song("Band - Waiting.wav")
        time.sleep(0.15)
        release_piece.set()
        t.join(5)
        assert not t.is_alive()
        assert done == [True]
        # Piece 1 was never downloaded because alive stopped the fetch, and no try was charged.
        assert calls == 1
        assert env.tries_for(first) == [] or env.tries_for(first)[0]["tries"] == 0
    finally:
        release_piece.set()
        stop.set()
        t.join(5)
        sec.close()


def test_song_splits_while_installing_and_drain_stops_install(env):
    install_started = threading.Event()
    install_stopped = threading.Event()

    def slow_install(_home: Path, stop: threading.Event) -> None:
        install_started.set()
        stop.wait(30)
        install_stopped.set()

    sec = env.make_sections(ready=lambda _h: {}, install=slow_install)
    worker = env.make_worker(sec, managed=True)
    thread = threading.Thread(target=worker.run, daemon=True)
    thread.start()
    try:
        assert install_started.wait(timeout=5)
        # Split a song while install is running in the background.
        song = env.add_song()
        _wait_until(lambda: env.library.get(song)["status"] == "ready", timeout=10)
        assert not install_stopped.is_set()

        # Drain stops both the install thread and the worker.
        worker.drain.write_text("{}", encoding="utf-8")
        assert install_stopped.wait(timeout=5)
        thread.join(5)
        assert not thread.is_alive()
    finally:
        worker.stop.set()
        thread.join(5)


def test_drain_kills_running_section_task_and_reports_stopped(env, monkeypatch):
    monkeypatch.setattr(sections, "ALIVE_EVERY", 0.2)
    song = env.add_song()
    assert env.make_worker().run_once()

    env.set_modes(drums="sleep_group")
    sec = env.make_sections(ready=lambda _h: {})
    worker = env.make_worker(sec, managed=True)
    exit_code: list[int] = []
    thread = threading.Thread(target=lambda: exit_code.append(worker.run()), daemon=True)
    thread.start()
    try:
        _wait_until(lambda: env.pids_file.exists(), timeout=10)
        pids = json.loads(env.pids_file.read_text(encoding="utf-8"))
        worker.drain.write_text("{}", encoding="utf-8")
        thread.join(5)
        assert not thread.is_alive()
        assert exit_code == [42]
        assert not _pid_alive(pids["parent"])
        assert not _pid_alive(pids["child"])
        assert env.tries_for(song) == [] or env.tries_for(song)[0]["tries"] == 0
    finally:
        worker.stop.set()
        thread.join(5)


def test_drums_offered_without_installed_models_and_default_command(env):
    assert sections._default_command(env.sections_home, "drums") == [
        sys.executable,
        "-m",
        "stemapp.worker.find_drums",
    ]
    song = env.add_song()
    assert env.make_worker().run_once()

    # Even with no models installed and no GPU room, drums v1 is offered and runs on cpu.
    sec = env.make_sections(
        ready=lambda _h: {},
        check_room=lambda: False,
    )
    try:
        assert sec.run_once(threading.Event())
        runs = env.runs_for(song)
        assert len(runs) == 1
        assert (runs[0]["model"], runs[0]["version"], runs[0]["device"]) == ("drums", "1", "cpu")
    finally:
        sec.close()


def test_standin_run_worker_finder_writes_valid_output(tmp_path):
    parts = tmp_path / "parts"
    (parts / "drums").mkdir(parents=True)
    wave = np.zeros((44100 * 6, 2), dtype=np.int16)
    sf.write(parts / "drums" / "0000.flac", wave, 44100)
    (parts / "beats.json").write_text(json.dumps([{"t": i * 0.5, "down": i % 4 == 0} for i in range(12)]))

    run_worker = Path(__file__).resolve().parents[1] / "run_worker.py"
    for model in ("drums", "songformer", "allinone"):
        out = tmp_path / f"{model}.json"
        res = subprocess.run(
            [sys.executable, str(run_worker), "--find", model, str(parts), str(out), str(tmp_path), "cpu", "5120"],
            capture_output=True,
            text=True,
            timeout=15,
            check=False,
        )
        assert res.returncode == 0, res.stderr
        data = json.loads(out.read_text(encoding="utf-8"))
        assert set(data) == {"raw", "seconds", "peakMiB"}
        if model == "drums":
            assert set(data["raw"]) == {"changes", "fills"}
        else:
            assert len(data["raw"]["segments"]) >= 2
            assert data["raw"]["segments"][0]["start"] == 0.0
