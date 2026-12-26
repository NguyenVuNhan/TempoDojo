from concurrent.futures import ThreadPoolExecutor

import pytest

from stemapp.nas.entries import MOST_WAITING, PLAY_AGAIN_AFTER, UNNAMED, Entries, TooMany
from stemapp.nas.passes import Passes

FULL = "5 songs are already waiting. Add more when one is done."


@pytest.fixture
def entries(nas, clock):
    return Entries(nas.database, nas.library, nas.queue, clock)


@pytest.fixture
def max_id(nas):
    return nas.people.add("Max")[0].id


@pytest.fixture
def ana_id(nas):
    return nas.people.add("Ana")[0].id


def test_two_people_one_video_share_one_song_and_same_person_keeps_entry(nas, entries, max_id, ana_id):
    first = entries.add(max_id, "vid00000001", ("Song", "Band"))
    second = entries.add(ana_id, "vid00000001", None)
    again = entries.add(max_id, "vid00000001", ("Other", "Other"))

    assert first["id"] != second["id"]
    assert first["song_id"] == second["song_id"]
    assert again == first
    assert len(nas.library.list()) == 1
    assert first["title"] == "Song" and first["artist"] == "Band"
    assert second["title"] == UNNAMED and second["artist"] == ""
    assert nas.library.get(first["song_id"])["soundOnly"] is True


def test_ten_threads_adding_the_same_video_make_one_song_and_two_entries(nas, entries, max_id, ana_id):
    people = [max_id if i % 2 == 0 else ana_id for i in range(10)]

    with ThreadPoolExecutor(10) as pool:
        results = list(pool.map(lambda pid: entries.add(pid, "vid00000002", ("Shared", "Artist")), people))

    assert len(nas.library.list()) == 1
    assert len({r["id"] for r in results}) == 2
    assert len({r["song_id"] for r in results}) == 1


def test_get_remove_and_played_refuse_another_persons_or_unknown_entry(entries, max_id, ana_id):
    mine = entries.add(max_id, "vid00000003", ("Song", "Band"))

    for bad_id in (mine["id"], "0000000000000000"):
        for call in (
            lambda eid=bad_id: entries.get(ana_id, eid),
            lambda eid=bad_id: entries.remove(ana_id, eid),
            lambda eid=bad_id: entries.played(ana_id, eid),
        ):
            with pytest.raises(KeyError) as exc:
                call()
            assert exc.value.args == (bad_id,)


def test_sixth_waiting_song_raises_too_many_and_ready_or_failed_still_work(nas, entries, max_id, ana_id):
    ready_song = nas.library.add_video("vid_ready01", "Ready", "Band", sound_only=True)
    nas.library.update(ready_song["id"], status="ready")

    for i in range(MOST_WAITING):
        entries.add(max_id, f"vid_wait_{i:02d}", (f"Wait {i}", "Band"))

    songs_before = {s["id"] for s in nas.library.list()}
    with pytest.raises(TooMany, match=FULL):
        entries.add(max_id, "vid_wait_99", ("Too many", "Band"))
    assert {s["id"] for s in nas.library.list()} == songs_before

    # Returning the person's own existing entry never raises.
    assert entries.add(max_id, "vid_wait_00", None)["video"] == "vid_wait_00"

    # A video whose split is already ready is still accepted.
    ready_entry = entries.add(max_id, "vid_ready01", ("Ready", "Band"))
    assert ready_entry["song_id"] == ready_song["id"]

    # A failed song does not count as waiting, so another new song is accepted.
    first_id = entries.of(max_id)[-1]["song_id"]
    nas.library.update(first_id, status="failed", error="boom")
    entries.add(max_id, "vid_wait_05", ("Wait 5", "Band"))
    assert len([s for s in entries.of(max_id) if s["status"] == "waiting"]) == MOST_WAITING


def test_failed_split_is_waiting_again_when_added_again(nas, entries, max_id, ana_id):
    entry = entries.add(max_id, "vid_fail_01", ("Fail", "Band"))
    nas.library.update(entry["song_id"], status="failed", error="boom")

    again = entries.add(max_id, "vid_fail_01", None)
    assert again["id"] == entry["id"]
    assert nas.library.get(entry["song_id"])["status"] == "waiting"

    nas.library.update(entry["song_id"], status="failed", error="boom again")
    other = entries.add(ana_id, "vid_fail_01", None)
    assert other["song_id"] == entry["song_id"]
    assert nas.library.get(entry["song_id"])["status"] == "waiting"


