import io
import json
import re
from pathlib import Path

import numpy as np
import pytest
import soundfile as sf
from mutagen.flac import FLAC
from mutagen.id3 import ID3, TIT2, TPE1

from stemapp.nas.library import Library

PARTS = ("vocals", "drums", "bass", "guitar", "piano", "other")
HEX_ID_RE = re.compile(r"^[0-9a-f]{12}$")


def _make_tagged_flac(path: Path, title: str, artist: str) -> bytes:
    samples = np.zeros((4410, 2), dtype=np.int16)
    sf.write(path, samples, 44100, format="FLAC", subtype="PCM_16")
    audio = FLAC(path)
    audio["title"] = title
    audio["artist"] = artist
    audio.save()
    return path.read_bytes()


def _make_tagged_mp3(path: Path, title: str, artist: str) -> bytes:
    path.write_bytes(b"")
    tags = ID3()
    tags.add(TIT2(encoding=3, text=title))
    tags.add(TPE1(encoding=3, text=artist))
    tags.save(path)
    return path.read_bytes()


def test_ids_are_12_hex_chars_and_duplicates_create_two_songs(tmp_path):
    lib = Library(tmp_path)
    payload = b"raw-audio-bytes"
    first = lib.add(io.BytesIO(payload), "song.mp3")
    second = lib.add(io.BytesIO(payload), "song.mp3")

    assert HEX_ID_RE.fullmatch(first["id"])
    assert HEX_ID_RE.fullmatch(second["id"])
    assert first["id"] != second["id"]
    assert len(lib.list()) == 2
    assert (lib.folder(first["id"]) / "source.mp3").read_bytes() == payload
    assert (lib.folder(second["id"]) / "source.mp3").read_bytes() == payload


def test_title_and_artist_come_from_flac_tags(tmp_path):
    lib = Library(tmp_path)
    src = tmp_path / "ignored-name.flac"
    data = _make_tagged_flac(src, title="Helena", artist="My Chemical Romance")

    song = lib.add(io.BytesIO(data), "Someone Else - Wrong Name.flac")

    assert song["title"] == "Helena"
    assert song["artist"] == "My Chemical Romance"


def test_title_and_artist_come_from_mp3_id3_tags(tmp_path):
    lib = Library(tmp_path)
    src = tmp_path / "ignored.mp3"
    data = _make_tagged_mp3(src, title="Welcome to the Black Parade", artist="My Chemical Romance")

    song = lib.add(io.BytesIO(data), "track01.mp3")

    assert song["title"] == "Welcome to the Black Parade"
    assert song["artist"] == "My Chemical Romance"


def test_filename_fallback_with_and_without_artist(tmp_path):
    lib = Library(tmp_path)
    dashed = lib.add(io.BytesIO(b"no tags"), "My Chemical Romance - Black Parade.mp3")
    plain = lib.add(io.BytesIO(b"no tags"), "song.mp3")

    assert dashed["artist"] == "My Chemical Romance"
    assert dashed["title"] == "Black Parade"
    assert plain["title"] == "song"
    assert plain["artist"] == ""


@pytest.mark.parametrize("filename", ["../../evil.mp3", "Beyoncé 🎵.mp3", "CON.mp3"])
def test_unusual_filenames_stay_inside_library_as_source_mp3(tmp_path, filename):
    lib = Library(tmp_path)
    song = lib.add(io.BytesIO(b"audio"), filename)

    song_dir = lib.folder(song["id"]).resolve()
    source_path = (song_dir / "source.mp3").resolve()
    assert song_dir.is_relative_to(tmp_path.resolve() / "songs")
    assert source_path.is_file()
    assert source_path.name == "source.mp3"
    assert [p.name for p in song_dir.glob("source*")] == ["source.mp3"]


@pytest.mark.parametrize(
    "bad_id",
    [
        "",
        "abc",
        "0123456789a",
        "0123456789abc",
        "0123456789ag",
        "ABCDEF012345",
        "../012345678",
        "0123456789ab\n",
    ],
)
def test_invalid_ids_raise_key_error(tmp_path, bad_id):
    lib = Library(tmp_path)
    with pytest.raises(KeyError):
        lib.folder(bad_id)
    with pytest.raises(KeyError):
        lib.get(bad_id)
    with pytest.raises(KeyError):
        lib.update(bad_id, title="Nope")
    with pytest.raises(KeyError):
        lib.delete(bad_id)
    with pytest.raises(KeyError):
        lib.detail(bad_id)


def test_missing_valid_id_raises_key_error(tmp_path):
    lib = Library(tmp_path)
    missing = "0123456789ab"
    with pytest.raises(KeyError):
        lib.get(missing)
    with pytest.raises(KeyError):
        lib.update(missing, title="Nope")
    with pytest.raises(KeyError):
        lib.delete(missing)
    with pytest.raises(KeyError):
        lib.detail(missing)


def test_list_returns_newest_first(tmp_path):
    lib = Library(tmp_path)
    older = lib.add(io.BytesIO(b"a"), "older.mp3")
    newer = lib.add(io.BytesIO(b"b"), "newer.mp3")
    lib.update(older["id"], addedAt="2026-01-01T00:00:00+00:00")
    lib.update(newer["id"], addedAt="2026-01-02T00:00:00+00:00")

    assert [s["id"] for s in lib.list()] == [newer["id"], older["id"]]


