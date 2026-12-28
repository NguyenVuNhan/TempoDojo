import hashlib
import io
import json

import pytest

from stemapp.nas.queue import BadFile, Gone, Missing, Queue, WrongVersion
from stemapp.shared import PARTS, PROTOCOL, expected_files

FRAMES = 1000


def result(tag="a", frames=FRAMES, has_video=False):
    files = {path: f"{tag}:{path}".encode() for path in expected_files(frames, has_video)}
    files["beats.json"] = json.dumps([{"t": 0.5, "down": True}]).encode()
    files["peaks.json"] = json.dumps({part: [1] for part in PARTS}).encode()
    return files


def sums(files):
    return {path: hashlib.sha256(content).hexdigest() for path, content in files.items()}


@pytest.fixture
def q(nas):
    class Helper:
        def add(self, name="a.mp3"):
            nas.clock.wait(1)
            return nas.library.add(io.BytesIO(b"x"), name)["id"]

        def claim(self, have=None):
            claim = nas.queue.claim(PROTOCOL, have)
            if claim and "source" in claim:
                nas.queue.source(claim["job"])  # as the worker does at once
            return claim

        def send(self, job, files):
            for path, content in files.items():
                nas.queue.put(job, path, content, hashlib.sha256(content).hexdigest())

        def status(self, song):
            return nas.library.get(song)["status"]

    return Helper()


def test_oldest_first_and_one_at_a_time(nas, q):
    first, second = q.add(), q.add()
    claim = q.claim()
    assert (claim["song"], claim["source"]) == (first, "source.mp3")
    assert (q.status(first), q.status(second)) == ("splitting", "waiting")
    files = result()
    q.send(claim["job"], files)
    nas.queue.finish(claim["job"], FRAMES, sums(files))
    song = nas.library.get(first)
    assert (song["status"], song["progress"], song["frames"], song["error"]) == ("ready", 100, FRAMES, None)
    assert song["duration"] == pytest.approx(FRAMES / 44100)
    folder = nas.library.folder(first)
    assert {p.relative_to(folder).as_posix() for p in folder.rglob("*") if p.is_file()} == expected_files(FRAMES) | {
        "song.json",
        "source.mp3",
    }
    assert q.claim()["song"] == second
    assert q.status(second) == "splitting"


def test_nothing_to_do(q):
    assert q.claim() is None


def test_five_minutes_of_silence_loses_the_job_and_the_song_goes_first(nas, q, clock):
    first, second, third = q.add(), q.add(), q.add()
    files = result()
    job = q.claim()["job"]
    q.send(job, files)
    nas.queue.finish(job, FRAMES, sums(files))
    job = q.claim()["job"]
    clock.wait(299)
    nas.queue.progress(job, 40)
    clock.wait(299)
    nas.queue.check_silence()
    assert q.status(second) == "splitting"
    clock.wait(1)
    nas.queue.check_silence()
    assert (q.status(second), nas.library.get(second)["progress"]) == ("waiting", 0)
    for call in (
        lambda: nas.queue.progress(job, 50),
        lambda: nas.queue.put(job, "beats.json", b"[]", hashlib.sha256(b"[]").hexdigest()),
        lambda: nas.queue.finish(job, FRAMES, sums(files)),
        lambda: nas.queue.fail(job, "split"),
        lambda: nas.queue.source(job),
    ):
        with pytest.raises(Gone) as gone:
            call()
        assert gone.value.reason == "lost"
    assert q.status(second) == "waiting"
    assert q.claim()["song"] == second


def test_an_interrupted_song_goes_before_older_ones(nas, q, clock):
    q.add("old.mp3")
    young = q.add("young.mp3")
    with nas.database.use() as db:
        db.execute("INSERT INTO lost VALUES (?, 1)", (young,))
    assert q.claim()["song"] == young


def test_a_restarted_worker_gets_the_song_again_and_three_crashes_fail_it(nas, q):
    song, other = q.add(), q.add()
    assert [q.claim()["song"] for _ in range(3)] == [song] * 3
    job = q.claim()["job"]
    assert q.status(other) == "splitting"
    nas.queue.fail(job, "split")
    assert nas.library.get(song)["error"] == "The PC stopped three times while working on this song."
    nas.queue.retry(song)
    nas.queue.fail(q.claim()["job"], "split")
    assert nas.library.get(song)["error"].startswith("Splitting failed")