def test_find_video_with_same_as_retries_and_uses_it(nas, entries, max_id):
    first = nas.library.add_video("vid_same_01", "Original", "Band", sound_only=True)
    second = nas.library.add_video("vid_same_02", "Copy", "Band", sound_only=True)
    nas.library.update(second["id"], status="failed", sameAs=first["id"], error="same")

    entry = entries.add(max_id, "vid_same_02", ("Copy", "Band"))
    song = nas.library.get(second["id"])
    assert entry["song_id"] == second["id"]
    assert entry["shift"] == 0
    assert song["status"] == "waiting"
    assert song["sameAs"] is None
    assert song["anyway"] is True


def test_removing_entry_leaves_song_and_other_persons_entry(nas, entries, max_id, ana_id):
    first = entries.add(max_id, "vid_keep_01", ("Keep", "Band"))
    second = entries.add(ana_id, "vid_keep_01", ("Keep", "Band"))

    entries.remove(max_id, first["id"])
    with pytest.raises(KeyError):
        entries.get(max_id, first["id"])
    assert entries.get(ana_id, second["id"])[0] == second
    assert nas.library.get(first["song_id"])["id"] == first["song_id"]


def test_forget_song_removes_entries_and_known_and_adding_again_works(nas, entries, max_id):
    first = entries.add(max_id, "vid_fgt_001", ("Forget", "Band"))
    song_id = first["song_id"]

    entries.forget_song(song_id)
    assert entries.of(max_id) == []

    nas.queue.delete(song_id)
    second = entries.add(max_id, "vid_fgt_001", ("Forget again", "Band"))
    assert second["id"] != first["id"]
    assert second["song_id"] != song_id


def test_deleted_song_raises_on_get_and_adding_again_makes_new_song_and_entry(nas, entries, max_id):
    first = entries.add(max_id, "vid_del_001", ("Gone", "Band"))
    nas.queue.delete(first["song_id"])

    with pytest.raises(KeyError):
        entries.get(max_id, first["id"])

    second = entries.add(max_id, "vid_del_001", ("Back", "Band"))
    assert second["id"] != first["id"]
    assert second["song_id"] != first["song_id"]


def test_moved_updates_entries_and_known_even_after_old_song_is_deleted(nas, entries, max_id, ana_id):
    third_id = nas.people.add("Zoe")[0].id
    old_song = nas.library.add_video("vid_old_001", "Old", "Band", sound_only=True)
    new_song = nas.library.add_video("vid_new_001", "New", "Band", sound_only=True)

    e1 = entries.add(max_id, "vid_old_001", ("Old", "Band"))
    e2 = entries.add(ana_id, "vid_old_001", ("Old", "Band"))
    entries.moved(old_song["id"], new_song["id"], 1.5)
    nas.queue.delete(old_song["id"])

    assert entries.get(max_id, e1["id"])[0]["song_id"] == new_song["id"]
    assert entries.get(max_id, e1["id"])[0]["shift"] == 1.5
    assert entries.get(ana_id, e2["id"])[0]["song_id"] == new_song["id"]
    assert entries.get(ana_id, e2["id"])[0]["shift"] == 1.5

    e3 = entries.add(third_id, "vid_old_001", ("Old", "Band"))
    assert e3["song_id"] == new_song["id"]
    assert e3["shift"] == 1.5


def test_plays_dedupe_and_usage_windows(nas, entries, clock, max_id, ana_id):
    entry = entries.add(max_id, "vid_play_01", ("Play", "Band"))

    t0 = clock()
    entries.played(max_id, entry["id"])
    clock.wait(600)  # 10 min: ignored
    entries.played(max_id, entry["id"])
    clock.wait(PLAY_AGAIN_AFTER - 600 + 60)  # 31 min total: counts
    entries.played(max_id, entry["id"])
    t_last = clock()

    assert entries.of(max_id)[0]["plays"] == 2
    assert entries.of(max_id)[0]["last_played"] == t_last

    # Insert plays 8 and 31 days ago directly for ana_id.
    with nas.database.use() as db:
        db.execute(
            "INSERT INTO plays (person_id, song_id, at) VALUES (?, ?, ?)",
            (ana_id, entry["song_id"], t_last - 8 * 86400),
        )
        db.execute(
            "INSERT INTO plays (person_id, song_id, at) VALUES (?, ?, ?)",
            (ana_id, entry["song_id"], t_last - 31 * 86400),
        )

    usage = entries.usage()
    assert usage[max_id] == {"songs": 1, "plays7": 2, "plays30": 2, "last_used": t_last}
    assert usage[ana_id] == {"songs": 0, "plays7": 0, "plays30": 1, "last_used": t_last - 8 * 86400}
    assert t0 < t_last


