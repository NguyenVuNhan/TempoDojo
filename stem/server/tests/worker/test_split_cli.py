import os
import shutil
import subprocess

from stemapp.worker.split_cli import provide_ffmpeg


def test_ffmpeg_is_found_by_name_even_when_not_installed(tmp_path, monkeypatch):
    monkeypatch.setenv("PATH", os.path.join(os.environ.get("SYSTEMROOT", "/nowhere"), "System32"))
    assert shutil.which("ffmpeg") is None

    provide_ffmpeg(tmp_path)
    provide_ffmpeg(tmp_path)

    found = shutil.which("ffmpeg")
    assert found is not None and found.startswith(str(tmp_path))
    result = subprocess.run([found, "-version"], capture_output=True, check=True)
    assert result.stdout.startswith(b"ffmpeg version")