def test_a_finished_result_is_delivered_without_starting_over(nas, q, clock):
    song = q.add()
    files = result()
    job = q.claim()["job"]
    q.claim()
    job = q.claim()["job"]
    sent = dict(list(files.items())[:5])
    q.send(job, sent)
    clock.wait(301)
    older = q.add()
    claim = q.claim(have=song)
    assert claim["song"] == song != older
    assert nas.queue.received(claim["job"]) == sums(sent)
    q.send(claim["job"], {p: c for p, c in files.items() if p not in sent})
    nas.queue.finish(claim["job"], FRAMES, sums(files))
    assert q.status(song) == "ready"


def test_a_result_is_accepted_even_after_the_song_was_given_up(nas, q):
    song = q.add()
    for _ in range(4):
        q.claim()
    assert q.status(song) == "failed"
    assert q.claim(have=song)["song"] == song


def test_pieces_of_an_abandoned_try_are_cleared(nas, q):
    q.add()
    q.send(q.claim()["job"], result("old"))
    assert nas.queue.received(q.claim()["job"]) == {}


def test_a_result_for_a_deleted_or_ready_song_is_not_wanted(nas, q):
    song = q.add()
    job = q.claim()["job"]
    nas.queue.delete(song)
    for call in (lambda: nas.queue.progress(job, 5), lambda: nas.queue.put(job, "beats.json", b"", hashlib.sha256(b"").hexdigest())):
        with pytest.raises(Gone) as gone:
            call()
        assert gone.value.reason == "deleted"
    assert not nas.library.folder(song).exists()
    assert q.claim(have=song) is None


def test_missing_and_damaged_pieces_are_named(nas, q):
    song = q.add()
    files = result()
    job = q.claim()["job"]
    q.send(job, {p: c for p, c in files.items() if p != "small/bass/0000.m4a"})
    (nas.library.folder(song) / ".incoming/parts/drums/0000.flac").write_bytes(b"rot")
    with pytest.raises(Missing) as missing:
        nas.queue.finish(job, FRAMES, sums(files))
    assert missing.value.paths == ["parts/drums/0000.flac", "small/bass/0000.m4a"]
    assert q.status(song) == "splitting"
    with pytest.raises(BadFile):
        nas.queue.put(job, "beats.json", b"[]", "0" * 64)
    with pytest.raises(BadFile):
        nas.queue.finish(job, FRAMES + 220_500, sums(files))


def test_unreadable_beats_are_refused(nas, q):
    q.add()
    for bad in (b"{", b'{"a": 1}', b'[{"t": "x", "down": true}]', b"5"):
        files = result() | {"beats.json": bad}
        job = q.claim()["job"]
        q.send(job, files)
        with pytest.raises(BadFile):
            nas.queue.finish(job, FRAMES, sums(files))
        nas.queue.fail(job, "beats")
        nas.queue.retry(nas.library.list()[0]["id"])


@pytest.mark.parametrize(
    "path",
    ["../song.json", "song.json", "parts/../../x.flac", "parts\\drums\\0000.flac", "C:/x", "/etc/passwd",
     "parts/drums/0000.m4a", "small/kazoo/0000.m4a", "parts/drums/00000.flac", "parts/drums/0000.flac\n", "parts/drums/٠٠٠٠.flac", ""],
)
def test_only_expected_paths_are_written(nas, q, path):
    q.add()
    job = q.claim()["job"]
    before = sorted(nas.config.data_dir.rglob("*"))
    with pytest.raises(BadFile):
        nas.queue.put(job, path, b"x", hashlib.sha256(b"x").hexdigest())
    assert sorted(nas.config.data_dir.rglob("*")) == before


@pytest.mark.parametrize("stop_after", range(1, 6))
def test_the_nas_stopping_while_putting_a_result_in_place(nas, q, clock, monkeypatch, stop_after):
    song = q.add()
    files = result()
    job = q.claim()["job"]
    q.send(job, files)

    class PowerCut(BaseException):
        pass

    import stemapp.nas.queue as module

    real, calls = module.os.replace, 0

    def replace(a, b):
        nonlocal calls
        if ".incoming" in str(a) and calls == stop_after:
            raise PowerCut
        calls += ".incoming" in str(a)
        return real(a, b)

    monkeypatch.setattr(module.os, "replace", replace)
    try:
        nas.queue.finish(job, FRAMES, sums(files))
    except PowerCut:
        assert q.status(song) == "splitting"
    monkeypatch.setattr(module.os, "replace", real)
    Queue(nas.database, nas.library, clock)
    assert q.status(song) == "ready"
    folder = nas.library.folder(song)
    assert {p: (folder / p).read_bytes() for p in files} == files
    assert not (folder / ".incoming").exists()


