import hashlib
import http.server
import json
import logging
import re
import socketserver
import sys
import threading
import time
from pathlib import Path
from types import SimpleNamespace

import pytest

from stemapp.worker import section_envs

ROOT = Path(__file__).resolve().parents[3]


class _ByteServer:
    """Local HTTP server for testing file downloads without touching the network."""

    def __init__(self) -> None:
        self.files: dict[str, bytes] = {}
        self.requests: list[str] = []
        self.slow_path: str | None = None
        self.started_slow = threading.Event()
        self.release_slow = threading.Event()
        outer = self

        class Handler(http.server.BaseHTTPRequestHandler):
            def do_GET(self) -> None:  # noqa: N802
                outer.requests.append(self.path)
                if self.path == outer.slow_path:
                    self.send_response(200)
                    self.send_header("Content-Length", "1000000")
                    self.end_headers()
                    outer.started_slow.set()
                    try:
                        for _ in range(300):
                            if outer.release_slow.is_set():
                                break
                            self.wfile.write(b"x" * 1024)
                            self.wfile.flush()
                            time.sleep(0.1)
                    except OSError:
                        pass
                    return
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

    def url(self, name: str) -> str:
        return f"http://127.0.0.1:{self.port}/{name.lstrip('/')}"

    def add(self, name: str, data: bytes) -> section_envs.ModelFile:
        path = "/" + name.lstrip("/")
        self.files[path] = data
        return section_envs.ModelFile(
            url=self.url(name),
            path=name,
            size=len(data),
            sha256=hashlib.sha256(data).hexdigest(),
            licence="MIT",
        )

    def close(self) -> None:
        self.release_slow.set()
        self._server.shutdown()
        self._server.server_close()


FAKE_UV_SCRIPT = r"""
import json, os, shutil, sys, time, venv
from pathlib import Path

log_file = Path(os.environ["FAKE_UV_LOG"])
env_dir = Path(os.environ["UV_PROJECT_ENVIRONMENT"])
record = {
    "argv": sys.argv[1:],
    "cwd": os.getcwd(),
    "env": {
        "UV_PROJECT_ENVIRONMENT": os.environ.get("UV_PROJECT_ENVIRONMENT"),
        "UV_CACHE_DIR": os.environ.get("UV_CACHE_DIR"),
        "UV_LINK_MODE": os.environ.get("UV_LINK_MODE"),
        "UV_NO_CACHE": os.environ.get("UV_NO_CACHE"),
        "CUDA_VISIBLE_DEVICES": os.environ.get("CUDA_VISIBLE_DEVICES"),
    },
}
with log_file.open("a", encoding="utf-8") as f:
    f.write(json.dumps(record) + "\n")

mode = os.environ.get("FAKE_UV_MODE", "ok")
if mode == "sleep":
    Path(os.environ["FAKE_UV_STARTED"]).write_text("1", encoding="utf-8")
    time.sleep(60)
    sys.exit(0)
if mode == "fail":
    sys.stderr.write("uv failed on purpose\n")
    sys.exit(1)

if sys.platform == "win32" and (Path(sys.prefix) / "pyvenv.cfg").is_file():
    (env_dir / "Scripts").mkdir(parents=True, exist_ok=True)
    site = env_dir / "Lib" / "site-packages"
    site.mkdir(parents=True, exist_ok=True)
    shutil.copy2(Path(sys.prefix) / "pyvenv.cfg", env_dir / "pyvenv.cfg")
    shutil.copy2(sys.executable, env_dir / "Scripts" / "python.exe")
else:
    venv.EnvBuilder(with_pip=False, symlinks=(sys.platform != "win32")).create(env_dir)
    if sys.platform == "win32":
        site = env_dir / "Lib" / "site-packages"
    else:
        ver = f"python{sys.version_info.major}.{sys.version_info.minor}"
        site = env_dir / "lib" / ver / "site-packages"
    site.mkdir(parents=True, exist_ok=True)

if mode != "missing_import":
    for name in os.environ.get("FAKE_UV_MODULES", "").split(","):
        if name:
            (site / f"{name}.py").write_text("OK = True\n", encoding="utf-8")
"""


