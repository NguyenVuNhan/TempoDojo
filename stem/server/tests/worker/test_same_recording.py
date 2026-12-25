"""A song that is already there is not split again."""

import numpy as np
import pytest
import soundfile as sf

from stemapp.worker import client, loop
from test_fingerprint import band
from test_worker import env, quick  # noqa: F401


@pytest.fixture
def add(env, tmp_path):  # noqa: F811
    """Adds a made-up song; another `volume` makes another file of the same recording."""
    made = {}

    def add(seed=1, volume=1.0, title="Song", drums=True, late=0.0, video=None):
        chords, hits = made.setdefault(seed, band(seed, 12))
        sound = np.concatenate((np.zeros(int(late * 44100)), (chords + (hits if drums else 0)) * volume))
        path = tmp_path / f"{title}.wav"
        sf.write(path, np.column_stack((sound, sound)), 44100)
        if video:
            env.recordings[video] = path
            return env.library.add_video(video, title, "", sound_only=True)["id"]
        with path.open("rb") as file:
            return env.library.add(file, path.name)["id"]

    return add


def test_another_file_of_the_same_recording_is_not_split(env, add):  # noqa: F811
    first, second = add(title="First"), add(volume=0.5, title="Second")
    worker = env.worker()
    assert worker.run_once() and worker.run_once()
    song = env.library.get(second)
    assert (env.status(first), song["status"], song["sameAs"]) == ("ready", "failed", first)
    assert song["error"] == "This is the same recording as “First”."
    assert len(env.splits) == 1
    assert list(env.work.iterdir()) == []
    assert not worker.run_once()


def test_split_anyway(env, add):  # noqa: F811
    add()
    second = add(volume=0.5)
    worker = env.worker()
    worker.run_once(), worker.run_once()
    env.queue.retry(second)
    worker.run_once()
    song = env.library.get(second)
    assert (song["status"], song["sameAs"], len(env.splits)) == ("ready", None, 2)


def test_a_version_without_drums_and_another_song_are_split(env, add):  # noqa: F811
    songs = [add(), add(drums=False), add(seed=2)]
    worker = env.worker()
    for _ in songs:
        worker.run_once()
    assert [env.status(song) for song in songs] == ["ready"] * 3


def test_songs_from_before_prints_were_kept_are_recognised_too(env, add):  # noqa: F811
    first = add()
    worker = env.worker()
    worker.run_once()
    with env.queue._database.use() as db:
        db.execute("DELETE FROM prints")
    second = add(volume=0.5)
    worker.run_once()
    assert env.library.get(second)["sameAs"] == first
    with env.queue._database.use() as db:
        assert {row["song_id"] for row in db.execute("SELECT song_id FROM prints")} == {first, second}


def test_trouble_while_looking_only_means_it_is_split(env, add, monkeypatch):  # noqa: F811
    first, second = add(), add(volume=0.5)
    worker = env.worker()
    worker.run_once()

    def cut(*_):
        raise client.Offline("cut")

    monkeypatch.setattr(loop.Nas, "alike", cut)
    worker.run_once()
    assert (env.status(first), env.status(second)) == ("ready", "ready")


def test_the_original_is_deleted_meanwhile(env, add, monkeypatch):  # noqa: F811
    first, second = add(), add(volume=0.5)
    worker = env.worker()
    worker.run_once()
    real = loop.Nas.same

    def late(nas, job, song, shift):
        if song == first and first in {s["id"] for s in env.library.list()}:
            env.queue.delete(first)
        real(nas, job, song, shift)

    monkeypatch.setattr(loop.Nas, "same", late)
    worker.run_once()
    assert env.status(second) == "waiting"
    worker.run_once()
    assert env.status(second) == "ready"


def test_another_video_of_the_same_recording_uses_the_split_that_is_there(env, add):  # noqa: F811
    first, second = add(title="First"), add(title="Second", volume=0.5, late=1.5, video="aqz-KE-bpKQ")
    moved = []
    env.queue.on_same = lambda *move: moved.append(move)
    worker = env.worker()
    assert worker.run_once() and worker.run_once()
    assert moved == [(second, first, pytest.approx(1.5, abs=0.02))]
    assert [song["id"] for song in env.library.list()] == [first]
    assert len(env.splits) == 1
    assert list(env.work.iterdir()) == []
    assert not worker.run_once()


def test_everyone_waiting_for_the_video_gets_the_split_that_is_there(env, add):  # noqa: F811
    from stemapp.nas.entries import Entries
    from stemapp.nas.people import People

    database = env.queue._database
    entries, people = Entries(database, env.library, env.queue), People(database)
    first, _ = add(title="First"), add(title="Second", late=1.5, video="aqz-KE-bpKQ")
    worker = env.worker()
    worker.run_once()
    waiting = [(person.id, entries.add(person.id, "aqz-KE-bpKQ", None)["id"])
               for person in (people.add("Max")[0], people.add("Ana")[0])]
    worker.run_once()
    for person, entry in waiting:
        mine, song = entries.get(person, entry)
        assert (song["id"], song["status"], mine["title"]) == (first, "ready", "Tune")
        assert mine["shift"] == pytest.approx(1.5, abs=0.02)
    late = entries.add(people.add("Zoe")[0].id, "aqz-KE-bpKQ", None)
    assert (late["song_id"], late["shift"]) == (first, mine["shift"])
    assert len(env.splits) == 1
