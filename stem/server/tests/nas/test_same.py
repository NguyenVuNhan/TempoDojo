"""Adding something that is already there."""

from stemapp.shared import PROTOCOL


def add(client, content=b"music", name="Band - Track.mp3"):
    return client.post("/api/songs", files={"file": (name, content)})


def test_the_same_file_again_gives_the_song_that_is_there(nas):
    owner = nas.owner()
    first = add(owner).json()
    again = add(nas.member(owner), name="Other name.mp3")
    assert (again.status_code, again.json()) == (200, first)
    assert len(nas.library.list()) == 1


def test_other_files_of_the_same_size_are_other_songs(nas):
    owner = nas.owner()
    add(owner, b"music")
    assert add(owner, b"noise").status_code == 201
    assert len(nas.library.list()) == 2


def test_the_same_file_after_a_failure_tries_again(nas):
    owner = nas.owner()
    song = add(owner).json()["id"]
    nas.queue.fail(nas.queue.claim(PROTOCOL, None)["job"], "split")
    again = add(owner).json()
    assert (again["id"], again["status"]) == (song, "waiting")


def as_same(nas, owner, *shift):
    first = add(owner, b"one", "One.mp3").json()["id"]
    nas.library.update(first, status="ready", duration=100.0)
    second = add(owner, b"two", "Two.mp3").json()["id"]
    nas.queue.same(nas.queue.claim(PROTOCOL, None)["job"], first, *shift)
    return first, second


def test_adding_a_known_copy_again_gives_the_original(nas):
    owner = nas.owner()
    first, second = as_same(nas, owner)
    assert add(owner, b"two").json()["id"] == first
    assert nas.library.get(second)["status"] == "failed"


def test_split_anyway_is_remembered(nas):
    owner = nas.owner()
    _, second = as_same(nas, owner)
    song = owner.post(f"/api/songs/{second}/retry").json()
    assert (song["status"], song["sameAs"], song["error"]) == ("waiting", None, None)
    claim = nas.queue.claim(PROTOCOL, None)
    assert (claim["song"], claim["anyway"]) == (second, True)


def test_only_finished_songs_of_about_the_same_length_are_compared(nas):
    near, far, waiting = nas.song(status="ready", duration=119.0), nas.song(status="ready", duration=121.0), nas.song()
    linked = nas.library.add_video("aqz-KE-bpKQ", "Tune", "")
    nas.library.update(linked["id"], status="ready", duration=100.0)
    job = nas.queue.claim(PROTOCOL, None)["job"]
    assert nas.queue.alike(job, 100) == [{"song": near["id"], "print": None}]
    nas.queue.save_print(job, near["id"], "abc")
    nas.queue.save_print(job, linked["id"], "def")
    assert {s["song"]: s["print"] for s in nas.queue.alike(job, 100)} == {near["id"]: "abc", linked["id"]: "def"}
    nas.queue.delete(near["id"])
    with nas.database.use() as db:
        assert [row["song_id"] for row in db.execute("SELECT song_id FROM prints")] == [linked["id"]]
    assert far["id"] and waiting["id"]


def test_a_song_deleted_while_comparing(nas):
    from conftest import KEY

    nas.song()
    job = nas.queue.claim(PROTOCOL, None)["job"]
    worker, headers = nas.browser(), {"Authorization": f"Bearer {KEY}"}
    gone = f"/worker/jobs/{job}/songs/0123456789ab"
    assert worker.get(f"{gone}/source", headers=headers).status_code in (404, 410)
    assert worker.put(f"{gone}/print", json={"print": "x"}, headers=headers).status_code == 404


def waiting_video(nas):
    first = nas.song(status="ready", duration=100.0)["id"]
    second = nas.library.add_video("aqz-KE-bpKQ", "Tune", "", sound_only=True)["id"]
    return first, second, nas.queue.claim(PROTOCOL, None)["job"]


def test_a_worker_that_cannot_say_how_far_apart_they_are_splits_it(nas):
    first, second, job = waiting_video(nas)
    nas.queue.same(job, first)
    assert nas.library.get(second)["status"] == "waiting"
    claim = nas.queue.claim(PROTOCOL, None)
    assert (claim["song"], claim["anyway"], claim["video"]) == (second, True, False)


def test_the_original_is_deleted_just_before_the_answer(nas):
    first, second, job = waiting_video(nas)
    nas.queue.delete(first)
    nas.queue.same(job, first, 1.5)
    assert nas.library.get(second)["status"] == "waiting"


def test_a_song_added_here_stays_and_says_what_it_is(nas):
    moved = []
    nas.queue.on_same = lambda *move: moved.append(move)
    first, second = as_same(nas, nas.owner(), 0.5)
    assert nas.library.get(second)["error"] == "This is the same recording as “One”."
    assert moved == [(second, first, 0.5)]


def test_the_message_has_a_sensible_shift(nas):
    from conftest import KEY

    first, _, job = waiting_video(nas)
    worker, headers = nas.browser(), {"Authorization": f"Bearer {KEY}"}
    for shift in (20.5, -21, "x"):
        body = {"song": first, "shift": shift}
        assert worker.post(f"/worker/jobs/{job}/same", json=body, headers=headers).status_code == 422
    assert worker.post(f"/worker/jobs/{job}/same", json={"song": first, "shift": -2.25}, headers=headers).status_code == 204
