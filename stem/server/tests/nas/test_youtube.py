import hashlib
import json
from types import SimpleNamespace

import pytest

from conftest import KEY
from stemapp.nas import routes_songs, youtube
from stemapp.nas.queue import MESSAGES, Gone
from stemapp.nas.routes_worker import Fail
from stemapp.shared import PARTS, PROTOCOL, expected_files

ID = "aqz-KE-bpKQ"
LINK = f"https://www.youtube.com/watch?v={ID}"
ABOUT = {"title": "Band - Tune (Official Video)", "channel": "x", "track": "", "artist": ""}


@pytest.fixture(autouse=True)
def asked(monkeypatch):
    """The videos YouTube was asked about; it never really is."""
    videos = []

    def look_up(video):
        videos.append(video)
        return "First name", "Someone"

    monkeypatch.setattr(routes_songs, "look_up", look_up)
    return videos


@pytest.mark.parametrize(
    "link",
    [
        LINK,
        f"  {LINK}\n",
        f"http://youtube.com/watch?v={ID}",
        f"www.youtube.com/watch?v={ID}",
        f"https://m.youtube.com/watch?app=desktop&v={ID}&t=42s",
        f"https://music.youtube.com/watch?v={ID}&si=abc",
        f"https://www.youtube.com/watch?v={ID}&list=PL123&index=4",
        f"https://youtu.be/{ID}?si=abc&t=10",
        f"youtu.be/{ID}",
        f"https://www.youtube.com/shorts/{ID}",
        f"https://www.youtube.com/live/{ID}?feature=share",
        f"https://www.youtube.com/embed/{ID}",
    ],
)
def test_links_to_a_video(link):
    assert youtube.video_id(link) == ID


@pytest.mark.parametrize(
    "link",
    [
        "",
        "hello",
        ID,
        "https://www.youtube.com/",
        "https://www.youtube.com/playlist?list=PL123",
        "https://www.youtube.com/@band",
        "https://www.youtube.com/watch?v=short",
        f"https://www.youtube.com/watch?v={ID}x",
        f"https://evil-youtube.com/watch?v={ID}",
        f"https://youtube.com.evil.com/watch?v={ID}",
        f"https://youtube.com@evil.com/watch?v={ID}",
        f"https://vimeo.com/watch?v={ID}",
        f"file:///watch?v={ID}",
        "https://[broken",
        "https://youtu.be/../../etc/pa",
    ],
)
def test_not_a_link_to_a_video(link):
    assert youtube.video_id(link) is None


@pytest.mark.parametrize(
    ("given", "wanted"),
    [
        (("My Chemical Romance - Welcome To The Black Parade [Official Music Video] [HD]",),
         ("Welcome To The Black Parade", "My Chemical Romance")),
        (("Band – Tune (Official Video) [4K Remaster]",), ("Tune", "Band")),
        (("Band - Tune (Lyrics)",), ("Tune", "Band")),
        (("Band - Tune (Live at Wembley)",), ("Tune (Live at Wembley)", "Band")),
        (("Band - Tune (Acoustic Version)",), ("Tune (Acoustic Version)", "Band")),
        (("Band - Tune | Official Video",), ("Tune", "Band")),
        (("Anti-Hero", "TaylorSwiftVEVO"), ("Anti-Hero", "TaylorSwift")),
        (("Tune", "Lyrics Hub 99"), ("Tune", "")),
        (("Tune (2006 Remaster)", "Band - Topic", "Tune", "Band"), ("Tune", "Band")),
        (("My drum cover", "Someone", "Background Song", "Other"), ("My drum cover", "")),
        (("(Official Video)",), ("(Official Video)", "")),
        (("",), ("YouTube video", "")),
    ],
)
def test_names(given, wanted):
    assert youtube.song_name(*given) == wanted


def test_a_very_long_title_is_cut():
    assert len(youtube.song_name("x" * 900)[0]) == 300


def test_no_answer_from_youtube_is_no_problem(monkeypatch):
    def broken(*_args, **_options):
        raise TimeoutError

    monkeypatch.setattr(youtube.urllib.request, "urlopen", broken)
    assert youtube.look_up(ID) is None


def test_the_owner_can_add_a_link(nas, asked):
    owner = nas.owner()
    answer = owner.post("/api/songs/link", json={"link": LINK})
    assert answer.status_code == 201
    song = answer.json()
    assert (song["title"], song["artist"], song["status"]) == ("First name", "Someone", "waiting")
    assert (song["sourceUrl"], song["hasVideo"]) == (LINK, True)
    assert owner.get("/api/songs").json()["songs"] == [song]
    assert asked == [ID]


def test_a_name_that_cannot_be_looked_up(nas, monkeypatch):
    monkeypatch.setattr(routes_songs, "look_up", lambda video: None)
    assert nas.owner().post("/api/songs/link", json={"link": LINK}).json()["title"] == "YouTube video"


def test_other_links_are_refused(nas, asked):
    answer = nas.owner().post("/api/songs/link", json={"link": "http://192.168.1.1/admin"})
    assert (answer.status_code, answer.json()["detail"]) == (422, "This isn't a link to a YouTube video.")
    assert nas.library.list() == []
    assert asked == []