@pytest.fixture
def harness(tmp_path, monkeypatch):
    server = _ByteServer()
    sections = tmp_path / "sections"
    for name in ("songformer", "allinone"):
        project = sections / name
        project.mkdir(parents=True)
        (project / "pyproject.toml").write_text(f"[project]\nname = '{name}'\n", encoding="utf-8")
        (project / "uv.lock").write_text(f"version = 1\n# {name} lock\n", encoding="utf-8")

    uv_script = tmp_path / "fake_uv.py"
    uv_script.write_text(FAKE_UV_SCRIPT, encoding="utf-8")
    uv_log = tmp_path / "uv.jsonl"
    uv_started = tmp_path / "uv.started"

    sf_file1 = server.add("MuQ-large-msd-iter/config.json", b'{"muq": true}')
    sf_file2 = server.add("SongFormer/src/SongFormer/models/SongFormer.py", b"MODEL = 1\n")
    ai_rev = "379e5fd010b3fdd0ee8381ff8cbcfa51d70b5c19"
    ai_file = server.add(
        f"hub/models--taejunkim--allinone/snapshots/{ai_rev}/harmonix-fold0-0vra4ys2.pth",
        b"fold0-weights",
    )

    finders = (
        section_envs.Finder(
            model="songformer",
            version="v1",
            program="find_songformer.py",
            project="songformer",
            files=(sf_file1, sf_file2),
        ),
        section_envs.Finder(
            model="allinone",
            version="a1",
            program="find_allinone.py",
            project="allinone",
            files=(ai_file,),
        ),
    )

    monkeypatch.setattr(section_envs, "SECTIONS_DIR", sections)
    monkeypatch.setattr(section_envs, "FINDERS", finders)
    monkeypatch.setattr(section_envs, "_CHECK_IMPORTS", {"songformer": ("fake_sf",), "allinone": ("fake_ai",)})
    monkeypatch.setattr(section_envs, "UV_COMMAND", (sys.executable, str(uv_script)))
    monkeypatch.setenv("FAKE_UV_LOG", str(uv_log))
    monkeypatch.setenv("FAKE_UV_STARTED", str(uv_started))
    monkeypatch.setenv("FAKE_UV_MODULES", "fake_sf,fake_ai")
    monkeypatch.setenv("FAKE_UV_MODE", "ok")

    free_space = SimpleNamespace(bytes=50 * 1024**3)
    monkeypatch.setattr(
        section_envs.shutil,
        "disk_usage",
        lambda _path: SimpleNamespace(total=100 * 1024**3, used=50 * 1024**3, free=free_space.bytes),
    )

    def uv_calls() -> list[dict]:
        if not uv_log.exists():
            return []
        return [json.loads(line) for line in uv_log.read_text(encoding="utf-8").splitlines() if line]

    home = tmp_path / "work" / "sections"
    yield SimpleNamespace(
        home=home,
        sections=sections,
        server=server,
        finders=finders,
        uv_calls=uv_calls,
        uv_log=uv_log,
        uv_started=uv_started,
        free_space=free_space,
        ai_rev=ai_rev,
    )
    server.close()


def _lock_tag(sections: Path, project: str) -> str:
    return hashlib.sha256((sections / project / "uv.lock").read_bytes()).hexdigest()[:12]


def _no_retry_stop() -> threading.Event:
    """Fails fast instead of sleeping an hour if an unexpected install error occurs in a test."""
    stop = threading.Event()
    real_wait = stop.wait

    def bounded_wait(timeout: float | None = None) -> bool:
        if timeout is None or timeout > 10:
            raise AssertionError(f"unexpected long wait: {timeout}s")
        return real_wait(timeout)

    stop.wait = bounded_wait  # type: ignore[method-assign]
    return stop


