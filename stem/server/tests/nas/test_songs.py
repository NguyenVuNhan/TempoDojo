import errno
import hashlib


import pytest

from conftest import KEY
from stemapp.nas.settings import default_state
from stemapp.shared import PROTOCOL

WORKER = {"Authorization": f"Bearer {KEY}"}


def put_piece(nas, song, kind="parts", name="0007.flac", content=b"seven"):
    folder = nas.library.folder(song) / kind / "drums"
    folder.mkdir(parents=True, exist_ok=True)
    (folder / name).write_bytes(content)


@pytest.mark.parametrize("ext", [".mp3", ".wav", ".flac", ".m4a", ".ogg", ".MP3", ".mp4", ".MP4"])
def test_anyone_signed_in_can_add_a_song(nas, ext):
    member = nas.member(nas.owner())
    answer = member.post("/api/songs", files={"file": (f"Band - Track{ext}", b"data")})
    assert answer.status_code == 201
    song = answer.json()
    assert (song["title"], song["artist"], song["status"], song["hasVideo"]) == (
        "Track",
        "Band",
        "waiting",
        ext.lower() == ".mp4",
    )
    assert member.get("/api/songs").json() == {"songs": [song], "worker": "away"}


@pytest.mark.parametrize("name", ["notes.txt", "script.exe", "noext"])
def test_other_files_are_refused(nas, name):
    answer = nas.owner().post("/api/songs", files={"file": (name, b"x")})
    assert (answer.status_code, answer.json()["detail"]) == (415, "Use an MP3, WAV, FLAC, M4A, OGG or MP4 file.")
    assert nas.library.list() == []


@pytest.mark.parametrize("announced", [True, False])
def test_files_over_the_limit_are_refused_and_leave_nothing(nas, monkeypatch, announced):
    monkeypatch.setattr("stemapp.nas.guard.LARGEST_SONG", 50_000)
    monkeypatch.setattr("stemapp.nas.guard.MB", 1000)
    monkeypatch.setattr("stemapp.nas.routes_songs.LARGEST_SONG", 50_000)
    owner = nas.owner()

    def form(size):
        head = b'--b\r\nContent-Disposition: form-data; name="file"; filename="a.mp3"\r\n\r\n'
        return head + b"x" * size + b"\r\n--b--\r\n"

    def send(size):
        body = form(size)
        content = body if announced else (body[i : i + 1000] for i in range(0, len(body), 1000))
        return owner.post("/api/songs", content=content, headers={"Content-Type": "multipart/form-data; boundary=b"})

    for size in (50_001, 60_000):
        answer = send(size)
        assert (answer.status_code, answer.json()["detail"]) == (413, "This file is too big. The limit is 300 MB.")
    assert list(nas.library.songs_dir.iterdir()) == []
    assert send(50_000).status_code == 201


def test_a_full_disk_says_so(nas, monkeypatch):
    def full(*_):
        raise OSError(errno.ENOSPC, "No space left on device")

    monkeypatch.setattr(nas.library, "add", full)
    answer = nas.owner().post("/api/songs", files={"file": ("a.mp3", b"x")})
    assert (answer.status_code, answer.json()["detail"]) == (507, "Not enough disk space.")


def test_each_person_has_their_own_settings(nas):
    owner = nas.owner()
    member = nas.member(owner)
    song = nas.song(status="ready")["id"]
    url = f"/api/songs/{song}"
    detail = owner.get(url).json()
    assert set(detail) == {"song", "beats", "peaks", "state", "near"}
    assert detail["state"] == default_state()
    beats = [{"t": 0.5, "down": True}]
    assert owner.patch(f"{url}/state", json={"beats": beats, "speed": 70}).status_code == 204
    assert member.patch(f"{url}/state", json={"clickVolume": 0.2}).status_code == 204
    assert owner.patch(f"{url}/state", json={"click": False}).status_code == 204
    assert owner.get(url).json()["state"] == {**default_state(), "beats": beats, "speed": 70, "click": False}
    assert member.get(url).json()["state"] == {**default_state(), "clickVolume": 0.2}


