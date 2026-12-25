import json
import os
import sys
import threading
import time
from pathlib import Path
from types import SimpleNamespace

import pytest

from stemapp.nas.queue import MESSAGES
from stemapp.worker import youtube
from stemapp.worker.process import Failed, Stopped, parse_progress
from stemapp.worker.youtube_cli import _REASONS, download, reason_for
from test_worker import env, quick  # noqa: F401

ID = "aqz-KE-bpKQ"


def test_a_link_goes_from_added_to_ready(env):  # noqa: F811
    song = env.library.add_video(ID, "First name", "")["id"]
    steps = []
    env.during_fetch.append(lambda: steps.append(env.status(song)))
    env.during_split.append(lambda: steps.append(env.status(song)))
    assert env.worker().run_once()
    after = env.library.get(song)
    assert (after["status"], after["title"], after["artist"]) == ("ready", "Tune", "Band")
    assert steps == ["downloading", "splitting"]
    assert (env.library.folder(song) / "video.mp4").read_bytes() == b"picture"
    assert list(env.work.iterdir()) == []


def test_a_video_that_cannot_be_downloaded(env):  # noqa: F811
    song = env.library.add_video(ID, "First name", "")["id"]

    def private():
        raise Failed("yt_private")

    env.during_fetch.append(private)
    env.worker().run_once()
    after = env.library.get(song)
    assert (after["status"], after["error"]) == ("failed", "This video is private.")
    assert env.splits == []


def test_a_song_deleted_while_downloading(env):  # noqa: F811
    song = env.library.add_video(ID, "First name", "")["id"]

    def delete():
        env.queue.delete(song)
        time.sleep(1)

    env.during_fetch.append(delete)
    env.worker().run_once()
    assert env.splits == []
    assert not (env.work / song).exists()


@pytest.mark.parametrize(
    ("message", "reason"),
    [
        ("ERROR: [youtube] x: Private video. Sign in if you've been granted access to this video", "yt_private"),
        ("ERROR: [youtube] x: This video is unavailable", "yt_gone"),
        ("ERROR: [youtube] x: Video unavailable. This video has been removed by the uploader", "yt_gone"),
        ("ERROR: x: Video unavailable. The uploader has not made this video available in your country", "yt_region"),
        ("ERROR: x: Sign in to confirm your age. This video may be inappropriate for some users.", "yt_age"),
        ("ERROR: x: Sign in to confirm you’re not a bot. Use --cookies-from-browser", "yt_busy"),
        ("ERROR: unable to download video data: HTTP Error 429: Too Many Requests", "yt_busy"),
        ("ERROR: x: Join this channel to get access to members-only content like this video", "yt_paid"),
        ("ERROR: x: This live event will begin in 3 hours.", "yt_live"),
        ("ERROR: unable to download webpage: [Errno 11001] getaddrinfo failed", "yt_network"),
        ("ERROR: unable to write data: [Errno 28] No space left on device", "disk"),
        ("ERROR: unable to download video data: HTTP Error 403: Forbidden", "yt_broken"),
        ("ERROR: x: Requested format is not available", "yt_broken"),
    ],
)
def test_reasons(message, reason):
    assert reason_for(message) == reason


def test_the_nas_knows_every_reason():
    assert {reason for reason, _ in _REASONS} | {"yt_broken", "long"} <= set(MESSAGES)


GOOD = {"file": "source.webm", "title": "T", "channel": "", "track": "", "artist": ""}
BROKEN = {"failed": "yt_broken"}


@pytest.fixture
def tools(tmp_path, monkeypatch):
    """A downloader whose installing and downloading are played by the test."""
    made = youtube.Downloader(tmp_path / "youtube")
    made.installs, made.answers, made.offline = 0, [], False

    def install(target, _stop):
        if made.offline:
            raise RuntimeError("no internet")
        made.installs += 1
        (target / "yt_dlp").mkdir(parents=True)
        (target / "yt_dlp" / "version").write_text(str(made.installs))

    monkeypatch.setattr(made, "_install", install)
    monkeypatch.setattr(made, "_download", lambda *_: dict(made.answers.pop(0)))
    made.version = lambda: (tmp_path / "youtube/current/yt_dlp/version").read_text()
    made.get = lambda: made.fetch(ID, tmp_path, lambda _: None, threading.Event())

    def checked(hours_ago):
        then = time.time() - hours_ago * 3600
        os.utime(tmp_path / "youtube/checked", (then, then))

    made.checked = checked
    return made


def test_it_is_fetched_once_and_then_daily(tools, tmp_path):
    tools.answers = [GOOD] * 3
    source, about = tools.get()
    assert source == tmp_path / "source.webm"
    assert about == {"title": "T", "channel": "", "track": "", "artist": ""}
    tools.get()
    assert tools.installs == 1
    tools.checked(hours_ago=25)
    tools.get()
    assert (tools.installs, tools.version()) == (2, "2")


def test_a_broken_download_gets_the_newest_version_and_one_more_try(tools):
    tools.answers = [GOOD, BROKEN, GOOD]
    tools.get()
    tools.checked(hours_ago=2)
    tools.get()
    assert (tools.installs, tools.answers) == (2, [])


def test_no_second_try_when_the_version_is_fresh(tools):
    tools.answers = [BROKEN, GOOD]
    with pytest.raises(Failed) as failed:
        tools.get()
    assert (failed.value.reason, len(tools.answers)) == ("yt_broken", 1)


def test_a_failed_update_keeps_the_old_version(tools):
    tools.answers = [GOOD, GOOD]
    tools.get()
    tools.checked(hours_ago=25)
    tools.offline = True
    tools.get()
    assert tools.version() == "1"


