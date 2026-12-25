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


def as_same(nas, owner):
    first = add(owner, b"one", "One.mp3").json()["id"]
    nas.library.update(first, status="ready", duration=100.0)
    second = add(owner, b"two", "Two.mp3").json()["id"]
    nas.queue.same(nas.queue.claim(PROTOCOL, None)["job"], first)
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