def test_time_the_nas_was_off_does_not_count(nas, q, clock):
    song = q.add()
    job = q.claim()["job"]
    clock.wait(4000)
    again = Queue(nas.database, nas.library, clock)
    again.progress(job, 10)
    assert q.status(song) == "splitting"


def test_a_song_left_splitting_without_a_job_goes_back(nas, q, clock):
    song = q.add()
    nas.library.update(song, status="splitting", progress=50)
    Queue(nas.database, nas.library, clock)
    assert q.status(song) == "waiting"


def test_worker_state(nas, q, clock):
    assert nas.queue.worker_state() == "away"
    q.claim()
    clock.wait(60)
    assert nas.queue.worker_state() == "ok"
    clock.wait(1)
    assert nas.queue.worker_state() == "away"
    with pytest.raises(WrongVersion):
        nas.queue.claim(99, None)
    clock.wait(60)
    assert nas.queue.worker_state() == "outdated"
    q.claim()
    assert nas.queue.worker_state() == "ok"


def test_progress_never_goes_back(nas, q):
    song = q.add()
    job = q.claim()["job"]
    for value in (10, 5, 400, -3):
        nas.queue.progress(job, value)
    assert nas.library.get(song)["progress"] == 99


def test_a_disk_that_fills_while_finishing_never_leaves_a_song_incomplete(nas, q, clock, monkeypatch):
    import errno

    song = q.add()
    files = result()
    job = q.claim()["job"]
    q.send(job, files)
    real = nas.library.update

    def full(song_id, **fields):
        if fields.get("status") == "ready":
            raise OSError(errno.ENOSPC, "No space left on device")
        return real(song_id, **fields)

    monkeypatch.setattr(nas.library, "update", full)
    with pytest.raises(OSError):
        nas.queue.finish(job, FRAMES, sums(files))
    with pytest.raises(OSError):
        nas.queue.finish(job, FRAMES, sums(files))
    monkeypatch.setattr(nas.library, "update", real)
    nas.queue.finish(job, FRAMES, sums(files))
    folder = nas.library.folder(song)
    assert q.status(song) == "ready"
    assert {p: (folder / p).read_bytes() for p in files} == files


def test_new_pieces_after_a_failed_finish_cannot_replace_a_complete_song(nas, q, clock, monkeypatch):
    song = q.add()
    files = result()
    job = q.claim()["job"]
    q.send(job, files)
    monkeypatch.setattr(nas.queue, "_put_in_place", lambda _song: (_ for _ in ()).throw(OSError()))
    with pytest.raises(OSError):
        nas.queue.finish(job, FRAMES, sums(files))
    q.send(job, {"beats.json": files["beats.json"]})
    Queue(nas.database, nas.library, clock)
    assert q.status(song) == "splitting"


def test_little_space_left_refuses_pieces(nas, q, monkeypatch):
    import errno
    from types import SimpleNamespace

    q.add()
    job = q.claim()["job"]
    monkeypatch.setattr("stemapp.nas.library.shutil.disk_usage", lambda _: SimpleNamespace(free=1_900_000_000))
    with pytest.raises(OSError) as error:
        q.send(job, {"beats.json": b"[]"})
    assert error.value.errno == errno.ENOSPC


def test_a_claim_whose_answer_was_lost_is_not_a_crash(nas, q):
    song = q.add()
    for _ in range(5):
        assert nas.queue.claim(PROTOCOL, None)["song"] == song
    assert q.status(song) == "splitting"