def test_without_internet_and_without_a_downloader(tools):
    tools.offline = True
    with pytest.raises(Failed) as failed:
        tools.get()
    assert failed.value.reason == "yt_network"


def test_the_downloader_runs_with_its_own_packages(tmp_path, monkeypatch):
    folder = tmp_path / "song"
    folder.mkdir()
    (folder / "leftover").write_text("x")
    seen = {}

    def run(command, _stop, _on_progress, env):  # noqa: F811
        seen.update(command=command, path=env["PYTHONPATH"], files=list(folder.iterdir()))
        (folder / "about.json").write_text(json.dumps(GOOD))

    monkeypatch.setattr(youtube, "_run_subprocess", run)
    assert youtube.Downloader(tmp_path / "home")._download(ID, folder, lambda _: None, threading.Event(), True) == GOOD
    assert seen["command"][2:4] == ["stemapp.worker.youtube_cli", ID]
    assert Path(seen["path"].split(os.pathsep)[-1]) == tmp_path / "home" / "current"
    assert seen["files"] == []
    assert len(seen["command"]) == 6
    cookies = tmp_path / "cookies.txt"
    youtube.Downloader(tmp_path / "home", cookies)._download(ID, folder, lambda _: None, threading.Event(), True)
    assert seen["command"][6:] == [str(cookies)]


@pytest.fixture
def yt_dlp(monkeypatch):
    """Stands in for the package, which is only there on a PC that fetched it."""
    asked = SimpleNamespace(options=None, hooks=[], info={"title": "T", "duration": 60}, error=None)

    class YoutubeDL:
        def __init__(self, options):
            asked.options = options

        def __enter__(self):
            return self

        def __exit__(self, *_):
            return False

        def extract_info(self, _address, download):
            assert download is False
            return asked.info

        def process_ie_result(self, _info, download):
            if asked.error:
                raise DownloadError(asked.error)
            for status in asked.hooks:
                asked.options["progress_hooks"][0](status)
            Path(asked.options["outtmpl"].replace("%(ext)s", "mp4")).write_bytes(b"video")

    class DownloadError(Exception):
        pass

    monkeypatch.setitem(sys.modules, "yt_dlp", SimpleNamespace(YoutubeDL=YoutubeDL))
    monkeypatch.setitem(sys.modules, "yt_dlp.utils", SimpleNamespace(DownloadError=DownloadError))
    return asked


def test_a_video_is_downloaded_with_a_picture_phones_can_play(yt_dlp, tmp_path, capsys):
    picture = {"status": "downloading", "total_bytes": 200, "info_dict": {"vcodec": "avc1.4d401f"}}
    sound = {"status": "downloading", "total_bytes_estimate": 10, "info_dict": {"vcodec": "none"}}
    yt_dlp.hooks = [picture | {"downloaded_bytes": 100}, picture | {"downloaded_bytes": 200},
                    {"status": "finished"}, sound | {"downloaded_bytes": 5}, sound | {"downloaded_bytes": 10}]
    about = download(ID, tmp_path, tmp_path / "tools")
    assert about == {"file": "source.mp4", "title": "T", "channel": "", "track": "", "artist": ""}
    assert yt_dlp.options["merge_output_format"] == "mp4"
    assert yt_dlp.options["format"].startswith("bestvideo[vcodec^=avc1][height<=720]")
    assert "cookiefile" not in yt_dlp.options
    seen = [parse_progress(line) for line in capsys.readouterr().err.splitlines()]
    assert seen == [45, 90, 94, 98]


def test_the_cookies_reach_the_downloader(yt_dlp, tmp_path):
    download(ID, tmp_path, tmp_path / "tools", tmp_path / "cookies.txt")
    assert yt_dlp.options["cookiefile"] == str(tmp_path / "cookies.txt")


def test_why_a_download_failed(yt_dlp, tmp_path):
    yt_dlp.error = "ERROR: [youtube] x: Private video"
    assert download(ID, tmp_path, tmp_path / "tools") == {"failed": "yt_private"}
    yt_dlp.info = {"duration": 4 * 3600}
    assert download(ID, tmp_path, tmp_path / "tools") == {"failed": "long"}
    yt_dlp.info = {"live_status": "is_live"}
    assert download(ID, tmp_path, tmp_path / "tools") == {"failed": "yt_live"}


def test_stopping_is_passed_on(tmp_path, monkeypatch):
    def run(*_args, **_options):
        raise Stopped

    folder = tmp_path / "song"
    folder.mkdir()
    monkeypatch.setattr(youtube, "_run_subprocess", run)
    with pytest.raises(Stopped):
        youtube.Downloader(tmp_path / "home")._download(ID, folder, lambda _: None, threading.Event(), True)


def test_only_the_sound_is_fetched_when_nobody_needs_the_picture(env):  # noqa: F811
    song = env.library.add_video(ID, "First name", "", sound_only=True)["id"]
    named = []
    env.queue.on_named = lambda *name: named.append(name)
    assert env.worker().run_once()
    after = env.library.get(song)
    assert (after["status"], after["hasVideo"], after["title"]) == ("ready", False, "Tune")
    assert env.fetched == [(ID, False)] and env.prepared == []
    assert not (env.library.folder(song) / "video.mp4").exists()
    assert named == [(song, "Tune", "Band")]


def test_the_downloader_is_told_to_leave_the_picture(yt_dlp, tmp_path):
    download(ID, tmp_path, tmp_path)
    assert "bestvideo" in yt_dlp.options["format"]
    download(ID, tmp_path, tmp_path, picture=False)
    assert yt_dlp.options["format"] == "bestaudio[acodec=opus]/bestaudio[acodec^=mp4a.40]/bestaudio/best"
