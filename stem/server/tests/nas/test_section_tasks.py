import hashlib
import io
import json
import sqlite3
from contextlib import closing
from datetime import datetime, timedelta, timezone
from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from conftest import ADDRESS, KEY, PASSWORD, PROXY
from stemapp.nas.app import build, create_app
from stemapp.nas.config import Config
from stemapp.nas.db import NEWEST_SCHEMA, SCHEMA, Database
from stemapp.nas.deployment import migrate
from stemapp.nas.guard import WORKER_KEY, Busy
from stemapp.nas.library import Library
from stemapp.nas.people import fingerprint
from stemapp.nas.sections import Sections
from stemapp.shared import PARTS, PROTOCOL, SAMPLE_RATE, SECTIONS_PROTOCOL, expected_files, piece_count

WORKER = {"Authorization": f"Bearer {KEY}"}
MODELS = {"drums": "1", "songformer": "sf-v1", "allinone": "ai-v1"}
FRAMES = 441_000  # 10 seconds -> 2 pieces
DURATION = FRAMES / SAMPLE_RATE
BEATS = [{"t": 0.5, "down": True}, {"t": 1.0, "down": False}, {"t": 1.5, "down": False}, {"t": 2.0, "down": False}]
RAW_SEGMENTS = {"segments": [{"start": 0.0, "end": 4.0, "label": "intro"}, {"start": 4.0, "end": 10.0, "label": "verse"}]}
RAW_DRUMS = {"changes": [2.0, 6.0], "fills": [[3.5, 4.0], [7.5, 8.0]]}
FIXTURES = Path(__file__).resolve().parents[3] / "deploy" / "tests" / "fixtures"


def raw_for(model: str) -> dict:
    return RAW_DRUMS if model == "drums" else RAW_SEGMENTS


def write_ready_song(
    library: Library,
    *,
    title: str = "Track",
    artist: str = "Band",
    video: str | None = None,
    added_at: datetime,
    frames: int = FRAMES,
    beats: list[dict] = BEATS,
) -> dict:
    if video is not None:
        song = library.add_video(video, title, artist)
    else:
        song = library.add(io.BytesIO(b"audio"), f"{artist} - {title}.mp3")
    folder = library.folder(song["id"])
    (folder / "beats.json").write_text(json.dumps(beats), encoding="utf-8")
    (folder / "peaks.json").write_text(json.dumps({part: [1] for part in PARTS}), encoding="utf-8")
    for part in PARTS:
        part_dir = folder / "parts" / part
        part_dir.mkdir(parents=True, exist_ok=True)
        for index in range(piece_count(frames)):
            (part_dir / f"{index:04d}.flac").write_bytes(f"flac:{song['id']}:{part}:{index}".encode())
    return library.update(
        song["id"],
        status="ready",
        progress=100,
        error=None,
        frames=frames,
        duration=frames / SAMPLE_RATE,
        addedAt=added_at.isoformat(),
    )


@pytest.fixture
def sec(nas, clock):
    sections = Sections(nas.database, nas.library, nas.queue, clock)
    app = create_app(
        nas.config, nas.database, nas.library, nas.people, nas.settings, nas.queue, nas.passes, nas.entries, Busy(), sections
    )
    base_time = datetime(2026, 12, 28, 12, 0, tzinfo=timezone.utc)
    counter = 0

    def browser(caller="203.0.113.9", peer=PROXY):
        headers = {"X-Real-IP": caller, "Origin": ADDRESS}
        return TestClient(app, base_url=ADDRESS, headers=headers, client=(peer, 5000), raise_server_exceptions=False)

    def worker():
        client = browser()
        client.headers.update(WORKER)
        return client

    def owner():
        client = browser()
        body = {"code": nas.people.setup_code(), "name": "Olive", "password": PASSWORD}
        assert client.post("/api/setup", json=body).status_code == 200
        return client

    def ready_song(title="Track", artist="Band", video=None, frames=FRAMES, beats=BEATS):
        nonlocal counter
        counter += 1
        return write_ready_song(
            nas.library,
            title=title,
            artist=artist,
            video=video,
            added_at=base_time + timedelta(minutes=counter),
            frames=frames,
            beats=beats,
        )

    return SimpleNamespace(
        nas=nas,
        clock=clock,
        sections=sections,
        app=app,
        browser=browser,
        worker=worker,
        owner=owner,
        ready_song=ready_song,
    )