def test_a_video_is_downloaded_then_split_and_needs_its_picture(nas, q):
    song = nas.library.add_video("dQw4w9WgXcQ", "First name", "")["id"]
    now = lambda: (nas.library.get(song)["status"], nas.library.get(song)["progress"])  # noqa: E731
    claim = q.claim()
    job = claim["job"]
    assert claim["video"] is True
    nas.queue.progress(job, 45, "downloading")
    assert now() == ("downloading", 45)
    nas.queue.progress(job, 60, "splitting")  # before the NAS heard that the download is done
    assert now() == ("downloading", 45)
    nas.queue.downloaded(job, {"title": "Band - Tune", "channel": "", "track": "", "artist": ""})
    assert now() == ("splitting", 0)
    nas.queue.progress(job, 98, "downloading")  # a late report
    assert now() == ("splitting", 0)
    nas.queue.progress(job, 30, "splitting")
    assert now() == ("splitting", 30)

    without = result()
    q.send(job, without)
    with pytest.raises(BadFile):
        nas.queue.finish(job, FRAMES, sums(without))
    files = result(has_video=True)
    q.send(job, {"video.mp4": files["video.mp4"]})
    nas.queue.finish(job, FRAMES, sums(files))
    assert q.status(song) == "ready"
    assert (nas.library.folder(song) / "video.mp4").read_bytes() == files["video.mp4"]


def test_an_uploaded_video_is_only_split(nas, q):
    song = q.add("clip.mp4")
    claim = q.claim()
    assert (claim["video"], claim["source"], q.status(song)) == (True, "source.mp4", "splitting")


def test_a_download_without_a_job_waits_again_after_a_restart(nas, q, clock):
    song = nas.library.add_video("dQw4w9WgXcQ", "Tune", "")["id"]
    nas.library.update(song, status="downloading", progress=40)
    Queue(nas.database, nas.library, clock)
    assert (q.status(song), nas.library.get(song)["progress"]) == ("waiting", 0)


def test_an_unfinished_song_from_before_there_were_pictures_gets_one(nas, q):
    song = nas.library.add_video("dQw4w9WgXcQ", "Tune", "")["id"]
    path = nas.library.folder(song) / "song.json"
    old = json.loads(path.read_text(encoding="utf-8"))
    del old["sourceUrl"], old["hasVideo"]
    path.write_text(json.dumps(old | {"youtube": "dQw4w9WgXcQ", "step": None}), encoding="utf-8")
    claim = q.claim()
    assert (claim["youtube"], claim["video"], nas.library.get(song)["hasVideo"]) == ("dQw4w9WgXcQ", True, True)


def saves(nas, do):
    """How often the database is written while `do` runs. On the NAS each time takes about a second."""
    seen = []
    nas.database._connection.set_trace_callback(seen.append)
    try:
        do()
    finally:
        nas.database._connection.set_trace_callback(None)
    return sum(line.startswith(("INSERT", "UPDATE", "DELETE")) for line in seen)


def test_sending_a_song_hardly_touches_the_database(nas, clock):
    nas.song()
    job = nas.queue.claim(PROTOCOL, None)["job"]
    data, sha = b"piece", hashlib.sha256(b"piece").hexdigest()

    def send(numbers):
        for number in numbers:
            nas.queue.put(job, f"parts/drums/{number:04}.flac", data, sha)

    send([0])
    assert saves(nas, lambda: send(range(1, 100))) == 0
    clock.wait(10)
    assert saves(nas, lambda: send(range(100, 200))) == 1
    assert len(nas.queue.received(job)) == 200


def test_a_worker_that_only_sends_is_not_given_up(nas, clock):
    song = nas.song()
    job = nas.queue.claim(PROTOCOL, None)["job"]
    for number in range(20):
        clock.wait(200)
        nas.queue.put(job, f"parts/drums/{number:04}.flac", b"x", hashlib.sha256(b"x").hexdigest())
        nas.queue.check_silence()
    assert nas.library.get(song["id"])["status"] == "splitting"
    clock.wait(301)
    nas.queue.check_silence()
    assert nas.library.get(song["id"])["status"] == "waiting"


def test_only_what_is_really_there_counts_as_received(nas):
    song = nas.song()
    job = nas.queue.claim(PROTOCOL, None)["job"]
    for name in ("0000", "0001", "0002"):
        nas.queue.put(job, f"parts/drums/{name}.flac", b"whole", hashlib.sha256(b"whole").hexdigest())
    folder = nas.library.folder(song["id"]) / ".incoming" / "parts/drums"
    (folder / "0001.flac").write_bytes(b"")  # a power cut can leave a file without its content
    (folder / "0002.flac").unlink()
    (folder / "tmpabc").write_bytes(b"half")
    received = nas.queue.received(job)
    assert received["parts/drums/0000.flac"] == hashlib.sha256(b"whole").hexdigest()
    assert received.get("parts/drums/0001.flac") != hashlib.sha256(b"whole").hexdigest()
    assert set(received) <= {"parts/drums/0000.flac", "parts/drums/0001.flac"}
