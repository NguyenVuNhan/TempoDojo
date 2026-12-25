import subprocess
import sys
import textwrap

from stemapp.shared import expected_files


def test_expected_files():
    assert len(expected_files(1)) == 14
    files = expected_files(220_501)
    assert len(files) == 26
    assert {"beats.json", "peaks.json", "parts/vocals/0001.flac", "small/other/0000.m4a"} <= files
    assert "video.mp4" not in files

    with_video = expected_files(1, has_video=True)
    assert len(with_video) == 15
    assert "video.mp4" in with_video


def test_the_nas_service_needs_no_ai_or_audio_packages():
    code = """
        import importlib, pkgutil, sys

        class Block:
            def find_spec(self, name, path=None, target=None):
                if name.split(".")[0] in {"torch", "numpy", "soundfile", "audio_separator", "beat_this", "imageio_ffmpeg"}:
                    raise ImportError(f"{name} is not on the NAS")

        sys.meta_path.insert(0, Block())
        import stemapp.beat_repair, stemapp.nas
        for module in pkgutil.iter_modules(stemapp.nas.__path__):
            if module.name != "__main__":
                importlib.import_module(f"stemapp.nas.{module.name}")
    """
    done = subprocess.run([sys.executable, "-c", textwrap.dedent(code)], capture_output=True, text=True)
    assert done.returncode == 0, done.stderr