def test_finders_metadata_and_pinned_urls():
    models = [f.model for f in section_envs.FINDERS]
    assert models == ["songformer", "allinone", "hits.adtof"]

    by_model = {f.model: f for f in section_envs.FINDERS}
    for finder in section_envs.FINDERS:
        assert finder.version
        assert (Path(section_envs.__file__).resolve().parent / finder.program).is_file()
        # Without a project a program runs in the worker's own Python.
        if finder.project:
            assert (ROOT / "sections" / finder.project / "pyproject.toml").is_file()
            assert (ROOT / "sections" / finder.project / "uv.lock").is_file()
        else:
            assert finder.device == "cpu"
        assert finder.files
        for mf in finder.files:
            assert mf.url.startswith("https://")
            assert "main" not in mf.url, f"unpinned URL: {mf.url}"
            assert not Path(mf.path).is_absolute()
            assert mf.size > 0
            assert re.fullmatch(r"[0-9a-f]{64}", mf.sha256), f"bad sha256 for {mf.path}"
            assert mf.licence

    sf_paths = {mf.path for mf in by_model["songformer"].files}
    assert {
        "MuQ-large-msd-iter/config.json",
        "MuQ-large-msd-iter/model.safetensors",
        "MusicFM/msd_stats.json",
        "MusicFM/pretrained_msd.pt",
        "SongFormer.safetensors",
        "facebook/wav2vec2-conformer-rope-large-960h-ft/config.json",
        "SongFormer/src/SongFormer/configs/SongFormer.yaml",
        "SongFormer/src/SongFormer/dataset/custom_types.py",
        "SongFormer/src/SongFormer/dataset/label2id.py",
        "SongFormer/src/SongFormer/models/SongFormer.py",
        "SongFormer/src/SongFormer/postprocessing/functional.py",
        "SongFormer/src/SongFormer/postprocessing/helpers.py",
        "SongFormer/src/third_party/musicfm/model/__init__.py",
        "SongFormer/src/third_party/musicfm/model/musicfm_25hz.py",
        "SongFormer/src/third_party/musicfm/modules/__init__.py",
        "SongFormer/src/third_party/musicfm/modules/conv.py",
        "SongFormer/src/third_party/musicfm/modules/features.py",
        "SongFormer/src/third_party/musicfm/modules/random_quantizer.py",
    } <= sf_paths
    muq_licences = {mf.licence for mf in by_model["songformer"].files if mf.path.startswith("MuQ-large-msd-iter/")}
    assert muq_licences == {"CC BY-NC 4.0"}

    ai_files = by_model["allinone"].files
    assert len(ai_files) == 8
    assert all(
        mf.path.startswith("hub/models--taejunkim--allinone/snapshots/") and mf.path.endswith(".pth")
        for mf in ai_files
    )
    assert all(mf.licence == "MIT" for mf in ai_files)


def test_fresh_install_makes_both_finders_ready(harness):
    assert section_envs.ready(harness.home) == {}

    stop = _no_retry_stop()
    section_envs.install(harness.home, stop)

    assert section_envs.ready(harness.home) == {"songformer": "v1", "allinone": "a1"}

    calls = harness.uv_calls()
    assert len(calls) == 2
    for call, name in zip(calls, ("songformer", "allinone"), strict=True):
        tag = _lock_tag(harness.sections, name)
        assert call["argv"] == ["sync", "--frozen", "--no-dev"]
        assert Path(call["cwd"]) == harness.sections / name
        assert Path(call["env"]["UV_PROJECT_ENVIRONMENT"]) == harness.home / "envs" / f"{name}-{tag}"
        assert Path(call["env"]["UV_CACHE_DIR"]) == harness.home / "cache"
        assert call["env"]["UV_LINK_MODE"] == "hardlink"
        assert call["env"]["UV_NO_CACHE"] == "0"
        assert call["env"]["CUDA_VISIBLE_DEVICES"] == ""
        assert (harness.home / "envs" / f"{name}-{tag}" / "ready.json").is_file()

    # Check model files, ready.json, and huggingface-hub refs/main layout for allinone.
    sf_models = harness.home / "models" / "songformer-v1"
    assert (sf_models / "ready.json").is_file()
    assert (sf_models / "MuQ-large-msd-iter" / "config.json").read_bytes() == b'{"muq": true}'
    ai_models = harness.home / "models" / "allinone-a1"
    assert (ai_models / "ready.json").is_file()
    assert (ai_models / "hub" / "models--taejunkim--allinone" / "refs" / "main").read_text(encoding="utf-8") == harness.ai_rev

    sf_cmd = section_envs.command(harness.home, "songformer")
    assert len(sf_cmd) == 2
    assert Path(sf_cmd[0]).is_file()
    assert Path(sf_cmd[0]).is_relative_to(harness.home / "envs" / f"songformer-{_lock_tag(harness.sections, 'songformer')}")
    assert Path(sf_cmd[1]).name == "find_songformer.py"

    # Running install again when everything is ready does nothing.
    harness.server.requests.clear()
    section_envs.install(harness.home, stop)
    assert len(harness.uv_calls()) == 2
    assert harness.server.requests == []