def test_detail_survives_new_library_instance(tmp_path):
    lib = Library(tmp_path)
    song = lib.add(io.BytesIO(b"a"), "song.mp3")
    beats = [{"t": 0.5, "down": True}, {"t": 1.0, "down": False}]
    peaks = {part: [10, 20] for part in PARTS}
    song_dir = lib.folder(song["id"])
    (song_dir / "beats.json").write_text(json.dumps(beats), encoding="utf-8")
    (song_dir / "peaks.json").write_text(json.dumps(peaks), encoding="utf-8")

    reopened = Library(tmp_path)
    detail = reopened.detail(song["id"])

    assert detail["song"]["id"] == song["id"]
    assert detail["beats"] == beats
    assert detail["peaks"] == peaks


def test_detail_evens_out_messy_beats_but_keeps_the_original_file(tmp_path):
    lib = Library(tmp_path)
    song = lib.add(io.BytesIO(b"a"), "song.mp3")
    messy = [{"t": round(i * 0.4, 2), "down": i % 4 == 0} for i in range(40)]
    messy.insert(21, {"t": 8.13, "down": False})
    path = lib.folder(song["id"]) / "beats.json"
    path.write_text(json.dumps(messy), encoding="utf-8")

    assert len(lib.detail(song["id"])["beats"]) == 40
    assert json.loads(path.read_text(encoding="utf-8")) == messy


def test_delete_removes_only_that_song_folder(tmp_path):
    lib = Library(tmp_path)
    first = lib.add(io.BytesIO(b"1"), "first.mp3")
    second = lib.add(io.BytesIO(b"2"), "second.mp3")

    lib.delete(first["id"])

    assert not lib.folder(first["id"]).exists()
    assert lib.folder(second["id"]).exists()
    assert [s["id"] for s in lib.list()] == [second["id"]]
    with pytest.raises(KeyError):
        lib.get(first["id"])


def test_corrupt_song_json_does_not_stop_list(tmp_path):
    lib = Library(tmp_path)
    good = lib.add(io.BytesIO(b"1"), "good.mp3")
    bad = lib.add(io.BytesIO(b"2"), "bad.mp3")

    (lib.folder(bad["id"]) / "song.json").write_text("{not valid json", encoding="utf-8")

    songs = lib.list()
    assert [s["id"] for s in songs] == [good["id"]]


def test_add_sets_has_video_for_mp4_only_and_add_video_creates_video_entry(tmp_path):
    lib = Library(tmp_path)
    uploaded = lib.add(io.BytesIO(b"a"), "song.mp3")
    assert uploaded["hasVideo"] is False

    mp4_song = lib.add(io.BytesIO(b"v"), "Band - Clip.mp4")
    assert mp4_song["hasVideo"] is True
    assert (lib.folder(mp4_song["id"]) / "source.mp4").read_bytes() == b"v"

    mp4_upper = lib.add(io.BytesIO(b"v"), "CLIP.MP4")
    assert mp4_upper["hasVideo"] is True

    url = "https://www.youtube.com/watch?v=dQw4w9WgXcQ"
    yt = lib.add_video("dQw4w9WgXcQ", "Tune", "")
    assert HEX_ID_RE.fullmatch(yt["id"])
    assert yt["title"] == "Tune"
    assert yt["artist"] == ""
    assert yt["status"] == "waiting"
    assert yt["progress"] == 0
    assert yt["error"] is None
    assert yt["hasVideo"] is True
    assert yt["sourceUrl"] == url
    assert lib.get(yt["id"]) == yt
    assert lib.find_video("dQw4w9WgXcQ") == yt


def test_songs_that_only_have_the_id_of_their_video_are_found(tmp_path):
    lib = Library(tmp_path)
    song = lib.add_video("dQw4w9WgXcQ", "Tune", "")
    path = lib.folder(song["id"]) / "song.json"
    old = {k: v for k, v in song.items() if k not in ("sourceUrl", "hasVideo")} | {"youtube": "dQw4w9WgXcQ"}
    path.write_text(json.dumps(old), encoding="utf-8")
    assert lib.find_video("dQw4w9WgXcQ")["id"] == song["id"]


def test_legacy_song_json_defaults_has_video_to_false(tmp_path):
    lib = Library(tmp_path)
    song = lib.add(io.BytesIO(b"a"), "legacy.mp3")
    song_path = lib.folder(song["id"]) / "song.json"
    raw = json.loads(song_path.read_text(encoding="utf-8"))
    raw.pop("hasVideo", None)
    song_path.write_text(json.dumps(raw), encoding="utf-8")

    assert lib.get(song["id"])["hasVideo"] is False
    assert lib.list()[0]["hasVideo"] is False


def test_the_size_counts_what_is_there_while_files_come_and_go(tmp_path, monkeypatch):
    lib = Library(tmp_path)
    song = lib.add(io.BytesIO(b"x" * 1000), "a.mp3")["id"]
    whole = lib.size(song)
    assert whole > 1000
    real = type(tmp_path).rglob
    monkeypatch.setattr(type(tmp_path), "rglob", lambda self, pattern: [*real(self, pattern), self / "just-moved"])
    monkeypatch.setattr(type(tmp_path), "is_file", lambda self: True)
    assert lib.size(song) == whole


def test_a_video_can_be_added_for_its_sound_only(tmp_path):
    lib = Library(tmp_path)
    plain, sound = lib.add_video("aaaaaaaaaaa", "A", ""), lib.add_video("bbbbbbbbbbb", "B", "", sound_only=True)
    assert (plain["hasVideo"], "soundOnly" in plain) == (True, False)
    assert (sound["hasVideo"], sound["soundOnly"]) == (False, True)
    assert lib.find_video("bbbbbbbbbbb")["id"] == sound["id"]
