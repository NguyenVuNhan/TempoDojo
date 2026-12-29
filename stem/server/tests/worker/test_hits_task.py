"""Tests for installing, offering, running, and stopping CPU hits finder tasks."""

from __future__ import annotations

import ctypes
import hashlib
import http.server
import json
import logging
import os
import re
import shutil
import socketserver
import sys
import threading
import time
from pathlib import Path
from types import SimpleNamespace
from urllib.parse import urlsplit

import numpy as np
import pytest
import soundfile as sf
import uvicorn

from stemapp.nas.app import build
from stemapp.nas.config import Config
from stemapp.nas.guard import WORKER_KEY
from stemapp.nas.people import fingerprint
from stemapp.shared import PARTS
from stemapp.worker import client, loop, process, section_envs, sections

KEY = "the-worker-key"
FRAMES = 300_000  # ~6.8 seconds -> 2 pieces


class _ByteServer:
    """Local HTTP server serving stand-in model files without touching the network."""

    def __init__(self) -> None:
        self.files: dict[str, bytes] = {}
        self.requests: list[str] = []
        outer = self

        class Handler(http.server.BaseHTTPRequestHandler):
            def do_GET(self) -> None:  # noqa: N802
                outer.requests.append(self.path)
                body = outer.files.get(self.path)
                if body is None:
                    self.send_response(404)
                    self.end_headers()
                    return
                self.send_response(200)
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, *_args: object) -> None:
                pass

        class Server(socketserver.ThreadingMixIn, http.server.HTTPServer):
            daemon_threads = True
            allow_reuse_address = True

        self._server = Server(("127.0.0.1", 0), Handler)
        self.port = self._server.server_address[1]
        self._thread = threading.Thread(target=self._server.serve_forever, daemon=True)
        self._thread.start()

    def add(self, name: str, data: bytes, *, licence: str = "CC BY-NC-SA 4.0") -> section_envs.ModelFile:
        path = "/" + name.lstrip("/")
        self.files[path] = data
        return section_envs.ModelFile(
            url=f"http://127.0.0.1:{self.port}{path}",
            path=name,
            size=len(data),
            sha256=hashlib.sha256(data).hexdigest(),
            licence=licence,
        )

    def close(self) -> None:
        self._server.shutdown()
        self._server.server_close()


class _FakeHitsNas:
    """Minimal local NAS server for testing CPU hits claims, part downloads, limits and delivery."""

    def __init__(self, flac_bytes: bytes, claims: list[dict]) -> None:
        self.flac_bytes = flac_bytes
        self.pending_claims = list(claims)
        self.offered: list[dict[str, str]] = []
        self.parts_fetched: list[str] = []
        self.done_payloads: list[dict] = []
        self.failed_reasons: list[str] = []
        self.stopped_tasks: list[str] = []
        outer = self

        class Handler(http.server.BaseHTTPRequestHandler):
            def _read_json(self) -> dict:
                length = int(self.headers.get("Content-Length", "0"))
                return json.loads(self.rfile.read(length).decode("utf-8")) if length else {}

            def _send_json(self, status: int, body: dict | None = None) -> None:
                self.send_response(status)
                if body is None:
                    self.end_headers()
                    return
                encoded = json.dumps(body).encode("utf-8")
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(encoded)))
                self.end_headers()
                self.wfile.write(encoded)

            def do_POST(self) -> None:  # noqa: N802
                path = urlsplit(self.path).path
                if path == "/worker/sections/claim":
                    body = self._read_json()
                    models = body.get("models", {})
                    outer.offered.append(dict(models))
                    for idx, item in enumerate(outer.pending_claims):
                        if item["model"] in models:
                            claim = outer.pending_claims.pop(idx)
                            claim = {**claim, "version": models[item["model"]]}
                            self._send_json(200, claim)
                            return
                    self._send_json(204)
                    return
                if path.endswith("/alive"):
                    self._send_json(200, {"stop": False})
                    return
                if path.endswith("/done"):
                    outer.done_payloads.append(self._read_json())
                    self._send_json(200, {"ok": True})
                    return
                if path.endswith("/failed"):
                    outer.failed_reasons.append(self._read_json()["reason"])
                    self._send_json(200, {"ok": True})
                    return
                if path.endswith("/stopped"):
                    outer.stopped_tasks.append(path)
                    self._send_json(200, {"ok": True})
                    return
                self._send_json(404)

            def do_GET(self) -> None:  # noqa: N802
                path = urlsplit(self.path).path
                prefix = "/worker/sections/"
                if path.startswith(prefix) and "/parts/" in path:
                    rel = path.split("/parts/", 1)[1]
                    outer.parts_fetched.append(rel)
                    self.send_response(200)
                    self.send_header("Content-Length", str(len(outer.flac_bytes)))
                    self.end_headers()
                    self.wfile.write(outer.flac_bytes)
                    return
                self._send_json(404)

            def log_message(self, *_args: object) -> None:
                pass

        class Server(socketserver.ThreadingMixIn, http.server.HTTPServer):
            daemon_threads = True
            allow_reuse_address = True

        self._server = Server(("127.0.0.1", 0), Handler)
        self.address = f"http://127.0.0.1:{self._server.server_address[1]}"
        self._thread = threading.Thread(target=self._server.serve_forever, daemon=True)
        self._thread.start()

    def close(self) -> None:
        self._server.shutdown()
        self._server.server_close()


