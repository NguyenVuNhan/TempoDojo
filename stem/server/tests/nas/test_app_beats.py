import json
import os
from unittest.mock import Mock

import pytest
import test_app_api
from stemapp.nas import library
from stemapp.shared import PROTOCOL
from test_app_api import LINK, NOT_YOURS

api = test_app_api.api


@pytest.fixture
def ready(api, nas):
    person = api.join("Max").http
    entry = person.post("/app/v1/songs", json={"link": LINK}).json()
    song = nas.library.list()[0]["id"]
    nas.library.update(song, status="ready", frames=300_000, duration=6.8)
    return person, f"/app/v1/songs/{entry['id']}", nas.library.folder(song) / "beats.json"


def test_waiting_and_failed_have_no_beats(api, nas, monkeypatch):
    monkeypatch.setattr(nas.library, "app_beats", Mock(side_effect=AssertionError))
    person = api.join("Max").http
    entry = person.post("/app/v1/songs", json={"link": LINK}).json()
    assert (entry["status"], entry["beats"]) == ("waiting", [])
    nas.queue.fail(nas.queue.claim(PROTOCOL, None)["job"], "yt_broken")
    failed = person.get(f"/app/v1/songs/{entry['id']}").json()
    assert (failed["status"], failed["beats"]) == ("failed", [])


def test_ready_uses_admin_repairs_and_numeric_pairs(ready, nas):
    person, url, path = ready
    raw = [{"t": i / 4 + 0.1238, "down": i % 4 == 0} for i in range(24) if i != 10]
    path.write_text(json.dumps(raw))
    repaired = nas.library.detail(path.parent.name)["beats"]
    assert len(repaired) > len(raw)
    beats = person.get(url).json()["beats"]
    assert beats == [[round(b["t"], 3), int(b["down"])] for b in repaired]
    assert all(type(down) is int for _, down in beats)


def test_other_person_cannot_read_beats(api, ready, nas, monkeypatch):
    _, url, _ = ready
    read = Mock(side_effect=AssertionError)
    monkeypatch.setattr(nas.library, "app_beats", read)
    answer = api.join("Ana").http.get(url)
    assert (answer.status_code, answer.json()) == (404, NOT_YOURS)
    read.assert_not_called()


@pytest.mark.parametrize("data", [None, b"{", b"\xff", b"[{}]", b'[{"t":NaN,"down":true}]'])
def test_missing_or_broken_beats_leave_the_song_playable(ready, data):
    person, url, path = ready
    if data is None:
        assert not path.exists()
    else:
        path.write_bytes(data)
    song = person.get(url).json()
    assert (song["status"], song["beats"]) == ("ready", [])


def test_no_peaks_or_queue_lock_during_read(ready, nas, monkeypatch):
    person, url, path = ready
    path.write_text('[{"t":1,"down":true}]')
    original = library._read_json

    def read(file):
        assert file.name != "peaks.json"
        if file == path:
            assert not nas.queue._lock._is_owned()
            assert not nas.library.lock._is_owned()
        return original(file)

    monkeypatch.setattr(library, "_read_json", read)
    assert person.get(url).json()["beats"] == [[1, 1]]


def test_cache_checks_both_time_and_size(ready, monkeypatch):
    person, url, path = ready
    repair = Mock(wraps=library.repair_beats)
    monkeypatch.setattr(library, "repair_beats", repair)
    stamp = 1_800_000_000_000_000_000
    for t, time in [(1, stamp), (2, stamp + 2_000_000_000), (30, stamp + 2_000_000_000)]:
        path.write_text(json.dumps([{"t": t, "down": False}]))
        os.utime(path, ns=(time, time))
        for _ in range(2):
            assert person.get(url).json()["beats"] == [[t, 0]]
    assert repair.call_count == 3


def test_cache_holds_at_most_32_songs(nas, monkeypatch):
    repair = Mock(wraps=library.repair_beats)
    monkeypatch.setattr(library, "repair_beats", repair)
    songs = []
    for i in range(33):
        song = nas.library.add_video(f"{i:011}", "Tune", "Band")["id"]
        songs.append(song)
        path = nas.library.folder(song) / "beats.json"
        path.write_text(json.dumps([{"t": i, "down": True}]))
        os.utime(path, (1_800_000_000, 1_800_000_000))
        assert nas.library.app_beats(song) == [[i, 1]]
    for song in songs:
        nas.library.app_beats(song)
    assert repair.call_count > 33
