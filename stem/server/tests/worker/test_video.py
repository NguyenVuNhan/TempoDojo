"""Real, tiny videos through the real ffmpeg."""

import subprocess
import threading

import imageio_ffmpeg
import pytest

from make_video import make_video
from stemapp.worker import video
from stemapp.worker.process import Failed, Stopped
from stemapp.worker.video import prepare_video


def described(path):
    command = [imageio_ffmpeg.get_ffmpeg_exe(), "-hide_banner", "-i", str(path)]
    return subprocess.run(command, capture_output=True).stderr.decode()


@pytest.mark.parametrize(("codec", "size", "wanted"), [
    ("libx264", "320x180", "320x180"),  # copied as it is
    ("mpeg4", "320x180", "320x180"),
    ("mpeg4", "1920x1080", "1280x720"),
])
def test_the_picture_becomes_h264_without_sound(tmp_path, codec, size, wanted):
    source, target = tmp_path / "source.mp4", tmp_path / "video.mp4"
    make_video(source, codec, size=size)
    prepare_video(source, target, threading.Event())
    about = described(target)
    assert "Video: h264" in about and "yuv420p" in about and wanted in about
    assert "Audio:" not in about
    content = target.read_bytes()
    assert content.index(b"moov") < content.index(b"mdat")  # playing can start before all of it is there
    assert source.is_file()


def test_an_mp4_with_only_sound(tmp_path):
    source, target = tmp_path / "source.mp4", tmp_path / "video.mp4"
    command = [imageio_ffmpeg.get_ffmpeg_exe(), "-v", "error", "-f", "lavfi", "-i", "sine=d=1", str(source)]
    subprocess.run(command, check=True)
    prepare_video(source, target, threading.Event())
    assert "Audio: aac" in described(target)


def test_a_file_that_is_no_video(tmp_path):
    (tmp_path / "source.mp4").write_bytes(b"nonsense")
    with pytest.raises(Failed) as failed:
        prepare_video(tmp_path / "source.mp4", tmp_path / "video.mp4", threading.Event())
    assert failed.value.reason == "video"


def test_a_full_disk(tmp_path, monkeypatch):
    def full(*_):
        raise RuntimeError("av_interleaved_write_frame(): No space left on device")

    make_video(tmp_path / "source.mp4")
    monkeypatch.setattr(video, "_run_subprocess", full)
    with pytest.raises(Failed) as failed:
        prepare_video(tmp_path / "source.mp4", tmp_path / "video.mp4", threading.Event())
    assert failed.value.reason == "disk"


def test_stopping(tmp_path):
    make_video(tmp_path / "source.mp4")
    stop = threading.Event()
    stop.set()
    with pytest.raises(Stopped):
        prepare_video(tmp_path / "source.mp4", tmp_path / "video.mp4", stop)