def test_order_and_newest_first(sec):
    first = sec.ready_song("First")["id"]
    second = sec.ready_song("Second")["id"]
    client = sec.worker()

    seen = []
    while True:
        answer = client.post("/worker/sections/claim", json={"protocol": SECTIONS_PROTOCOL, "models": MODELS})
        if answer.status_code == 204:
            break
        assert answer.status_code == 200
        task = answer.json()
        assert set(task) == {"task", "song", "model", "version", "pieces", "frames", "beats"}
        assert "device" not in task
        assert (task["pieces"], task["frames"], task["beats"]) == (piece_count(FRAMES), FRAMES, BEATS)
        seen.append((task["song"], task["model"], task["version"]))
        done = client.post(
            f"/worker/sections/{task['task']}/done",
            json={
                "raw": raw_for(task["model"]),
                "seconds": 1.5,
                "device": "cpu" if task["model"] == "drums" else "cuda",
                "peakMiB": 0 if task["model"] == "drums" else 2048,
            },
        )
        assert done.status_code == 204

    assert seen == [
        (second, "drums", "1"),
        (second, "songformer", "sf-v1"),
        (first, "drums", "1"),
        (first, "songformer", "sf-v1"),
        (second, "allinone", "ai-v1"),
        (first, "allinone", "ai-v1"),
    ]


def test_partial_models_and_empty_offer(sec):
    song = sec.ready_song()["id"]
    client = sec.worker()

    assert client.post("/worker/sections/claim", json={"protocol": SECTIONS_PROTOCOL, "models": {}}).status_code == 204
    only_drums = client.post("/worker/sections/claim", json={"protocol": SECTIONS_PROTOCOL, "models": {"drums": "1"}})
    assert only_drums.status_code == 200
    task = only_drums.json()
    assert (task["song"], task["model"], task["version"]) == (song, "drums", "1")
    assert client.post(
        f"/worker/sections/{task['task']}/done",
        json={"raw": RAW_DRUMS, "seconds": 0.4, "device": "cpu", "peakMiB": 0},
    ).status_code == 204
    assert client.post("/worker/sections/claim", json={"protocol": SECTIONS_PROTOCOL, "models": {"drums": "1"}}).status_code == 204


def test_song_arriving_meanwhile_blocks_claim_and_signals_stop(sec):
    ready = sec.ready_song()["id"]
    client = sec.worker()

    for busy_status in ("waiting", "downloading", "splitting"):
        other = sec.nas.song(status=busy_status)["id"]
        assert client.post("/worker/sections/claim", json={"protocol": SECTIONS_PROTOCOL, "models": MODELS}).status_code == 204
        sec.nas.library.update(other, status="failed", error="boom")

    # Failed songs neither block claiming nor get claimed themselves.
    claim = client.post("/worker/sections/claim", json={"protocol": SECTIONS_PROTOCOL, "models": MODELS})
    assert claim.status_code == 200
    task = claim.json()
    assert (task["song"], task["model"]) == (ready, "drums")
    assert client.post(f"/worker/sections/{task['task']}/alive").json() == {"stop": False}

    # A new song arrives while the section task is running.
    arrived = sec.nas.song(status="waiting")["id"]
    assert client.post(f"/worker/sections/{task['task']}/alive").json() == {"stop": True}

    # Stopping does not count as a try and ends the task.
    assert client.post(f"/worker/sections/{task['task']}/stopped").status_code == 204
    assert client.post(f"/worker/sections/{task['task']}/alive").status_code == 410

    # Still blocked while the song waits.
    assert client.post("/worker/sections/claim", json={"protocol": SECTIONS_PROTOCOL, "models": MODELS}).status_code == 204

    # Once the song fails (no longer waiting), the stopped task is immediately eligible with 0 tries used.
    sec.nas.library.update(arrived, status="failed", error="nope")
    again = client.post("/worker/sections/claim", json={"protocol": SECTIONS_PROTOCOL, "models": MODELS})
    assert again.status_code == 200
    assert (again.json()["song"], again.json()["model"]) == (ready, "drums")
    with sec.nas.database.read() as db:
        tries = db.execute(
            "SELECT tries FROM section_tries WHERE song_id = ? AND model = 'drums'", (ready,)
        ).fetchone()["tries"]
    assert tries == 0