def test_named_updates_only_unnamed_entries(entries, max_id, ana_id):
    unnamed = entries.add(max_id, "vid_name_01", None)
    custom = entries.add(ana_id, "vid_name_01", ("My Title", "My Artist"))

    entries.named(unnamed["song_id"], "Real Title", "Real Artist")

    assert entries.get(max_id, unnamed["id"])[0]["title"] == "Real Title"
    assert entries.get(max_id, unnamed["id"])[0]["artist"] == "Real Artist"
    assert entries.get(ana_id, custom["id"])[0]["title"] == "My Title"
    assert entries.get(ana_id, custom["id"])[0]["artist"] == "My Artist"


def test_listeners_usage_and_of(nas, entries, clock, max_id, ana_id):
    idle_id = nas.people.add("beta")[0].id
    passes = Passes(nas.database, clock)
    code = passes.new_code(idle_id)
    passes.activate(code, "Phone", "203.0.113.9")
    pass_time = clock()

    clock.wait(10)
    first = entries.add(max_id, "vid_list_01", ("First", "Band"))
    clock.wait(10)
    second = entries.add(max_id, "vid_list_02", ("Second", "Band"))
    entries.add(ana_id, "vid_list_01", ("First", "Band"))

    assert entries.listeners() == {
        first["song_id"]: ["Ana", "Max"],
        second["song_id"]: ["Max"],
    }

    empty_id = nas.people.add("Zero")[0].id
    usage = entries.usage()
    assert usage[idle_id] == {"songs": 0, "plays7": 0, "plays30": 0, "last_used": pass_time}
    assert usage[empty_id] == {"songs": 0, "plays7": 0, "plays30": 0, "last_used": None}

    nas.queue.delete(first["song_id"])
    rows = entries.of(max_id)
    assert [r["id"] for r in rows] == [second["id"], first["id"]]
    assert rows[0]["status"] == "waiting" and rows[0]["plays"] == 0 and rows[0]["last_played"] is None
    assert rows[1]["status"] == "gone" and rows[1]["plays"] == 0 and rows[1]["last_played"] is None


def test_a_waiting_song_goes_when_the_last_person_removes_it(nas, entries, max_id, ana_id):
    mine = entries.add(max_id, "vid_last_01", ("Song", "Band"))
    hers = entries.add(ana_id, "vid_last_01", ("Song", "Band"))
    entries.remove(max_id, mine["id"])
    assert nas.library.get(mine["song_id"])["status"] == "waiting"
    entries.remove(ana_id, hers["id"])
    assert nas.library.list() == []


@pytest.mark.parametrize("status", ["downloading", "splitting", "ready", "failed"])
def test_a_song_past_waiting_stays_when_nobody_has_it(nas, entries, max_id, status):
    entry = entries.add(max_id, "vid_past_01", ("Song", "Band"))
    nas.library.update(entry["song_id"], status=status)
    entries.remove(max_id, entry["id"])
    assert nas.library.get(entry["song_id"])["status"] == status


def test_the_owners_waiting_song_stays_when_nobody_has_it(nas, entries, max_id):
    nas.library.add_video("vid_ownr_01", "Song", "Band")
    entry = entries.add(max_id, "vid_ownr_01", ("Song", "Band"))
    entries.remove(max_id, entry["id"])
    assert nas.library.get(entry["song_id"])["status"] == "waiting"


def test_a_nameless_entry_gets_its_name_when_added_again(entries, max_id):
    entry = entries.add(max_id, "vid_name_02", None)
    again = entries.add(max_id, "vid_name_02", ("Real Title", "Real Artist"))
    assert again == entry | {"title": "Real Title", "artist": "Real Artist"}
    assert entries.get(max_id, entry["id"])[0] == again


@pytest.mark.parametrize("own", [True, False])
def test_a_failed_split_deleted_while_it_is_added_again_makes_a_new_one(nas, entries, max_id, ana_id, monkeypatch, own):
    first = entries.add(max_id, "vid_race_01", ("Song", "Band"))
    nas.library.update(first["song_id"], status="failed", error="boom")
    retry = nas.queue.retry

    def deleted_just_before(song_id):
        nas.queue.delete(song_id)
        return retry(song_id)

    monkeypatch.setattr(nas.queue, "retry", deleted_just_before)
    person = max_id if own else ana_id
    again = entries.add(person, "vid_race_01", ("Song", "Band"))
    assert again["song_id"] != first["song_id"]
    assert entries.get(person, again["id"])[1]["status"] == "waiting"