@pytest.mark.parametrize(
    "bad",
    [
        {"speed": 45}, {"speed": 105}, {"speed": None}, {"clickVolume": -0.1}, {"clickVolume": 1.1},
        {"loop": {"a": 10, "b": 10, "on": True}}, {"loop": {"a": 12, "b": 8, "on": False}},
        {"parts": {"vocals": {"volume": 1, "mute": False}}},
        {"parts": {**default_state()["parts"], "extra": {"volume": 1, "mute": False}}},
        {"parts": {**default_state()["parts"], "bass": {"volume": 1.5, "mute": False}}},
    ],
)
def test_bad_settings_are_refused(nas, bad):
    owner = nas.owner()
    assert owner.patch(f"/api/songs/{nas.song()['id']}/state", json=bad).status_code == 422


def test_renaming(nas):
    owner = nas.owner()
    url = f"/api/songs/{nas.song()['id']}"
    assert owner.patch(url, json={"title": "  New  "}).json()["title"] == "New"
    assert owner.patch(url, json={"artist": ""}).json() == {**owner.get("/api/songs").json()["songs"][0], "artist": ""}
    for bad in ("", "   ", None):
        assert owner.patch(url, json={"title": bad}).status_code == 422
    assert owner.get("/api/songs").json()["songs"][0]["title"] == "New"


def test_only_failed_songs_can_be_retried(nas):
    owner = nas.owner()
    song = nas.song()["id"]
    for status in ("waiting", "splitting", "ready"):
        nas.library.update(song, status=status)
        assert owner.post(f"/api/songs/{song}/retry").status_code == 409
    nas.library.update(song, status="failed", progress=42, error="x")
    retried = owner.post(f"/api/songs/{song}/retry").json()
    assert (retried["status"], retried["progress"], retried["error"]) == ("waiting", 0, None)


def test_pieces(nas):
    owner = nas.owner()
    song = nas.song()["id"]
    put_piece(nas, song)
    put_piece(nas, song, "small", "0007.m4a", b"small")
    for url, content, kind in (("parts/drums/7.flac", b"seven", "audio/flac"), ("small/drums/7.m4a", b"small", "audio/mp4")):
        answer = owner.get(f"/api/songs/{song}/{url}")
        assert (answer.content, answer.headers["content-type"]) == (content, kind)
        assert answer.headers["cache-control"] == "no-store"
    for bad in ("parts/drums/8.flac", "parts/drums/7.m4a", "small/drums/7.flac", "parts/kazoo/7.flac", "other/drums/7.flac",
                "parts/drums/..%2F..%2Fsong.json", "parts/drums/7", "parts/drums/-1.flac"):
        assert owner.get(f"/api/songs/{song}/{bad}").status_code == 404


def test_a_deleted_song_is_gone_for_everyone(nas):
    owner = nas.owner()
    member = nas.member(owner)
    song = nas.song(status="ready")["id"]
    put_piece(nas, song)
    member.patch(f"/api/songs/{song}/state", json={"speed": 60})
    assert owner.delete(f"/api/songs/{song}").status_code == 204
    for url in ("", "/parts/drums/7.flac"):
        answer = member.get(f"/api/songs/{song}{url}")
        assert (answer.status_code, answer.json()["detail"]) == (404, "This song was deleted.")
    assert member.patch(f"/api/songs/{song}/state", json={"speed": 60}).status_code == 404
    with nas.database.use() as db:
        assert db.execute("SELECT count(*) FROM settings").fetchone()[0] == 0


def test_songs_that_are_not_ready_do_not_open(nas):
    owner = nas.owner()
    song = nas.song()["id"]
    for status in ("waiting", "splitting", "failed"):
        nas.library.update(song, status=status)
        assert owner.get(f"/api/songs/{song}").status_code == 409
    assert owner.get("/api/songs/not-an-id").status_code == 404