def test_a_link_is_refused_when_the_disk_is_nearly_full(nas, monkeypatch):
    owner = nas.owner()
    monkeypatch.setattr("stemapp.nas.library.shutil.disk_usage", lambda _: SimpleNamespace(free=1_000_000_000))
    answer = owner.post("/api/songs/link", json={"link": LINK})
    assert (answer.status_code, answer.json()["detail"]) == (507, "Not enough disk space.")
    assert nas.library.list() == []


def test_strangers_cannot_add_a_link(nas):
    assert nas.browser().post("/api/songs/link", json={"link": LINK}).status_code == 401


def test_the_same_video_again_gives_the_song_that_is_there(nas):
    owner = nas.owner()
    first = owner.post("/api/songs/link", json={"link": LINK}).json()
    again = owner.post("/api/songs/link", json={"link": f"https://youtu.be/{ID}"})
    assert (again.status_code, again.json()) == (200, first)
    assert len(nas.library.list()) == 1


def test_the_same_video_after_a_failure_tries_again(nas):
    owner = nas.owner()
    song = owner.post("/api/songs/link", json={"link": LINK}).json()
    nas.queue.fail(nas.queue.claim(PROTOCOL, None)["job"], "yt_busy")
    assert nas.library.get(song["id"])["error"] == MESSAGES["yt_busy"]
    again = owner.post("/api/songs/link", json={"link": LINK}).json()
    assert (again["id"], again["status"], again["error"]) == (song["id"], "waiting", None)


def add(nas):
    return nas.library.add_video(ID, "First name", "Someone")["id"]


def test_the_worker_gets_the_id_and_then_names_the_song(nas):
    song = add(nas)
    claim = nas.queue.claim(PROTOCOL, None)
    assert claim == {"job": claim["job"], "song": song, "anyway": False, "video": True, "youtube": ID}
    assert nas.library.get(song)["status"] == "downloading"
    worker = nas.browser()
    headers = {"Authorization": f"Bearer {KEY}"}
    assert worker.post(f"/worker/jobs/{claim['job']}/downloaded", json=ABOUT, headers=headers).status_code == 204
    after = nas.library.get(song)
    assert (after["status"], after["title"], after["artist"]) == ("splitting", "Tune", "Band")



def test_a_name_the_owner_chose_is_kept(nas):
    owner = nas.owner()
    song = add(nas)
    assert owner.patch(f"/api/songs/{song}", json={"title": "Mine"}).status_code == 200
    nas.queue.downloaded(nas.queue.claim(PROTOCOL, None)["job"], ABOUT)
    assert (nas.library.get(song)["title"], nas.library.get(song)["status"]) == ("Mine", "splitting")


def test_an_interrupted_download_starts_again(nas):
    song = add(nas)
    job = nas.queue.claim(PROTOCOL, None)["job"]
    nas.queue.progress(job, 0)
    again = nas.queue.claim(PROTOCOL, None)
    assert (again["song"], again["youtube"]) == (song, ID)
    assert nas.library.get(song)["status"] == "downloading"
    with pytest.raises(Gone):
        nas.queue.downloaded(job, ABOUT)


def test_a_finished_result_is_delivered_without_downloading_again(nas):
    song = add(nas)
    nas.queue.claim(PROTOCOL, None)
    claim = nas.queue.claim(PROTOCOL, song)
    assert nas.library.get(song)["status"] == "splitting"
    files = {path: path.encode() for path in expected_files(1000, True)}
    files["beats.json"] = b"[]"
    files["peaks.json"] = json.dumps({part: [1] for part in PARTS}).encode()
    sums = {path: hashlib.sha256(content).hexdigest() for path, content in files.items()}
    for path, content in files.items():
        nas.queue.put(claim["job"], path, content, sums[path])
    nas.queue.finish(claim["job"], 1000, sums)
    assert nas.library.get(song)["status"] == "ready"


def test_every_reason_the_worker_may_give_has_a_message():
    assert set(Fail.model_fields["reason"].annotation.__args__) == set(MESSAGES)


def test_the_owner_still_gets_the_picture_of_a_video_that_waits_for_the_app(nas):
    song = nas.library.add_video(ID, "Tune", "", sound_only=True)["id"]
    answer = nas.owner().post("/api/songs/link", json={"link": LINK})
    assert (answer.status_code, answer.json()["id"], answer.json()["hasVideo"]) == (200, song, True)
    assert not answer.json()["soundOnly"]
    assert nas.queue.claim(PROTOCOL, None)["video"] is True


@pytest.mark.parametrize("status", ["ready", "downloading", "splitting"])
def test_a_split_for_the_app_that_is_too_far_stays_without_a_picture(nas, status):
    song = nas.library.add_video(ID, "Tune", "", sound_only=True)["id"]
    nas.library.update(song, status=status)
    answer = nas.owner().post("/api/songs/link", json={"link": LINK}).json()
    assert (answer["id"], answer["status"], answer["hasVideo"], answer["soundOnly"]) == (song, status, False, True)