def test_versions_and_protocol_mismatch(sec):
    song = sec.ready_song()["id"]
    client = sec.worker()

    # Wrong sections protocol returns 409 without marking the splitting worker outdated.
    bad = client.post("/worker/sections/claim", json={"protocol": SECTIONS_PROTOCOL + 1, "models": MODELS})
    assert bad.status_code == 409
    assert sec.nas.queue.worker_state() == "ok"

    # Finish drums v1 and songformer v1.
    for model, version in (("drums", "1"), ("songformer", "sf-v1")):
        task = client.post(
            "/worker/sections/claim",
            json={"protocol": SECTIONS_PROTOCOL, "models": {"drums": "1", "songformer": "sf-v1"}},
        ).json()
        assert (task["model"], task["version"]) == (model, version)
        assert client.post(
            f"/worker/sections/{task['task']}/done",
            json={"raw": raw_for(model), "seconds": 1.0, "device": "cuda", "peakMiB": 1000},
        ).status_code == 204

    # Same versions have nothing left.
    assert client.post(
        "/worker/sections/claim",
        json={"protocol": SECTIONS_PROTOCOL, "models": {"drums": "1", "songformer": "sf-v1"}},
    ).status_code == 204

    # A new songformer version is claimed without re-running drums v1.
    upgraded = client.post(
        "/worker/sections/claim",
        json={"protocol": SECTIONS_PROTOCOL, "models": {"drums": "1", "songformer": "sf-v2"}},
    )
    assert upgraded.status_code == 200
    assert (upgraded.json()["song"], upgraded.json()["model"], upgraded.json()["version"]) == (song, "songformer", "sf-v2")


@pytest.mark.parametrize(("reason", "wait_seconds"), [("memory", 3600), ("slow", 3600), ("broken", 600)])
def test_failure_cooldowns_and_three_strikes_final(sec, reason, wait_seconds):
    song = sec.ready_song()["id"]
    client = sec.worker()
    offer = {"protocol": SECTIONS_PROTOCOL, "models": {"songformer": "sf-v1"}}

    for attempt in range(3):
        claim = client.post("/worker/sections/claim", json=offer)
        assert claim.status_code == 200
        body = claim.json()
        assert "device" not in body
        assert (body["song"], body["model"]) == (song, "songformer")
        assert client.post(f"/worker/sections/{body['task']}/failed", json={"reason": reason}).status_code == 204
        assert client.post(f"/worker/sections/{body['task']}/failed", json={"reason": reason}).status_code == 410
        if attempt < 2:
            sec.clock.wait(wait_seconds - 1)
            assert client.post("/worker/sections/claim", json=offer).status_code == 204
            sec.clock.wait(1)

    # Third failure is final for that version, even after a full day.
    sec.clock.wait(86_400)
    assert client.post("/worker/sections/claim", json=offer).status_code == 204

    # A newer version of the model starts fresh.
    fresh = client.post("/worker/sections/claim", json={"protocol": SECTIONS_PROTOCOL, "models": {"songformer": "sf-v2"}})
    assert fresh.status_code == 200
    assert fresh.json()["version"] == "sf-v2"