STANDIN_HITS_SCRIPT = r"""
import json, os, subprocess, sys, time
from pathlib import Path

parts, out, models = Path(sys.argv[1]), Path(sys.argv[2]), Path(sys.argv[3])
device, limit = sys.argv[4], int(sys.argv[5])
mode = os.environ.get("STANDIN_MODE", "ok")
log_path = os.environ.get("STANDIN_LOG")

if log_path:
    files = sorted(p.relative_to(parts).as_posix() for p in parts.rglob("*.flac"))
    record = {
        "device": device,
        "limit": limit,
        "omp": os.environ.get("OMP_NUM_THREADS"),
        "models_dir": str(models),
        "files": files,
    }
    with Path(log_path).open("a", encoding="utf-8") as fh:
        fh.write(json.dumps(record) + "\n")

if mode == "slow":
    sys.stderr.write("standin hits still running...\n")
    sys.stderr.flush()
    time.sleep(60)
    sys.exit(0)

if mode == "sleep_group":
    child = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(60)"])
    Path(os.environ["STANDIN_PIDS"]).write_text(
        json.dumps({"parent": os.getpid(), "child": child.pid}), encoding="utf-8"
    )
    time.sleep(60)
    sys.exit(0)

raw = {
    "format": 1,
    "hits": [[0.5, "kick", 0.9, 0.95], [1.0, "snare", 0.85, 0.9]],
    "doubt": None,
    "heard": {"loudnessDb": {"kick": -10.0, "snare": -11.0}},
}
payload = {"raw": raw, "seconds": 0.12, "peakMiB": 128}
tmp = out.with_name(out.name + ".part")
tmp.write_text(json.dumps(payload), encoding="utf-8")
tmp.replace(out)
"""


def _no_retry_stop() -> threading.Event:
    stop = threading.Event()
    real_wait = stop.wait

    def bounded_wait(timeout: float | None = None) -> bool:
        if timeout is None or timeout > 10:
            raise AssertionError(f"unexpected long wait: {timeout}s")
        return real_wait(timeout)

    stop.wait = bounded_wait  # type: ignore[method-assign]
    return stop


def _pid_alive(pid: int) -> bool:
    if sys.platform == "win32":
        kernel32 = ctypes.windll.kernel32
        handle = kernel32.OpenProcess(0x1000, False, pid)
        if not handle:
            return False
        try:
            code = ctypes.c_ulong()
            if not kernel32.GetExitCodeProcess(handle, ctypes.byref(code)):
                return False
            return code.value == 259
        finally:
            kernel32.CloseHandle(handle)
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    return True


def _wait_until(predicate, timeout: float = 10.0, step: float = 0.02) -> None:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if predicate():
            return
        time.sleep(step)
    raise AssertionError(f"condition not met within {timeout}s")


def _make_flac_bytes(tmp_path: Path) -> bytes:
    path = tmp_path / "sample.flac"
    wave = np.zeros((44100, 2), dtype=np.int16)
    sf.write(path, wave, 44100, subtype="PCM_16")
    return path.read_bytes()


