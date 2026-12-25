"""Moving songs from the old library on the PC to the NAS."""

import hashlib
import json
import shutil

import numpy as np
import pytest
import soundfile as sf

from stemapp.nas.app import build
from stemapp.nas.config import Config
from stemapp.nas.settings import Settings, default_state
from stemapp.shared import PARTS, expected_files
from stemapp.worker.audio import write_pieces
from stemapp.worker.export import export_song, main

SONG = "0123456789ab"
FRAMES = 230_000
STATE = {**default_state(), "speed": 70.0, "loop": {"a": 1.0, "b": 2.0, "on": True}, "beats": [{"t": 1.0, "down": True}]}


def snapshot(folder):
    return {p.relative_to(folder).as_posix(): hashlib.sha256(p.read_bytes()).hexdigest() for p in folder.rglob("*") if p.is_file()}


@pytest.fixture
def old(tmp_path):
    folder = tmp_path / "old" / "songs" / SONG
    folder.mkdir(parents=True)
    sf.write(tmp_path / "a.wav", np.zeros((FRAMES, 2), dtype=np.int16), 44100)
    for part in PARTS:
        write_pieces(tmp_path / "a.wav", folder / "parts" / part, FRAMES)
    (folder / "source.mp3").write_bytes(b"source")
    song = {"id": SONG, "title": "Old Song", "artist": "Band", "duration": 5.2, "frames": FRAMES, "status": "ready",
            "progress": 100, "error": None, "addedAt": "2026-12-23T00:00:00+00:00"}
    (folder / "song.json").write_text(json.dumps(song))
    (folder / "beats.json").write_text('[{"t": 0.5, "down": true}]')
    (folder / "beats.backup.json").write_text("[]")
    (folder / "peaks.json").write_text(json.dumps({part: [1] for part in PARTS}))
    (folder / "state.json").write_text(json.dumps(STATE))
    return folder


@pytest.fixture
def nas(tmp_path):
    parts = build(Config(tmp_path / "nas", "https://songs.example.me"))
    yield parts
    parts.database.close()


def set_up(nas):
    return nas.people.create_owner(nas.people.setup_code(), "Olive", "correct horse", "a")


def test_a_song_moves_with_everything_and_the_old_library_stays_as_it_was(old, nas, tmp_path, monkeypatch, capsys):
    before = snapshot(tmp_path / "old")
    target = tmp_path / "nas" / "import"
    monkeypatch.setattr("sys.argv", ["export", str(tmp_path / "old"), str(target)])
    main()
    main()
    assert capsys.readouterr().out == "Old Song: packed\nOld Song: skipped\n"
    assert snapshot(tmp_path / "old") == before

    assert nas.importer.run() == []  # nobody to give the settings to yet
    owner = set_up(nas)
    assert nas.importer.run() == [SONG]
    library = nas.queue._library
    song = library.get(SONG)
    assert (song["title"], song["addedAt"], song["status"]) == ("Old Song", "2026-12-23T00:00:00+00:00", "ready")
    files = snapshot(library.folder(SONG))
    assert set(files) == expected_files(FRAMES) | {"song.json", "source.mp3"}
    assert all(files[path] == before[f"songs/{SONG}/{path}"] for path in files if not path.startswith("small/"))
    assert Settings(nas.database).get(owner.id, SONG) == STATE
    assert list(target.iterdir()) == []


def test_importing_the_same_song_again_changes_nothing(old, nas, tmp_path, caplog):
    owner = set_up(nas)
    target = tmp_path / "nas" / "import" / SONG
    export_song(old, target)
    nas.importer.run()
    Settings(nas.database).change(owner.id, SONG, {"speed": 90})
    before = snapshot(nas.queue._library.folder(SONG))
    export_song(old, target)
    assert nas.importer.run() == []
    assert nas.importer.run() == []
    assert caplog.text.count("already in the library") == 1
    assert snapshot(nas.queue._library.folder(SONG)) == before
    assert Settings(nas.database).get(owner.id, SONG)["speed"] == 90


def test_a_song_still_being_copied_waits_and_a_damaged_one_is_left(old, nas, tmp_path, caplog):
    set_up(nas)
    packed = tmp_path / "packed" / SONG
    export_song(old, packed)
    target = tmp_path / "nas" / "import" / SONG
    shutil.copytree(packed, target)
    piece = target / "small" / "drums" / "0001.m4a"
    whole = piece.read_bytes()
    piece.write_bytes(whole[:10])
    assert nas.importer.run() == []
    assert caplog.text == ""
    piece.write_bytes(bytes(len(whole)))
    assert nas.importer.run() == []
    assert "small/drums/0001.m4a was damaged" in caplog.text
    assert nas.queue._library.list() == []


def test_unfinished_songs_are_not_packed(old, tmp_path):
    song = json.loads((old / "song.json").read_text())
    (old / "song.json").write_text(json.dumps({**song, "status": "failed"}))
    assert not export_song(old, tmp_path / "out")
    assert not (tmp_path / "out").exists()