def test_the_worker_routes_end_to_end(nas):
    from test_queue import FRAMES, result, sums

    client = nas.browser()
    client.headers.update(WORKER)
    song = nas.song()["id"]
    assert client.post("/worker/claim", json={"protocol": PROTOCOL + 1, "have": None}).status_code == 409
    job = client.post("/worker/claim", json={"protocol": PROTOCOL, "have": None}).json()["job"]
    url = f"/worker/jobs/{job}"
    assert client.get(f"{url}/source").content == b"audio"
    assert client.post(f"{url}/progress", json={"progress": 12}).status_code == 204
    files = result()
    for path, content in files.items():
        digest = {"X-Sha256": hashlib.sha256(content).hexdigest()}
        assert client.put(f"{url}/files/{path}", content=content, headers=digest).status_code == 204
    assert client.put(f"{url}/files/../song.json", content=b"x", headers={"X-Sha256": "0"}).status_code in (404, 405, 422)
    assert client.get(f"{url}/files").json() == sums(files)
    short = client.post(f"{url}/finish", json={"frames": FRAMES, "files": sums(files) | {"beats.json": "0"}})
    assert (short.status_code, short.json()["missing"]) == (409, ["beats.json"])
    assert client.post(f"{url}/finish", json={"frames": FRAMES, "files": sums(files)}).status_code == 204
    assert nas.library.get(song)["status"] == "ready"
    gone = client.post(f"{url}/progress", json={"progress": 12})
    assert (gone.status_code, gone.json()["reason"]) == (410, "lost")
    assert client.post(f"{url}/fail", json={"reason": "bored"}).status_code == 422



def test_a_nearly_full_disk_refuses_songs_before_they_are_sent(nas, monkeypatch):
    from types import SimpleNamespace

    owner = nas.owner()
    monkeypatch.setattr("stemapp.nas.library.shutil.disk_usage", lambda _: SimpleNamespace(free=2_000_000_500))
    answer = owner.post("/api/songs", files={"file": ("a.mp3", b"x" * 1000)})
    assert (answer.status_code, answer.json()["detail"]) == (507, "Not enough disk space.")


def test_strangers_cannot_send_much(nas):
    answer = nas.browser().post("/api/sign-in", content=b"x" * 17_000, headers={"Content-Type": "application/json"})
    assert answer.status_code == 413


def test_video_endpoint_streams_mp4_with_range_support(nas):
    owner = nas.owner()
    song_id = nas.song()["id"]
    assert owner.get(f"/api/songs/{song_id}/video").status_code == 404
    assert owner.get("/api/songs/0123456789ab/video").status_code == 404

    payload = b"0123456789abcdef"
    (nas.library.folder(song_id) / "video.mp4").write_bytes(payload)

    full = owner.get(f"/api/songs/{song_id}/video")
    assert full.status_code == 200
    assert full.content == payload
    assert full.headers["content-type"] == "video/mp4"
    assert full.headers["cache-control"] == "no-store"

    partial = owner.get(f"/api/songs/{song_id}/video", headers={"Range": "bytes=4-7"})
    assert partial.status_code == 206
    assert partial.content == b"4567"


def test_worker_video_upload_allows_up_to_largest_song(nas, monkeypatch):
    monkeypatch.setattr("stemapp.nas.guard.MB", 1_000)
    monkeypatch.setattr("stemapp.nas.guard.LARGEST_SONG", 50_000)

    song_id = nas.library.add_video("dQw4w9WgXcQ", "Tune", "")["id"]
    client = nas.browser()
    client.headers.update(WORKER)
    job = client.post("/worker/claim", json={"protocol": PROTOCOL, "have": None}).json()["job"]

    # Exceeds normal 20*MB (20_000) worker piece limit, but within LARGEST_SONG (50_000).
    video_bytes = b"v" * 30_000
    digest = hashlib.sha256(video_bytes).hexdigest()
    res = client.put(f"/worker/jobs/{job}/files/video.mp4", content=video_bytes, headers={"X-Sha256": digest})
    assert res.status_code == 204
    assert (nas.library.folder(song_id) / ".incoming" / "video.mp4").read_bytes() == video_bytes