def test_mixed_failures_count_together_and_stopped_preserves_count(sec):
    sec.ready_song()
    client = sec.worker()
    offer = {"protocol": SECTIONS_PROTOCOL, "models": {"songformer": "sf-v1"}}

    t1 = client.post("/worker/sections/claim", json=offer).json()["task"]
    assert client.post(f"/worker/sections/{t1}/failed", json={"reason": "broken"}).status_code == 204
    sec.clock.wait(600)

    # Stopped mid-way on try 2 does not increment tries.
    t2 = client.post("/worker/sections/claim", json=offer).json()["task"]
    assert client.post(f"/worker/sections/{t2}/stopped").status_code == 204

    t3 = client.post("/worker/sections/claim", json=offer).json()["task"]
    assert client.post(f"/worker/sections/{t3}/failed", json={"reason": "memory"}).status_code == 204
    sec.clock.wait(3600)

    t4 = client.post("/worker/sections/claim", json=offer).json()["task"]
    assert client.post(f"/worker/sections/{t4}/failed", json={"reason": "slow"}).status_code == 204
    sec.clock.wait(86_400)

    assert client.post("/worker/sections/claim", json=offer).status_code == 204
    assert client.post(f"/worker/sections/{t4}/failed", json={"reason": "weird"}).status_code == 422


def test_lost_task_by_silence_and_by_new_claim(sec):
    sec.ready_song()
    client = sec.worker()
    offer = {"protocol": SECTIONS_PROTOCOL, "models": {"songformer": "sf-v1"}}

    # 299 s is still alive; alive resets the 300 s timer.
    t1 = client.post("/worker/sections/claim", json=offer).json()["task"]
    sec.clock.wait(299)
    assert client.post(f"/worker/sections/{t1}/alive").status_code == 200
    sec.clock.wait(299)
    assert client.get(f"/worker/sections/{t1}/parts/drums/0").status_code == 200

    # 300 s of silence ends the task and counts as try 1.
    sec.clock.wait(300)
    assert client.post(f"/worker/sections/{t1}/alive").status_code == 410
    assert client.get(f"/worker/sections/{t1}/parts/drums/0").status_code == 410
    assert client.post(f"/worker/sections/{t1}/stopped").status_code == 410
    assert client.post(f"/worker/sections/{t1}/failed", json={"reason": "broken"}).status_code == 410
    assert client.post(
        f"/worker/sections/{t1}/done",
        json={"raw": RAW_SEGMENTS, "seconds": 1.0, "device": "cuda", "peakMiB": 100},
    ).status_code == 410

    # Claiming again gets try 2; a subsequent claim abandons try 2 (counts as try 2) and hands out try 3.
    t2 = client.post("/worker/sections/claim", json=offer).json()["task"]
    t3 = client.post("/worker/sections/claim", json=offer).json()["task"]
    assert t3 != t2
    assert client.post(f"/worker/sections/{t2}/alive").status_code == 410

    # Abandoning try 3 reaches 3 tries, so nothing is handed out next.
    assert client.post("/worker/sections/claim", json=offer).status_code == 204
    assert client.post(f"/worker/sections/{t3}/alive").status_code == 410