def test_hits_finder_metadata_and_licence_comment():
    hits_finders = [f for f in section_envs.FINDERS if f.model.startswith("hits.")]
    assert len(hits_finders) == 1
    finder = hits_finders[0]

    assert finder.project == ""
    assert finder.device == "cpu"
    assert finder.parts == PARTS
    assert finder.program == "find_hits.py"
    assert (Path(section_envs.__file__).resolve().parent / finder.program).is_file()
    assert len(finder.files) == 1

    mf = finder.files[0]
    assert mf.url.startswith("https://")
    assert "main" not in mf.url
    commit_match = re.search(r"/resolve/([0-9a-f]{40})/", mf.url)
    assert commit_match is not None
    assert finder.version == f"{commit_match.group(1)[:7]}-2"
    assert mf.size == 2_171_762
    assert mf.sha256 == "189ca3c2bc7339a5f0fdc0bb11069d4bcc4fafabd142e945228c368c379b6227"
    assert mf.licence == "CC BY-NC-SA 4.0"

    # The non-commercial licence warning must stand directly above the entry in section_envs.py.
    source = Path(section_envs.__file__).read_text(encoding="utf-8")
    entry_pos = source.index(f'model="{finder.model}"')
    preceding = source[max(0, entry_pos - 300) : entry_pos]
    assert "Before TempoDojo is sold" in preceding
    assert "drafts deleted" in preceding


