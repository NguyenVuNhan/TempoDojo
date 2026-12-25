import io
import os
import shutil
import subprocess
import sys
from contextlib import closing
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]


@pytest.fixture
def tools(tmp_path):
    if not shutil.which("pwsh"):
        pytest.skip("Requires PowerShell 7")

    def collect():
        subprocess.run(["pwsh", "-NoProfile", "-File", str(ROOT / "deploy/bootstrap.ps1"), "-OutputDirectory",
                        str(tmp_path / "out")], check=True, cwd=tmp_path, stdout=subprocess.DEVNULL)
        return next((tmp_path / "out").iterdir())

    return collect


def test_tools_are_complete_and_hold_nothing_else(tools):
    target = tools()
    commit = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip()
    assert target.name == f"practice-player-{commit[:12]}"
    files = {part: {path.relative_to(target / part).as_posix() for path in (target / part).rglob("*") if path.is_file()}
             for part in ("nas", "pc")}
    shared = {"version.txt", "deploy/download.py", "deploy/incidents.py", "deploy/release.py"}
    assert files["nas"] == shared | {
        "settings.example.env", "deploy/compose.yaml", "deploy/nginx/nginx.conf", "deploy/dsm/proxy.py",
        "deploy/dsm/state.py", "deploy/dsm/update.py", "deploy/dsm/update.sh"}
    assert files["pc"] == shared | {"deploy/install-worker.ps1", "deploy/windows/launcher.py"}
    assert all(b"\r" not in (target / "nas" / name).read_bytes() for name in files["nas"] - {"version.txt"})
    # Each part starts by itself, without the repository.
    for part, module in (("nas", "deploy.dsm.update"), ("pc", "deploy.windows.launcher")):
        subprocess.run([sys.executable, "-E", "-s", "-c", f"import runpy; runpy.run_module('{module}')"],
                       cwd=target / part, check=True)


def test_repeating_keeps_your_settings(tools):
    target = tools()
    (target / "nas/settings.env").write_text("mine")
    assert tools() == target
    assert (target / "nas/settings.env").read_text() == "mine"
    assert [path.name for path in target.parent.iterdir()] == [target.name]


def test_example_settings_cover_what_the_updater_needs():
    example = (ROOT / "deploy/dsm/settings.example.env").read_text()
    names = {line.split("=")[0] for line in example.splitlines() if "=" in line and not line.startswith("#")}
    assert names == {f"STEMAPP_{name}" for name in (
        "ADDRESS", "DATA", "USER", "STATE", "CONTROL", "ROUTE", "GITHUB_TOKEN_FILE", "PEAK_MB", "IMAGE_MB")}


@pytest.mark.skipif(os.name != "posix", reason="Runs on the NAS")
def test_update_script_reads_the_settings(tmp_path):
    (tmp_path / "deploy/dsm").mkdir(parents=True)
    shutil.copy(ROOT / "deploy/dsm/update.sh", tmp_path / "deploy/dsm")
    (tmp_path / "deploy/dsm/update.py").write_text("import os, sys\nprint(os.environ['STEMAPP_DATA'], *sys.argv[1:])\n")
    (tmp_path / "settings.env").write_text("STEMAPP_DATA=/volume1/songs\n")
    env = dict(os.environ, STEMAPP_PYTHON=sys.executable)
    told = subprocess.check_output(["sh", str(tmp_path / "deploy/dsm/update.sh"), "--retry", "12"], env=env, text=True)
    assert told == "/volume1/songs --retry 12\n"


def test_backup_restores_into_a_clean_folder(tmp_path):
    """The steps from docs/deployment.md."""
    from stemapp.nas.app import build
    from stemapp.nas.config import Config
    from stemapp.nas.deployment import migrate

    old, new = tmp_path / "old", tmp_path / "new"
    parts = build(Config(old, "http://localhost"))
    with closing(parts.database):
        parts.people.create_owner(parts.people.setup_code(), "Olive", "correct horse", "127.0.0.1")
        song = parts.queue._library.add(io.BytesIO(b"song"), "Band - Song.mp3")["id"]
        parts.database.back_up()
        parts.database.set("later", "not in the copy")
    new.mkdir()
    shutil.copy(old / "backup/app.db", new / "app.db")
    shutil.copytree(old / "songs", new / "songs")
    migrate(new)
    parts = build(Config(new, "http://localhost"))
    with closing(parts.database):
        assert [person["name"] for person in parts.people.everyone()] == ["Olive"]
        assert parts.queue._library.get(song)["title"] == "Song" and parts.database.get("later") is None