def test_deleting_a_song_ends_its_task_and_keeps_runs_lists_and_changes(sec):
    owner = sec.owner()
    person_id, _ = sec.nas.person(owner, "Max")
    song = sec.ready_song("Song A", "Artist A", video="dQw4w9WgXcQ")["id"]
    client = sec.worker()

    # Complete drums so section_songs and section_runs are populated.
    drums_task = client.post("/worker/sections/claim", json={"protocol": SECTIONS_PROTOCOL, "models": MODELS}).json()
    assert drums_task["model"] == "drums"
    assert client.post(
        f"/worker/sections/{drums_task['task']}/done",
        json={"raw": RAW_DRUMS, "seconds": 0.5, "device": "cpu", "peakMiB": 0},
    ).status_code == 204

    # Seed section_lists and section_changes rows to verify they survive song deletion.
    with sec.nas.database.use() as db:
        run_id = db.execute("SELECT id FROM section_runs WHERE song_id = ?", (song,)).fetchone()["id"]
        db.execute(
            "INSERT INTO section_lists VALUES (?, ?, ?, '[]', NULL, 1000, 1000)",
            (person_id, song, run_id),
        )
        db.execute(
            "INSERT INTO section_changes VALUES ('chg1', ?, ?, ?, 'rename', '[]', '[]', 1000, 1000)",
            (person_id, song, run_id),
        )

    # Start songformer task so section_tries has an active row.
    sf_task = client.post("/worker/sections/claim", json={"protocol": SECTIONS_PROTOCOL, "models": MODELS}).json()
    assert sf_task["model"] == "songformer"

    # Delete the song as the owner.
    assert owner.delete(f"/api/songs/{song}").status_code == 204

    # Active task is gone (410), section_tries is cleared, all other section tables stay intact.
    assert client.post(f"/worker/sections/{sf_task['task']}/alive").status_code == 410
    assert client.post(
        f"/worker/sections/{sf_task['task']}/done",
        json={"raw": RAW_SEGMENTS, "seconds": 1.0, "device": "cuda", "peakMiB": 500},
    ).status_code == 410

    with sec.nas.database.read() as db:
        assert db.execute("SELECT count(*) FROM section_tries WHERE song_id = ?", (song,)).fetchone()[0] == 0
        song_row = db.execute("SELECT * FROM section_songs WHERE song_id = ?", (song,)).fetchone()
        assert (song_row["video"], song_row["title"], song_row["artist"]) == ("dQw4w9WgXcQ", "Song A", "Artist A")
        assert db.execute("SELECT count(*) FROM section_runs WHERE song_id = ?", (song,)).fetchone()[0] == 1
        assert db.execute("SELECT count(*) FROM section_lists WHERE song_id = ?", (song,)).fetchone()[0] == 1
        assert db.execute("SELECT count(*) FROM section_changes WHERE song_id = ?", (song,)).fetchone()[0] == 1


def test_old_worker_that_never_asks_for_sections_still_splits_normally(sec):
    client = sec.worker()
    song = sec.nas.song()["id"]
    job = client.post("/worker/claim", json={"protocol": PROTOCOL, "have": None}).json()["job"]
    files = {path: b"data" for path in expected_files(1000)}
    files["beats.json"] = json.dumps(BEATS).encode()
    files["peaks.json"] = json.dumps({part: [1] for part in PARTS}).encode()
    hashes = {path: hashlib.sha256(content).hexdigest() for path, content in files.items()}
    for path, content in files.items():
        assert client.put(
            f"/worker/jobs/{job}/files/{path}", content=content, headers={"X-Sha256": hashes[path]}
        ).status_code == 204
    assert client.post(f"/worker/jobs/{job}/finish", json={"frames": 1000, "files": hashes}).status_code == 204
    assert sec.nas.library.get(song)["status"] == "ready"
    assert sec.nas.queue.worker_state() == "ok"
    with sec.nas.database.read() as db:
        assert db.execute("SELECT count(*) FROM section_runs").fetchone()[0] == 0
        assert db.execute("SELECT count(*) FROM section_tries").fetchone()[0] == 0


def test_sections_never_modify_song_json(sec):
    song = sec.ready_song("Untouched", "Artist")["id"]
    song_json = sec.nas.library.folder(song) / "song.json"
    before = song_json.read_bytes()
    client = sec.worker()

    # Claim, download part, heartbeat, stop, claim, fail, wait, claim, finish.
    t1 = client.post("/worker/sections/claim", json={"protocol": SECTIONS_PROTOCOL, "models": MODELS}).json()["task"]
    assert client.get(f"/worker/sections/{t1}/parts/vocals/0").status_code == 200
    assert client.post(f"/worker/sections/{t1}/alive").status_code == 200
    assert client.post(f"/worker/sections/{t1}/stopped").status_code == 204
    t2 = client.post("/worker/sections/claim", json={"protocol": SECTIONS_PROTOCOL, "models": MODELS}).json()["task"]
    assert client.post(f"/worker/sections/{t2}/failed", json={"reason": "broken"}).status_code == 204
    sec.clock.wait(600)
    t3 = client.post("/worker/sections/claim", json={"protocol": SECTIONS_PROTOCOL, "models": MODELS}).json()["task"]
    assert client.post(
        f"/worker/sections/{t3}/done",
        json={"raw": RAW_DRUMS, "seconds": 0.3, "device": "cpu", "peakMiB": 0},
    ).status_code == 204

    assert song_json.read_bytes() == before