def test_hits_install_uses_worker_python_without_sections_dir_or_20gb_check(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    server = _ByteServer()
    try:
        model_file = server.add("hits_model.onnx", b"standin-onnx-model-bytes")
        finder = section_envs.Finder(
            model="hits.standin",
            version="abc1234-1",
            program="find_hits.py",
            project="",
            device="cpu",
            parts=PARTS,
            files=(model_file,),
        )
        monkeypatch.setattr(section_envs, "FINDERS", (finder,))
        monkeypatch.setattr(section_envs, "SECTIONS_DIR", tmp_path / "no-sections-dir")
        # Far below the 20 GB threshold: project="" must not be blocked by it.
        monkeypatch.setattr(
            section_envs.shutil,
            "disk_usage",
            lambda _path: SimpleNamespace(total=10 * 1024**3, used=9 * 1024**3, free=1 * 1024**3),
        )

        home = tmp_path / "home"
        assert section_envs.ready(home) == {}

        section_envs.install(home, _no_retry_stop())

        assert section_envs.ready(home) == {"hits.standin": "abc1234-1"}
        assert not (home / "envs").exists()
        assert (home / "models" / "hits.standin-abc1234-1" / "hits_model.onnx").read_bytes() == b"standin-onnx-model-bytes"

        cmd = section_envs.command(home, "hits.standin")
        assert cmd[0] == sys.executable
        assert Path(cmd[1]).name == "find_hits.py"
        assert Path(cmd[1]).is_file()
    finally:
        server.close()


def test_low_disk_still_installs_hits_model_before_waiting_for_env_models(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
):
    server = _ByteServer()
    try:
        sections_dir = tmp_path / "sections"
        gpu_proj = sections_dir / "gpu_model"
        gpu_proj.mkdir(parents=True)
        (gpu_proj / "uv.lock").write_text("version = 1\n", encoding="utf-8")

        hits_file = server.add("hits_model.onnx", b"small-hits-model")
        gpu_file = server.add("gpu_weights.bin", b"large-gpu-model")
        finders = (
            section_envs.Finder(
                model="gpu_model",
                version="g1",
                program="find_songformer.py",
                project="gpu_model",
                device="cuda",
                parts=PARTS,
                files=(gpu_file,),
            ),
            section_envs.Finder(
                model="hits.standin",
                version="h1",
                program="find_hits.py",
                project="",
                device="cpu",
                parts=PARTS,
                files=(hits_file,),
            ),
        )
        monkeypatch.setattr(section_envs, "FINDERS", finders)
        monkeypatch.setattr(section_envs, "SECTIONS_DIR", sections_dir)
        monkeypatch.setattr(
            section_envs.shutil,
            "disk_usage",
            lambda _path: SimpleNamespace(total=20 * 1024**3, used=15 * 1024**3, free=5 * 1024**3),
        )
        caplog.set_level(logging.WARNING, logger=section_envs.__name__)

        waits: list[float] = []
        stop = threading.Event()
        real_wait = stop.wait

        def stop_on_day_wait(timeout: float | None = None) -> bool:
            if timeout is not None and timeout >= 60:
                waits.append(timeout)
                stop.set()
                return True
            return real_wait(timeout)

        stop.wait = stop_on_day_wait  # type: ignore[method-assign]
        home = tmp_path / "home"
        section_envs.install(home, stop)

        assert section_envs.ready(home) == {"hits.standin": "h1"}
        assert waits == [section_envs.DISK_RETRY_WAIT]
        assert any("20 GB" in record.getMessage() for record in caplog.records)
        assert server.requests == ["/hits_model.onnx"]
    finally:
        server.close()


@pytest.mark.parametrize("corrupt_bytes", [b"standin-onnx-model-XXXX!", b"short"])
def test_hits_wrong_sha256_is_rejected_and_not_ready(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, corrupt_bytes: bytes
):
    server = _ByteServer()
    try:
        good = b"standin-onnx-model-bytes"
        model_file = server.add("hits_model.onnx", good)
        server.files["/hits_model.onnx"] = corrupt_bytes
        finder = section_envs.Finder(
            model="hits.standin",
            version="abc1234-1",
            program="find_hits.py",
            project="",
            device="cpu",
            parts=PARTS,
            files=(model_file,),
        )
        monkeypatch.setattr(section_envs, "FINDERS", (finder,))
        monkeypatch.setattr(section_envs, "SECTIONS_DIR", tmp_path / "no-sections-dir")

        waits: list[float] = []
        stop = threading.Event()
        real_wait = stop.wait

        def stop_on_retry(timeout: float | None = None) -> bool:
            if timeout is not None and timeout >= 60:
                waits.append(timeout)
                stop.set()
                return True
            return real_wait(timeout)

        stop.wait = stop_on_retry  # type: ignore[method-assign]
        home = tmp_path / "home"
        section_envs.install(home, stop)

        assert waits == [section_envs.ERROR_RETRY_WAIT]
        assert section_envs.ready(home) == {}
        model_dir = home / "models" / "hits.standin-abc1234-1"
        assert not (model_dir / "ready.json").exists()
        assert not (model_dir / "hits_model.onnx").exists()
        assert not list(model_dir.rglob("*.part"))
    finally:
        server.close()


def test_no_room_on_card_still_offers_and_runs_cpu_hits_with_cpu_limits(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    hits_all = section_envs.Finder(
        model="hits.standin",
        version="h1",
        program="find_hits.py",
        project="",
        device="cpu",
        parts=PARTS,
        files=(),
    )
    hits_drums_only = section_envs.Finder(
        model="hits.drumsonly",
        version="d1",
        program="find_hits.py",
        project="",
        device="cpu",
        parts=("drums",),
        files=(),
    )
    gpu_finder = section_envs.Finder(
        model="songformer",
        version="sf-1",
        program="find_songformer.py",
        project="songformer",
        device="cuda",
        parts=PARTS,
        files=(),
    )
    monkeypatch.setattr(section_envs, "FINDERS", (gpu_finder, hits_all, hits_drums_only))

    script = tmp_path / "standin_hits.py"
    script.write_text(STANDIN_HITS_SCRIPT, encoding="utf-8")
    log_path = tmp_path / "calls.jsonl"
    monkeypatch.setenv("STANDIN_LOG", str(log_path))
    monkeypatch.setenv("STANDIN_MODE", "ok")

    flac_bytes = _make_flac_bytes(tmp_path)
    nas = _FakeHitsNas(
        flac_bytes,
        claims=[
            {"task": "t1", "song": "song-1", "model": "hits.standin", "pieces": 1, "beats": []},
            {"task": "t2", "song": "song-2", "model": "hits.drumsonly", "pieces": 1, "beats": []},
        ],
    )
    try:
        room_checks = 0

        def no_room() -> bool:
            nonlocal room_checks
            room_checks += 1
            return False

        sec = sections.SectionWork(
            nas.address,
            KEY,
            tmp_path / "sections_home",
            ready=lambda _h: {"songformer": "sf-1", "hits.standin": "h1", "hits.drumsonly": "d1"},
            command=lambda _h, _m: [sys.executable, str(script)],
            install=lambda _h, _s: None,
            check_room=no_room,
            clock=lambda: 1000.0,
        )
        try:
            assert sec.run_once(threading.Event())
            assert sec.run_once(threading.Event())
        finally:
            sec.close()

        # No GPU room -> songformer was never offered, yet both CPU hits finders were offered and ran.
        assert room_checks == 1
        assert len(nas.offered) == 2
        for offered in nas.offered:
            assert "songformer" not in offered
            assert offered["hits.standin"] == "h1"
            assert offered["hits.drumsonly"] == "d1"
            assert offered["drums"] == sections.DRUMS_VERSION

        calls = [json.loads(line) for line in log_path.read_text(encoding="utf-8").splitlines() if line]
        assert len(calls) == 2
        assert calls[0]["device"] == "cpu"
        assert calls[0]["limit"] == sections.CPU_LIMIT_MIB == 1536
        assert calls[0]["omp"] == "2"
        assert sorted(calls[0]["files"]) == sorted(f"{p}/0000.flac" for p in PARTS)

        # Second CPU finder declares parts=("drums",) -> downloads only drums.
        assert calls[1]["device"] == "cpu"
        assert calls[1]["limit"] == 1536
        assert calls[1]["files"] == ["drums/0000.flac"]

        assert len(nas.done_payloads) == 2
        assert all(p["device"] == "cpu" for p in nas.done_payloads)
        assert nas.done_payloads[0]["raw"]["format"] == 1
        assert len(nas.done_payloads[0]["raw"]["hits"]) == 2
        assert sections.CPU_RUN_LIMIT == 10 * 60
    finally:
        nas.close()


def test_cpu_run_limit_times_out_hits_task_as_slow(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    hits_finder = section_envs.Finder(
        model="hits.standin",
        version="h1",
        program="find_hits.py",
        project="",
        device="cpu",
        parts=("drums",),
        files=(),
    )
    monkeypatch.setattr(section_envs, "FINDERS", (hits_finder,))
    monkeypatch.setattr(sections, "CPU_RUN_LIMIT", 0.3)

    script = tmp_path / "standin_hits.py"
    script.write_text(STANDIN_HITS_SCRIPT, encoding="utf-8")
    monkeypatch.setenv("STANDIN_MODE", "slow")
    monkeypatch.delenv("STANDIN_LOG", raising=False)

    nas = _FakeHitsNas(
        _make_flac_bytes(tmp_path),
        claims=[{"task": "t-slow", "song": "song-1", "model": "hits.standin", "pieces": 1, "beats": []}],
    )
    try:
        sec = sections.SectionWork(
            nas.address,
            KEY,
            tmp_path / "sections_home",
            ready=lambda _h: {"hits.standin": "h1"},
            command=lambda _h, _m: [sys.executable, str(script)],
            install=lambda _h, _s: None,
            check_room=lambda: False,
            clock=lambda: 1000.0,
        )
        try:
            t0 = time.monotonic()
            assert sec.run_once(threading.Event())
            assert time.monotonic() - t0 < 5.0
        finally:
            sec.close()

        assert nas.failed_reasons == ["slow"]
    finally:
        nas.close()


def test_stopping_hits_task_within_6s_for_waiting_song(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setattr(client, "FIRST_WAIT", 0.02)
    monkeypatch.setattr(client, "LONGEST_WAIT", 0.05)
    monkeypatch.setattr(loop, "REPORT_EVERY", 0.05)
    monkeypatch.setattr(loop, "ASK_EVERY", 0.05)
    monkeypatch.setattr(sections, "ALIVE_EVERY", 0.2)

    hits_finder = section_envs.Finder(
        model="hits.standin",
        version="h1",
        program="find_hits.py",
        project="",
        device="cpu",
        parts=("drums",),
        files=(),
    )
    monkeypatch.setattr(section_envs, "FINDERS", (hits_finder,))

    config = Config(tmp_path / "nas", "https://songs.example.me")
    app, database, _, queue, *_, nas_sections = build(config)
    database.set(WORKER_KEY, fingerprint(KEY))
    server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=0, log_level="error", proxy_headers=False))
    srv_thread = threading.Thread(target=server.run, daemon=True)
    srv_thread.start()
    _wait_until(lambda: server.started, timeout=10)
    port = server.servers[0].sockets[0].getsockname()[1]
    address = f"http://127.0.0.1:{port}"
    library = queue._library

    # Pick the hits finder on this branch (step 5 wires hits.* picking on the NAS).
    def pick_hits(ready_songs, models, done, tries, _now):
        ver = models.get("hits.standin")
        if ver is None:
            return None
        for song in ready_songs:
            key = (song["id"], "hits.standin", ver)
            if key not in done and tries.get(key, (0, 0))[0] < 3:
                return song, "hits.standin", ver
        return None

    monkeypatch.setattr(nas_sections, "_pick", pick_hits)

    song_counter = [0]

    def add_song(name: str) -> str:
        song_counter[0] += 1
        tag = song_counter[0]
        t = np.arange(FRAMES) / 44100.0
        freq = 220.0 + tag * 137.0
        mod = 1.0 + 0.4 * np.sin(2.0 * np.pi * (1.5 + tag * 0.7) * t)
        wave = (8000 * mod * np.sin(2.0 * np.pi * freq * t)).astype(np.int16)
        wav = tmp_path / f"song_{tag}.wav"
        sf.write(wav, np.column_stack((wave, wave)), 44100, subtype="PCM_16")
        with wav.open("rb") as fh:
            return library.add(fh, name)["id"]

    def split(wav, out_dir, on_progress, stop):
        on_progress(50)
        if stop.is_set():
            raise process.Stopped
        for part in PARTS:
            shutil.copy2(wav, out_dir / f"{part}.wav")

    def beats(_wav, out_json, _stop):
        out_json.write_text(json.dumps([{"t": i * 0.5, "down": i % 4 == 0} for i in range(12)]))

    def fetch(_video, folder, _on_progress, _stop, _picture=True):
        raise AssertionError("unexpected fetch")

    script = tmp_path / "standin_hits.py"
    script.write_text(STANDIN_HITS_SCRIPT, encoding="utf-8")
    pids_file = tmp_path / "hits_pids.json"
    monkeypatch.setenv("STANDIN_MODE", "sleep_group")
    monkeypatch.setenv("STANDIN_PIDS", str(pids_file))
    monkeypatch.delenv("STANDIN_LOG", raising=False)

    stopped_when: list[tuple[float, dict[str, bool]]] = []
    real_stopped = nas_sections.stopped

    def spy_stopped(task: str) -> None:
        pids = json.loads(pids_file.read_text(encoding="utf-8"))
        stopped_when.append((time.monotonic(), {k: _pid_alive(v) for k, v in pids.items()}))
        real_stopped(task)

    monkeypatch.setattr(nas_sections, "stopped", spy_stopped)

    try:
        first = add_song("Band - Ready.wav")
        setup_worker = loop.Worker(address, KEY, tmp_path / "work" / "songs", split, beats, fetch)
        assert setup_worker.run_once()
        assert library.get(first)["status"] == "ready"

        sec = sections.SectionWork(
            address,
            KEY,
            tmp_path / "work" / "sections",
            ready=lambda _h: {"hits.standin": "h1"},
            command=lambda _h, _m: [sys.executable, str(script)],
            install=lambda _h, _s: None,
            check_room=lambda: False,
        )
        worker = loop.Worker(address, KEY, tmp_path / "work" / "songs", split, beats, fetch, sections=sec)
        w_thread = threading.Thread(target=worker.run, daemon=True)
        w_thread.start()
        try:
            _wait_until(lambda: pids_file.exists(), timeout=10)
            pids = json.loads(pids_file.read_text(encoding="utf-8"))
            assert _pid_alive(pids["parent"])
            assert _pid_alive(pids["child"])

            t0 = time.monotonic()
            urgent = add_song("Band - Urgent.wav")
            _wait_until(lambda: library.get(urgent)["status"] == "ready", timeout=10)
            elapsed = time.monotonic() - t0
            assert elapsed < 6.0
            assert stopped_when, "expected stopped report to NAS"
            stop_time, alive_at_stop = stopped_when[0]
            assert stop_time - t0 < 6.0
            assert alive_at_stop == {"parent": False, "child": False}
            assert not _pid_alive(pids["parent"])
            assert not _pid_alive(pids["child"])
            with database.read() as db:
                tries = db.execute(
                    "SELECT tries FROM section_tries WHERE song_id = ? AND model = 'hits.standin'", (first,)
                ).fetchall()
            assert tries == [] or tries[0]["tries"] == 0
        finally:
            worker.stop.set()
            w_thread.join(10)
            assert not w_thread.is_alive()
    finally:
        server.should_exit = True
        srv_thread.join(5)
        database.close()