def test_half_finished_install_resumes_without_redownloading(harness):
    # Complete songformer first, then simulate an interrupted model download by deleting ready.json and file 2.
    section_envs.install(harness.home, _no_retry_stop())
    sf_models = harness.home / "models" / "songformer-v1"
    (sf_models / "ready.json").unlink()
    file2 = sf_models / "SongFormer/src/SongFormer/models/SongFormer.py"
    file2.unlink()
    leftover_part = file2.with_name(f".{file2.name}.part")
    leftover_part.write_bytes(b"half")

    assert section_envs.ready(harness.home) == {"allinone": "a1"}

    harness.server.requests.clear()
    uv_before = len(harness.uv_calls())
    section_envs.install(harness.home, _no_retry_stop())

    assert len(harness.uv_calls()) == uv_before  # env was already ready
    assert harness.server.requests == ["/SongFormer/src/SongFormer/models/SongFormer.py"]
    assert not leftover_part.exists()
    assert file2.read_bytes() == b"MODEL = 1\n"
    assert section_envs.ready(harness.home) == {"songformer": "v1", "allinone": "a1"}


def test_wrong_sha256_fails_leaves_no_ready_and_retries_after_an_hour(harness):
    # Corrupt one file on the server with same size, wrong SHA-256.
    good = b'{"muq": true}'
    bad = b'{"muq": XXXX}'
    assert len(good) == len(bad)
    harness.server.files["/MuQ-large-msd-iter/config.json"] = bad

    waits: list[float] = []
    stop = threading.Event()
    real_wait = stop.wait

    def fake_wait(timeout: float | None = None) -> bool:
        if timeout is not None and timeout >= 60:
            waits.append(timeout)
            if len(waits) > 1:
                stop.set()
                return True
            # Fix the server on retry so the second pass succeeds.
            harness.server.files["/MuQ-large-msd-iter/config.json"] = good
            return False
        return real_wait(timeout)

    stop.wait = fake_wait  # type: ignore[method-assign]
    section_envs.install(harness.home, stop)

    assert waits == [section_envs.ERROR_RETRY_WAIT]
    assert section_envs.ERROR_RETRY_WAIT == 3600
    assert section_envs.ready(harness.home) == {"songformer": "v1", "allinone": "a1"}
    # No stray .part files left behind.
    sf_models = harness.home / "models" / "songformer-v1"
    assert not list(sf_models.rglob("*.part"))


def test_wrong_sha256_never_marks_model_ready(harness):
    harness.server.files["/MuQ-large-msd-iter/config.json"] = b"wrong-size"
    stop = threading.Event()
    waits: list[float] = []
    real_wait = stop.wait

    def stop_on_retry(timeout: float | None = None) -> bool:
        if timeout is not None and timeout >= 60:
            waits.append(timeout)
            stop.set()
            return True
        return real_wait(timeout)

    stop.wait = stop_on_retry  # type: ignore[method-assign]
    section_envs.install(harness.home, stop)

    assert waits == [section_envs.ERROR_RETRY_WAIT]
    assert "songformer" not in section_envs.ready(harness.home)
    sf_models = harness.home / "models" / "songformer-v1"
    assert not (sf_models / "ready.json").exists()
    assert not (sf_models / "MuQ-large-msd-iter" / "config.json").exists()
    assert not list(sf_models.rglob("*.part"))


def test_import_check_failure_leaves_env_not_ready(harness, monkeypatch):
    monkeypatch.setenv("FAKE_UV_MODE", "missing_import")
    stop = threading.Event()
    waits: list[float] = []
    real_wait = stop.wait

    def stop_on_retry(timeout: float | None = None) -> bool:
        if timeout is not None and timeout >= 60:
            waits.append(timeout)
            stop.set()
            return True
        return real_wait(timeout)

    stop.wait = stop_on_retry  # type: ignore[method-assign]
    section_envs.install(harness.home, stop)

    assert waits == [section_envs.ERROR_RETRY_WAIT]
    assert section_envs.ready(harness.home) == {}