def test_worker_state_stays_ok_during_long_section_task(sec):
    sec.ready_song()
    client = sec.worker()

    assert sec.nas.queue.worker_state() == "away"
    task = client.post("/worker/sections/claim", json={"protocol": SECTIONS_PROTOCOL, "models": MODELS}).json()["task"]
    assert sec.nas.queue.worker_state() == "ok"

    for _ in range(10):
        sec.clock.wait(30)
        assert client.post(f"/worker/sections/{task}/alive").json() == {"stop": False}
        assert sec.nas.queue.worker_state() == "ok"

    sec.clock.wait(61)
    assert sec.nas.queue.worker_state() == "away"


def test_parts_download_done_storage_and_raw_validation(sec):
    song = sec.ready_song("My Song", "My Band", video="abc123XYZ00")["id"]
    client = sec.worker()

    # Unauthorized requests are refused.
    assert sec.browser().post("/worker/sections/claim", json={"protocol": SECTIONS_PROTOCOL, "models": MODELS}).status_code == 401

    # Claim drums and verify part downloads.
    drums = client.post("/worker/sections/claim", json={"protocol": SECTIONS_PROTOCOL, "models": MODELS}).json()
    for index in ("0", "0000", "1", "0001"):
        res = client.get(f"/worker/sections/{drums['task']}/parts/drums/{index}")
        assert res.status_code == 200
        assert res.headers["content-type"] == "audio/flac"
        assert res.content == f"flac:{song}:drums:{int(index)}".encode()
    for bad in ("kazoo/0", "drums/2", "drums/-1", "drums/99999", "drums/abc"):
        assert client.get(f"/worker/sections/{drums['task']}/parts/{bad}").status_code == 404

    # Invalid drums raw payloads are rejected with 422 and leave the task active.
    for bad_raw in (
        {"segments": []},
        {"changes": [-0.1], "fills": []},
        {"changes": [DURATION + 10], "fills": []},
        {"changes": [3.0, 3.0], "fills": []},
        {"changes": [5.0, 2.0], "fills": []},
        {"changes": [True], "fills": []},
        {"changes": [], "fills": [[3.0, 2.0]]},
        {"changes": [], "fills": [[2.0, 4.0], [3.5, 5.0]]},
        {"changes": [], "fills": [[1.0]]},
        {"changes": [], "fills": [[0.0, DURATION + 10]]},
    ):
        res = client.post(
            f"/worker/sections/{drums['task']}/done",
            json={"raw": bad_raw, "seconds": 0.5, "device": "cpu", "peakMiB": 0},
        )
        assert res.status_code == 422, bad_raw

    # Valid drums done writes section_songs and section_runs (without shown, which only the models have).
    assert client.post(
        f"/worker/sections/{drums['task']}/done",
        json={"raw": RAW_DRUMS, "seconds": 0.7, "device": "cpu", "peakMiB": 12},
    ).status_code == 204
    assert client.post(
        f"/worker/sections/{drums['task']}/done",
        json={"raw": RAW_DRUMS, "seconds": 0.7, "device": "cpu", "peakMiB": 12},
    ).status_code == 410

    # Claim songformer and check segment raw validation.
    sf = client.post("/worker/sections/claim", json={"protocol": SECTIONS_PROTOCOL, "models": MODELS}).json()
    assert sf["model"] == "songformer"
    for bad_raw in (
        {"changes": [], "fills": []},
        {"segments": [{"start": -1.0, "end": 2.0, "label": "intro"}]},
        {"segments": [{"start": 0.0, "end": DURATION + 10, "label": "intro"}]},
        {"segments": [{"start": 4.0, "end": 4.0, "label": "intro"}]},
        {"segments": [{"start": 5.0, "end": 3.0, "label": "intro"}]},
        {"segments": [{"start": 0.0, "end": 5.0, "label": "intro"}, {"start": 4.0, "end": 8.0, "label": "verse"}]},
        {"segments": [{"start": 0.0, "end": 5.0, "label": ""}]},
        {"segments": [{"start": 0.0, "end": 5.0, "label": "x" * 41}]},
        {"segments": [{"start": 0.0, "end": 5.0}]},
    ):
        res = client.post(
            f"/worker/sections/{sf['task']}/done",
            json={"raw": bad_raw, "seconds": 2.0, "device": "cuda", "peakMiB": 3000},
        )
        assert res.status_code == 422, bad_raw

    # Over 1 MB raw payload is rejected with 422.
    huge = {"segments": [{"start": i * 0.0001, "end": (i + 1) * 0.0001, "label": "a" * 35} for i in range(15_000)]}
    assert len(json.dumps(huge).encode()) > 1_000_000
    assert client.post(
        f"/worker/sections/{sf['task']}/done",
        json={"raw": huge, "seconds": 2.0, "device": "cuda", "peakMiB": 3000},
    ).status_code == 422

    # Non-finite numbers in raw are rejected with 422.
    for bad_num in ("NaN", "Infinity", "-Infinity"):
        res = client.post(
            f"/worker/sections/{sf['task']}/done",
            content=f'{{"raw":{{"segments":[{{"start":0,"end":{bad_num},"label":"intro"}}]}},"seconds":1,"device":"cuda","peakMiB":1}}',
            headers={"Content-Type": "application/json"},
        )
        assert res.status_code == 422

    # Valid songformer done stores a second run and leaves section_songs untouched (written once).
    sec.nas.library.update(song, title="Renamed Later")
    assert client.post(
        f"/worker/sections/{sf['task']}/done",
        json={"raw": RAW_SEGMENTS, "seconds": 12.3, "device": "cuda", "peakMiB": 4800},
    ).status_code == 204

    with sec.nas.database.read() as db:
        songs = db.execute("SELECT * FROM section_songs").fetchall()
        assert len(songs) == 1
        assert songs[0]["song_id"] == song
        assert songs[0]["video"] == "abc123XYZ00"
        assert songs[0]["title"] == "My Song"  # kept from first write
        assert songs[0]["artist"] == "My Band"
        assert songs[0]["duration"] == pytest.approx(DURATION)
        assert json.loads(songs[0]["beats"]) == BEATS

        runs = db.execute("SELECT * FROM section_runs ORDER BY model").fetchall()
        assert len(runs) == 2
        assert (runs[0]["model"], runs[0]["version"], runs[0]["shown"], runs[0]["rules"], runs[0]["device"], runs[0]["peak_mib"]) == (
            "drums", "1", None, None, "cpu", 12,
        )
        assert json.loads(runs[0]["raw"]) == RAW_DRUMS
        assert (runs[1]["model"], runs[1]["version"], runs[1]["rules"], runs[1]["device"], runs[1]["peak_mib"]) == (
            "songformer", "sf-v1", 1, "cuda", 4800,
        )
        assert json.loads(runs[1]["shown"])[0]["start"] == 0
        assert json.loads(runs[1]["raw"]) == RAW_SEGMENTS


def test_schema_2_database_with_ready_songs_migrates_and_claims_tasks(tmp_path):
    assert (SCHEMA, NEWEST_SCHEMA) == (4, 4)

    # Set up a schema-2 database with existing user data and two ready songs on disk.
    db_path = tmp_path / "app.db"
    with closing(sqlite3.connect(db_path)) as db:
        db.executescript((FIXTURES / "schema-2.sql").read_text(encoding="utf-8"))
        db.execute("INSERT INTO people (name, name_key, owner, password) VALUES ('Olive', 'olive', 1, 'hash')")
        db.execute("INSERT INTO meta VALUES (?, ?)", (WORKER_KEY, fingerprint(KEY)))
        db.commit()

    library = Library(tmp_path)
    t0 = datetime(2026, 12, 20, 10, 0, tzinfo=timezone.utc)
    older = write_ready_song(library, title="Old Song", artist="Band A", added_at=t0)["id"]
    newer = write_ready_song(library, title="New Song", artist="Band B", video="xyz98765432", added_at=t0 + timedelta(days=1))["id"]
    older_bytes = (library.folder(older) / "song.json").read_bytes()
    newer_bytes = (library.folder(newer) / "song.json").read_bytes()

    # Migrate in place from schema 2 to schema 3.
    migrate(tmp_path)
    with closing(sqlite3.connect(db_path)) as db:
        assert db.execute("PRAGMA user_version").fetchone()[0] == 4
        assert db.execute("SELECT name FROM people").fetchall() == [("Olive",)]
    with closing(sqlite3.connect(tmp_path / "backup" / "pre-migration.db")) as saved:
        assert saved.execute("PRAGMA user_version").fetchone()[0] == 2

    # Verify schema-1.sql, schema-2.sql and schema-3.sql all match a fresh Database(3) column-for-column.
    fresh = tmp_path / "fresh.db"
    Database(fresh).close()

    def columns(path: Path) -> dict:
        with closing(sqlite3.connect(path)) as db:
            names = [row[0] for row in db.execute("SELECT name FROM sqlite_master WHERE type='table'")]
            return {
                name: [row[1:] for row in db.execute(f"PRAGMA table_info({name})")]
                for name in names
                if not name.startswith("sqlite_")
            }

    assert columns(db_path) == columns(fresh)
    for version in range(1, SCHEMA + 1):
        copy = tmp_path / f"v{version}.db"
        with closing(sqlite3.connect(copy)) as db:
            db.executescript((FIXTURES / f"schema-{version}.sql").read_text(encoding="utf-8"))
        Database(copy).close()
        assert columns(copy) == columns(fresh)

    # Boot the NAS on the migrated data and claim tasks for the pre-existing ready songs without re-importing.
    parts = build(Config(tmp_path, ADDRESS))
    with closing(parts.database):
        client = TestClient(parts.app, base_url=ADDRESS, headers=WORKER)
        first = client.post("/worker/sections/claim", json={"protocol": SECTIONS_PROTOCOL, "models": MODELS})
        assert first.status_code == 200
        t1 = first.json()
        assert (t1["song"], t1["model"]) == (newer, "drums")
        assert client.post(
            f"/worker/sections/{t1['task']}/done",
            json={"raw": RAW_DRUMS, "seconds": 0.4, "device": "cpu", "peakMiB": 0},
        ).status_code == 204

        second = client.post("/worker/sections/claim", json={"protocol": SECTIONS_PROTOCOL, "models": MODELS})
        assert second.status_code == 200
        t2 = second.json()
        assert (t2["song"], t2["model"]) == (newer, "songformer")
        assert client.post(
            f"/worker/sections/{t2['task']}/done",
            json={"raw": RAW_SEGMENTS, "seconds": 5.0, "device": "cuda", "peakMiB": 4000},
        ).status_code == 204

        third = client.post("/worker/sections/claim", json={"protocol": SECTIONS_PROTOCOL, "models": MODELS})
        assert third.status_code == 200
        assert (third.json()["song"], third.json()["model"]) == (older, "drums")

    assert (library.folder(older) / "song.json").read_bytes() == older_bytes
    assert (library.folder(newer) / "song.json").read_bytes() == newer_bytes