def test_new_lock_file_keeps_old_env_running_and_prunes_after_upgrade(harness, monkeypatch):
    section_envs.install(harness.home, _no_retry_stop())
    old_tag = _lock_tag(harness.sections, "songformer")
    old_env = harness.home / "envs" / f"songformer-{old_tag}"
    assert old_env.is_dir()

    # Also plant an older model version directory to verify pruning after new version is ready.
    stale_models = harness.home / "models" / "songformer-v0"
    stale_models.mkdir(parents=True)
    (stale_models / "ready.json").write_text("{}", encoding="utf-8")

    # Change songformer's uv.lock, and make uv fail on the first attempt.
    (harness.sections / "songformer" / "uv.lock").write_text("version = 2\n# updated lock\n", encoding="utf-8")
    new_tag = _lock_tag(harness.sections, "songformer")
    assert new_tag != old_tag

    monkeypatch.setenv("FAKE_UV_MODE", "fail")
    stop = threading.Event()
    real_wait = stop.wait

    def stop_on_retry(timeout: float | None = None) -> bool:
        if timeout is not None and timeout >= 60:
            stop.set()
            return True
        return real_wait(timeout)

    stop.wait = stop_on_retry  # type: ignore[method-assign]
    section_envs.install(harness.home, stop)

    # Old env still works while the new one failed!
    assert section_envs.ready(harness.home) == {"songformer": "v1", "allinone": "a1"}
    cmd_during_failure = section_envs.command(harness.home, "songformer")
    assert Path(cmd_during_failure[0]).is_relative_to(old_env)
    assert old_env.is_dir()

    # Now let uv succeed; the new env becomes active and the old env + old model version are deleted.
    monkeypatch.setenv("FAKE_UV_MODE", "ok")
    section_envs.install(harness.home, _no_retry_stop())

    new_env = harness.home / "envs" / f"songformer-{new_tag}"
    assert new_env.is_dir()
    assert not old_env.exists()
    assert not stale_models.exists()
    cmd_after = section_envs.command(harness.home, "songformer")
    assert Path(cmd_after[0]).is_relative_to(new_env)


def test_full_disk_logs_one_line_and_waits_a_day(harness, caplog):
    harness.free_space.bytes = 10 * 1024**3  # below 20 GB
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
    section_envs.install(harness.home, stop)

    assert waits == [section_envs.DISK_RETRY_WAIT]
    assert section_envs.DISK_RETRY_WAIT == 24 * 3600
    assert len(caplog.records) == 1
    assert "20 GB" in caplog.records[0].getMessage()
    assert harness.uv_calls() == []
    assert harness.server.requests == []
    assert section_envs.ready(harness.home) == {}


def test_stopping_ends_uv_within_five_seconds(harness, monkeypatch):
    monkeypatch.setenv("FAKE_UV_MODE", "sleep")
    stop = threading.Event()
    thread = threading.Thread(target=section_envs.install, args=(harness.home, stop))
    thread.start()

    deadline = time.monotonic() + 5
    while not harness.uv_started.exists() and time.monotonic() < deadline:
        time.sleep(0.02)
    assert harness.uv_started.exists()

    t0 = time.monotonic()
    stop.set()
    thread.join(timeout=5)
    elapsed = time.monotonic() - t0

    assert not thread.is_alive()
    assert elapsed < 5
    assert section_envs.ready(harness.home) == {}


def test_stopping_ends_download_within_five_seconds(harness):
    # Make songformer's env ready first, then stall on its first file download.
    harness.server.slow_path = "/MuQ-large-msd-iter/config.json"
    stop = threading.Event()
    thread = threading.Thread(target=section_envs.install, args=(harness.home, stop))
    thread.start()

    assert harness.server.started_slow.wait(timeout=5)
    t0 = time.monotonic()
    stop.set()
    thread.join(timeout=5)
    elapsed = time.monotonic() - t0

    assert not thread.is_alive()
    assert elapsed < 5
    assert "songformer" not in section_envs.ready(harness.home)
    sf_models = harness.home / "models" / "songformer-v1"
    assert not list(sf_models.rglob("*.part"))


def test_without_sections_folder_ready_is_empty_and_install_does_nothing(harness, monkeypatch):
    monkeypatch.setattr(section_envs, "SECTIONS_DIR", harness.home / "does-not-exist")

    assert section_envs.ready(harness.home) == {}
    section_envs.install(harness.home, _no_retry_stop())

    assert section_envs.ready(harness.home) == {}
    assert harness.uv_calls() == []
    assert harness.server.requests == []
    assert not harness.home.exists()


def test_dockerfile_and_dockerignore_include_sections():
    dockerfile = (ROOT / "deploy" / "Dockerfile").read_text(encoding="utf-8")
    worker_stage = dockerfile.split("FROM python AS worker", 1)[1]
    assert "COPY sections /app/sections" in worker_stage

    ignore_lines = [line.strip() for line in (ROOT / ".dockerignore").read_text(encoding="utf-8").splitlines()]
    assert ignore_lines[0] == "*"
    assert "!sections/songformer/pyproject.toml" in ignore_lines or "!sections/*/pyproject.toml" in ignore_lines
    assert "!sections/songformer/uv.lock" in ignore_lines or "!sections/*/uv.lock" in ignore_lines
    assert "!sections/allinone/pyproject.toml" in ignore_lines or "!sections/*/pyproject.toml" in ignore_lines
    assert "!sections/allinone/uv.lock" in ignore_lines or "!sections/*/uv.lock" in ignore_lines
