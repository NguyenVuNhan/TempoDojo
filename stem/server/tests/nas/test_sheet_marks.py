import hashlib
import json
import sqlite3
from contextlib import closing
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock

import pytest
from fastapi.testclient import TestClient

from conftest import ADDRESS, KEY, PASSWORD, PROXY
from stemapp.nas import db as db_module
from stemapp.nas import routes_app
from stemapp.nas.app import build, create_app
from stemapp.nas.config import Config
from stemapp.nas.db import NEWEST_SCHEMA, SCHEMA, Database
from stemapp.nas.deployment import migrate
from stemapp.nas.entries import Entries
from stemapp.nas.guard import APP_KEY, WORKER_KEY, Busy
from stemapp.nas.passes import Passes
from stemapp.nas.people import fingerprint
from stemapp.nas.routes_app import create_app_api
from stemapp.nas.sections import Sections
from stemapp.nas.sheets import MAX_MARKS_BATCH, MAX_MARKS_BYTES, MAX_MARKS_PER_SONG, MAX_RIGHT_NOTES, Sheets
from stemapp.shared import PARTS, PROTOCOL, SAMPLE_RATE, SECTIONS_PROTOCOL, expected_files

SECRET = "app-secret-key"
LINK = "https://youtu.be/aqz-KE-bpKQ"
LINK_2 = "https://youtu.be/dQw4w9WgXcQ"
NOT_YOURS = {"detail": "This song isn't on your list."}
DURATION = 60.0
FRAMES = int(DURATION * SAMPLE_RATE)
BEATS = [{"t": i * 0.5, "down": i % 4 == 0} for i in range(1, 120)]
HITS = [
    [1.0, "kick", 0.82, 0.94],
    [1.0, "hihat", 0.65, 0.88],
    [1.5, "snare", 0.91, 0.97],
]
FIXTURES = Path(__file__).resolve().parents[3] / "deploy" / "tests" / "fixtures"


def make_is(mid: str, at: int | float, base: str = "run1", bar=(0.0, 2.0), t: float = 1.0, kind: str = "snare") -> dict:
    return {"id": mid, "at": at, "base": base, "bar": list(bar), "say": "is", "t": t, "kind": kind}


def make_not(mid: str, at: int | float, base: str = "run1", bar=(0.0, 2.0), t: float = 1.5, kind: str = "hihat") -> dict:
    return {"id": mid, "at": at, "base": base, "bar": list(bar), "say": "not", "t": t, "kind": kind}


def make_right(mid: str, at: int | float, base: str = "run1", bar=(2.0, 4.0), notes=None) -> dict:
    return {
        "id": mid,
        "at": at,
        "base": base,
        "bar": list(bar),
        "say": "right",
        "notes": [[2.0, "kick"], [2.5, "snare"]] if notes is None else notes,
    }


def make_draft(mid: str, at: int | float, base: str = "run1", bar=(0.0, DURATION)) -> dict:
    return {"id": mid, "at": at, "base": base, "bar": list(bar), "say": "draft"}


def make_undo(mid: str, at: int | float, of: str, base: str = "run1", bar=(0.0, 2.0)) -> dict:
    return {"id": mid, "at": at, "base": base, "bar": list(bar), "say": "undo", "of": of}


@pytest.fixture
def env(nas, clock, monkeypatch):
    monkeypatch.setattr(routes_app, "look_up", lambda video: ("Tune", "Band"))
    passes = Passes(nas.database, clock)
    entries = Entries(nas.database, nas.library, nas.queue, clock)
    sections = Sections(nas.database, nas.library, nas.queue, clock)
    sheets = Sheets(nas.database, nas.library, clock)
    nas.queue.on_same, nas.queue.on_named = entries.moved, entries.named
    nas.database.set(APP_KEY, fingerprint(SECRET))
    app = create_app(
        nas.config, nas.database, nas.library, nas.people, nas.settings, nas.queue, passes, entries, Busy(), sections
    )
    app_api = create_app_api(nas.database, nas.library, nas.queue, passes, entries, nas.busy, sections, sheets)

    def browser(caller="203.0.113.9", peer=PROXY):
        headers = {"X-Real-IP": caller, "Origin": ADDRESS}
        return TestClient(app, base_url=ADDRESS, headers=headers, client=(peer, 5000), raise_server_exceptions=False)

    def owner():
        client = browser()
        body = {"code": nas.people.setup_code(), "name": "Olive", "password": PASSWORD}
        assert client.post("/api/setup", json=body).status_code == 200
        return client

    def app_client(device_pass=None, key=SECRET, caller="203.0.113.9"):
        headers = {"X-Stem-Client": caller}
        if key is not None:
            headers["X-Stem-Key"] = key
        if device_pass is not None:
            headers["Authorization"] = f"Bearer {device_pass}"
        return TestClient(app_api, base_url="http://stem", headers=headers, raise_server_exceptions=False)

    def join(name):
        person_id = nas.people.add(name)[0].id
        code = passes.new_code(person_id)
        answer = app_client().post("/app/v1/activate", json={"code": code, "label": "Phone"}).json()
        return SimpleNamespace(id=person_id, code=code, device_pass=answer["pass"], http=app_client(answer["pass"]))

    def finish_split(beats=BEATS):
        claimed = nas.queue.claim(PROTOCOL, None)
        assert claimed is not None
        job, song_id = claimed["job"], claimed["song"]
        files = {path: path.encode() for path in expected_files(FRAMES)}
        files["beats.json"] = json.dumps(beats).encode()
        files["peaks.json"] = json.dumps(dict.fromkeys(PARTS, [])).encode()
        hashes = {path: hashlib.sha256(data).hexdigest() for path, data in files.items()}
        for path, data in files.items():
            nas.queue.put(job, path, data, hashes[path])
        nas.queue.finish(job, FRAMES, hashes)
        return song_id

    def run_hits(version="v1", hits=HITS, doubt=None):
        claimed = sections.claim(SECTIONS_PROTOCOL, {"hits.one": version})
        assert claimed is not None and claimed["model"] == "hits.one"
        sections.done(claimed["task"], {"format": 1, "hits": hits, "doubt": doubt, "heard": {"x": 1}}, 1.1, "cpu", 310)
        with nas.database.read() as db:
            row = db.execute(
                "SELECT id FROM section_runs WHERE song_id = ? AND model = 'hits.one' AND version = ?",
                (claimed["song"], version),
            ).fetchone()
        return row["id"]

    return SimpleNamespace(**locals())


def test_sending_twice_and_duplicate_ids_in_one_batch(env, monkeypatch):
    person = env.join("Max")
    entry_id = person.http.post("/app/v1/songs", json={"link": LINK}).json()["id"]
    song_id = env.finish_split()
    run_id = env.run_hits()
    song_url = f"/app/v1/songs/{entry_id}"
    sheet_url = f"{song_url}/sheet"

    # Empty marks batch before any marks exist returns marksAt 0.
    empty_res = person.http.put(sheet_url, json={"marks": []})
    assert empty_res.status_code == 200
    assert empty_res.json() == {"kept": [], "marksAt": 0}

    now_ms = int(env.clock() * 1000)
    batch = [
        make_is("m1", now_ms - 5000, run_id),
        make_not("m2", now_ms - 4000, run_id),
        make_right("m3", now_ms - 3000, run_id),
        make_draft("m4", now_ms - 2000, run_id),
        make_undo("m5", now_ms - 1000, "m1", run_id),
    ]
    first = person.http.put(sheet_url, json={"marks": batch})
    assert first.status_code == 200
    assert first.headers["cache-control"] == "no-store"
    assert first.json() == {"kept": ["m1", "m2", "m3", "m4", "m5"], "marksAt": now_ms}

    # Sending the exact same batch again later stores nothing new, keeps all IDs, and preserves marksAt.
    env.clock.wait(30)
    second = person.http.put(sheet_url, json={"marks": batch})
    assert second.status_code == 200
    assert second.json() == {"kept": ["m1", "m2", "m3", "m4", "m5"], "marksAt": now_ms}

    # Sending the same new ID twice within a single batch stores it once and lists it once in `kept`.
    env.clock.wait(10)
    dup_ms = int(env.clock() * 1000)
    dup_mark = make_is("m6", dup_ms - 500, run_id, t=3.25, kind="tom.high")
    dup_res = person.http.put(sheet_url, json={"marks": [dup_mark, dup_mark]})
    assert dup_res.status_code == 200
    assert dup_res.json() == {"kept": ["m6"], "marksAt": dup_ms}

    with env.nas.database.read() as db:
        rows = db.execute("SELECT id, taken FROM sheet_marks ORDER BY id").fetchall()
        own_count = db.execute("SELECT COUNT(*) FROM sheet_own").fetchone()[0]
        old_count = db.execute("SELECT COUNT(*) FROM sheet_own_old").fetchone()[0]
    assert [(row["id"], row["taken"]) for row in rows] == [(f"m{i}", None) for i in range(1, 7)]
    assert (own_count, old_count) == (0, 0)

    # Reading news and answer is strictly read-only.
    use_spy = Mock(wraps=env.nas.database.use)
    monkeypatch.setattr(env.nas.database, "use", use_spy)
    song = env.nas.library.get(song_id)
    assert env.sheets.news(person.id, song) == {"state": "ready", "run": run_id, "marksAt": dup_ms, "writes": 2}
    assert env.sheets.answer(person.id, song)["marks"] == [*batch, dup_mark]
    assert use_spy.call_count == 0

    assert person.http.get(song_url).json()["sheet"] == {"state": "ready", "run": run_id, "marksAt": dup_ms, "writes": 2}
    sheet_body = person.http.get(sheet_url).json()
    assert sheet_body["marksAt"] == dup_ms
    assert sheet_body["marks"] == [*batch, dup_mark]
    assert song["status"] == "ready"


@pytest.mark.parametrize("order", ["older-then-newer", "newer-then-older"])
def test_two_phones_in_both_orders(env, order):
    person = env.join("Max")
    entry_id = person.http.post("/app/v1/songs", json={"link": LINK}).json()["id"]
    env.finish_split()
    run_id = env.run_hits()
    song_url = f"/app/v1/songs/{entry_id}"
    sheet_url = f"{song_url}/sheet"

    base_ms = int(env.clock() * 1000)
    phone_a = make_is("phone-a", base_ms - 10_000, run_id, t=1.0, kind="kick")
    phone_b = make_not("phone-b", base_ms - 5_000, run_id, t=1.5, kind="snare")

    first, second = (phone_a, phone_b) if order == "older-then-newer" else (phone_b, phone_a)

    t1_ms = int(env.clock() * 1000)
    res1 = person.http.put(sheet_url, json={"marks": [first]})
    assert res1.status_code == 200
    assert res1.json() == {"kept": [first["id"]], "marksAt": t1_ms}

    # Second phone syncs 45 s later; even if its mark's `at` is older, `marksAt` advances to the NAS save time.
    env.clock.wait(45)
    t2_ms = int(env.clock() * 1000)
    res2 = person.http.put(sheet_url, json={"marks": [second]})
    assert res2.status_code == 200
    assert res2.json() == {"kept": [second["id"]], "marksAt": t2_ms}

    assert person.http.get(song_url).json()["sheet"]["marksAt"] == t2_ms
    got = person.http.get(sheet_url).json()
    assert got["marksAt"] == t2_ms
    assert got["marks"] == [phone_a, phone_b]


def test_two_people_stay_isolated_and_cannot_claim_others_ids(env):
    max_p, ana_p = env.join("Max"), env.join("Ana")
    max_entry = max_p.http.post("/app/v1/songs", json={"link": LINK}).json()["id"]
    env.finish_split()
    run_id = env.run_hits()
    ana_entry = ana_p.http.post("/app/v1/songs", json={"link": LINK}).json()["id"]

    # Another person's entry id or missing entry id gets 404 before body parsing.
    assert (ana_p.http.put(f"/app/v1/songs/{max_entry}/sheet").status_code, ana_p.http.put(f"/app/v1/songs/{max_entry}/sheet").json()) == (404, NOT_YOURS)
    missing = f"/app/v1/songs/{'f' * 16}/sheet"
    assert (max_p.http.put(missing).status_code, max_p.http.put(missing).json()) == (404, NOT_YOURS)

    now_ms = int(env.clock() * 1000)
    max_shared = make_is("shared-id", now_ms - 2000, run_id, t=1.0, kind="kick")
    max_own = make_is("max-only", now_ms - 1000, run_id, t=2.0, kind="snare")
    res_max = max_p.http.put(f"/app/v1/songs/{max_entry}/sheet", json={"marks": [max_shared, max_own]})
    assert res_max.status_code == 200
    assert res_max.json() == {"kept": ["shared-id", "max-only"], "marksAt": now_ms}

    # Ana sees no marks and marksAt 0.
    assert ana_p.http.get(f"/app/v1/songs/{ana_entry}").json()["sheet"] == {"state": "ready", "run": run_id, "marksAt": 0, "writes": 2}
    assert ana_p.http.get(f"/app/v1/songs/{ana_entry}/sheet").json()["marks"] == []

    # Ana sends a colliding mark ID alone -> not in kept, marksAt stays 0.
    env.clock.wait(10)
    ana_collision = make_is("shared-id", int(env.clock() * 1000), run_id, t=4.0, kind="cymbal.crash")
    res_collide = ana_p.http.put(f"/app/v1/songs/{ana_entry}/sheet", json={"marks": [ana_collision]})
    assert res_collide.status_code == 200
    assert res_collide.json() == {"kept": [], "marksAt": 0}

    # Ana sends the colliding ID alongside her own ID -> only hers is kept.
    env.clock.wait(5)
    ana_ms = int(env.clock() * 1000)
    ana_own = make_is("ana-1", ana_ms, run_id, t=3.0, kind="cymbal.ride")
    res_ana = ana_p.http.put(f"/app/v1/songs/{ana_entry}/sheet", json={"marks": [ana_collision, ana_own]})
    assert res_ana.status_code == 200
    assert res_ana.json() == {"kept": ["ana-1"], "marksAt": ana_ms}

    # Max's marks are untouched; each person sees only their own.
    assert max_p.http.get(f"/app/v1/songs/{max_entry}/sheet").json()["marks"] == [max_shared, max_own]
    assert ana_p.http.get(f"/app/v1/songs/{ana_entry}/sheet").json()["marks"] == [ana_own]

    # Reusing a mark ID on a second song does not overwrite it or claim it in `kept`.
    max_entry_2 = max_p.http.post("/app/v1/songs", json={"link": LINK_2}).json()["id"]
    env.finish_split()
    res_other_song = max_p.http.put(
        f"/app/v1/songs/{max_entry_2}/sheet",
        json={"marks": [make_is("max-only", ana_ms, run_id, t=5.0, kind="tom")]},
    )
    assert res_other_song.status_code == 200
    assert res_other_song.json() == {"kept": [], "marksAt": 0}


def test_order_is_by_at_then_id_across_all_mark_types(env):
    person = env.join("Max")
    entry_id = person.http.post("/app/v1/songs", json={"link": LINK}).json()["id"]
    env.finish_split()
    run_id = env.run_hits()
    sheet_url = f"/app/v1/songs/{entry_id}/sheet"

    t0 = int(env.clock() * 1000)
    m_z = make_is("m-z", t0 + 100, run_id, t=1.0, kind="kick")
    m_a = make_not("m-a", t0 + 100, run_id, t=1.5, kind="hihat.closed")
    m_m = make_right("m-m", t0 + 100, run_id, bar=(4.0, 6.0), notes=[])
    m_early = make_draft("m-9", t0 + 50, run_id, bar=(0.0, DURATION))
    m_late = make_undo("m-0", t0 + 200, "m-a", run_id, bar=(0.0, 2.0))

    assert person.http.put(sheet_url, json={"marks": [m_late, m_z, m_m]}).status_code == 200
    env.clock.wait(2)
    assert person.http.put(sheet_url, json={"marks": [m_a, m_early]}).status_code == 200

    got = person.http.get(sheet_url).json()
    assert got["marks"] == [m_early, m_a, m_m, m_z, m_late]


def test_limits_validation_and_future_time_clamping(env):
    person = env.join("Max")
    entry_id = person.http.post("/app/v1/songs", json={"link": LINK}).json()["id"]
    sheet_url = f"/app/v1/songs/{entry_id}/sheet"
    now_ms = int(env.clock() * 1000)

    # Song not ready -> 422 with plain sentence.
    not_ready = person.http.put(sheet_url, json={"marks": [make_is("m1", now_ms)]})
    assert not_ready.status_code == 422
    assert not_ready.json()["detail"].endswith(".")

    song_id = env.finish_split()
    run_id = env.run_hits()

    # Malformed JSON and non-finite numbers -> 422 with plain sentence.
    for raw in (
        b"",
        b"{bad",
        b"[]",
        b'{"marks":[{"id":"m1","at":NaN,"base":"r","bar":[0,2],"say":"draft"}]}',
        b'{"marks":[{"id":"m1","at":1,"base":"r","bar":[0,Infinity],"say":"draft"}]}',
    ):
        res = person.http.put(sheet_url, content=raw, headers={"Content-Type": "application/json"})
        assert res.status_code == 422
        assert res.json()["detail"].endswith(".")

    bad_payloads = [
        {},
        {"marks": [], "extra": 1},
        {"marks": "none"},
        {"marks": [make_draft(f"b{i}", now_ms, run_id) for i in range(MAX_MARKS_BATCH + 1)]},
        {"marks": ["not-an-object"]},
        {"marks": [{"id": "m1", "at": now_ms, "base": run_id, "bar": [0.0, 2.0]}]},
        {"marks": [{"id": "m1", "at": now_ms, "base": run_id, "bar": [0.0, 2.0], "say": "other"}]},
        {"marks": [{**make_draft("m1", now_ms, run_id), "t": 1.0}]},
        {"marks": [{**make_is("m1", now_ms, run_id), "extra": 1}]},
        {"marks": [{k: v for k, v in make_is("m1", now_ms, run_id).items() if k != "kind"}]},
        {"marks": [{k: v for k, v in make_undo("m1", now_ms, "m0", run_id).items() if k != "of"}]},
        {"marks": [{k: v for k, v in make_right("m1", now_ms, run_id).items() if k != "notes"}]},
        {"marks": [make_draft("", now_ms, run_id)]},
        {"marks": [make_draft("a" * 65, now_ms, run_id)]},
        {"marks": [make_draft("m1", now_ms, "")]},
        {"marks": [make_draft("m1", now_ms, "b" * 65)]},
        {"marks": [make_draft("m1", -1, run_id)]},
        {"marks": [make_draft("m1", True, run_id)]},
        {"marks": [make_draft("m1", "1000", run_id)]},
        {"marks": [make_draft("m1", now_ms, run_id, bar=[0.0])]},
        {"marks": [make_draft("m1", now_ms, run_id, bar=[0.0, 2.0, 4.0])]},
        {"marks": [make_draft("m1", now_ms, run_id, bar=[-0.1, 2.0])]},
        {"marks": [make_draft("m1", now_ms, run_id, bar=[0.0, DURATION + 2.01])]},
        {"marks": [make_draft("m1", now_ms, run_id, bar=[2.0, 2.0])]},
        {"marks": [make_draft("m1", now_ms, run_id, bar=[3.0, 2.0])]},
        {"marks": [make_draft("m1", now_ms, run_id, bar=[False, 2.0])]},
        {"marks": [make_is("m1", now_ms, run_id, t=-0.01)]},
        {"marks": [make_is("m1", now_ms, run_id, t=DURATION + 2.01)]},
        {"marks": [make_is("m1", now_ms, run_id, t=True)]},
        {"marks": [make_is("m1", now_ms, run_id, kind="")]},
        {"marks": [make_is("m1", now_ms, run_id, kind="Snare")]},
        {"marks": [make_is("m1", now_ms, run_id, kind="tom_high")]},
        {"marks": [make_is("m1", now_ms, run_id, kind="a.b.c")]},
        {"marks": [make_is("m1", now_ms, run_id, kind=".kick")]},
        {"marks": [make_is("m1", now_ms, run_id, kind="kick.")]},
        {"marks": [make_is("m1", now_ms, run_id, kind="a" * 41)]},
        {"marks": [make_right("m1", now_ms, run_id, notes="bad")]},
        {"marks": [make_right("m1", now_ms, run_id, notes=[[1.0, "kick"]] * (MAX_RIGHT_NOTES + 1))]},
        {"marks": [make_right("m1", now_ms, run_id, notes=[[1.0]])]},
        {"marks": [make_right("m1", now_ms, run_id, notes=[[1.0, "kick", 0.5]])]},
        {"marks": [make_right("m1", now_ms, run_id, notes=[[-1.0, "kick"]])]},
        {"marks": [make_right("m1", now_ms, run_id, notes=[[1.0, "BAD"]])]},
        {"marks": [make_undo("m1", now_ms, "", run_id)]},
        {"marks": [make_undo("m1", now_ms, "x" * 65, run_id)]},
    ]
    for payload in bad_payloads:
        res = person.http.put(sheet_url, json=payload)
        assert res.status_code == 422, payload
        detail = res.json()["detail"]
        assert isinstance(detail, str) and len(detail) > 0 and detail.endswith(".")

    # Boundary valid values: 50 marks in one batch, 200 notes in `right`, 40-char kind, max margin bar.
    ok_50 = [make_draft(f"ok-{i:02d}", now_ms + i, run_id, bar=(0.0, DURATION + 2.0)) for i in range(MAX_MARKS_BATCH)]
    res_50 = person.http.put(sheet_url, json={"marks": ok_50})
    assert res_50.status_code == 200 and len(res_50.json()["kept"]) == MAX_MARKS_BATCH

    notes_200 = [[round(2.0 + i * 0.005, 3), "a" * 20 + "." + "b" * 19] for i in range(MAX_RIGHT_NOTES)]
    res_200 = person.http.put(sheet_url, json={"marks": [make_right("r200", now_ms, run_id, notes=notes_200)]})
    assert res_200.status_code == 200 and res_200.json()["kept"] == ["r200"]

    # Future `at` clamping: > 1 day ahead becomes now; exactly 1 day ahead is kept.
    env.clock.wait(10)
    now_ms = int(env.clock() * 1000)
    far = make_draft("far", now_ms + 86_400_001, run_id)
    edge = make_draft("edge", now_ms + 86_400_000, run_id)
    assert person.http.put(sheet_url, json={"marks": [far, edge]}).status_code == 200
    with env.nas.database.read() as db:
        assert db.execute("SELECT at FROM sheet_marks WHERE id = 'far'").fetchone()["at"] == now_ms
        assert db.execute("SELECT at FROM sheet_marks WHERE id = 'edge'").fetchone()["at"] == now_ms + 86_400_000

    # Request size limit: 15,000 bytes OK, 15,001 -> 422, 16,001 -> 413.
    base_bytes = json.dumps({"marks": [make_draft("sz-ok", now_ms, run_id)]}, separators=(",", ":")).encode("utf-8")
    exact = base_bytes + b" " * (MAX_MARKS_BYTES - len(base_bytes))
    assert len(exact) == MAX_MARKS_BYTES
    assert person.http.put(sheet_url, content=exact, headers={"Content-Type": "application/json"}).status_code == 200
    over = exact + b" "
    assert len(over) == MAX_MARKS_BYTES + 1
    res_over = person.http.put(sheet_url, content=over, headers={"Content-Type": "application/json"})
    assert res_over.status_code == 422 and res_over.json()["detail"].endswith(".")
    huge = base_bytes + b" " * (16_001 - len(base_bytes))
    assert person.http.put(sheet_url, content=huge, headers={"Content-Type": "application/json"}).status_code == 413

    # 20,000 marks per person and song limit (with atomic rollback and isolation per person).
    with env.nas.database.use() as db:
        existing_n = db.execute(
            "SELECT COUNT(*) FROM sheet_marks WHERE song_id = ? AND person_id = ?", (song_id, person.id)
        ).fetchone()[0]
        to_seed = MAX_MARKS_PER_SONG - existing_n - 2
        db.executemany(
            "INSERT INTO sheet_marks (id, person_id, song_id, base, say, bar_from, bar_to, data, at, saved) "
            "VALUES (?, ?, ?, ?, 'draft', 0.0, 2.0, '{}', ?, ?)",
            [(f"seed-{i}", person.id, song_id, run_id, float(now_ms), env.clock()) for i in range(to_seed)],
        )

    # Batch of 3 when only 2 slots remain -> 422 and rolls back all 3.
    too_many = [make_draft(f"over-{i}", now_ms, run_id) for i in range(3)]
    res_full = person.http.put(sheet_url, json={"marks": too_many})
    assert res_full.status_code == 422 and res_full.json()["detail"].endswith(".")
    with env.nas.database.read() as db:
        assert db.execute(
            "SELECT COUNT(*) FROM sheet_marks WHERE song_id = ? AND person_id = ?", (song_id, person.id)
        ).fetchone()[0] == MAX_MARKS_PER_SONG - 2

    # Filling the last 2 slots succeeds (reaching exactly 20,000).
    res_exact = person.http.put(sheet_url, json={"marks": too_many[:2]})
    assert res_exact.status_code == 200 and res_exact.json()["kept"] == ["over-0", "over-1"]

    # Re-sending an existing ID at 20,000 still succeeds; adding a 20,001st fails.
    assert person.http.put(sheet_url, json={"marks": [too_many[0]]}).status_code == 200
    assert person.http.put(sheet_url, json={"marks": [too_many[2]]}).status_code == 422

    # Another person on the same song has their own 20,000 quota.
    ana = env.join("Ana")
    ana_entry = ana.http.post("/app/v1/songs", json={"link": LINK}).json()["id"]
    assert ana.http.put(f"/app/v1/songs/{ana_entry}/sheet", json={"marks": [make_draft("ana-ok", now_ms, run_id)]}).status_code == 200


def test_deleted_song_keeps_marks_and_adds_song_to_section_songs(env):
    owner_client = env.owner()
    person = env.join("Max")
    entry_id = person.http.post("/app/v1/songs", json={"link": LINK}).json()["id"]
    song_id = env.finish_split()
    song_json = env.nas.library.folder(song_id) / "song.json"
    before_song_bytes = song_json.read_bytes()

    # No section_runs have run yet, so section_songs does not have this song yet.
    with env.nas.database.read() as db:
        assert db.execute("SELECT 1 FROM section_songs WHERE song_id = ?", (song_id,)).fetchone() is None

    now_ms = int(env.clock() * 1000)
    mark = make_is("keep-after-delete", now_ms, "offline-run", t=2.0, kind="snare")
    res = person.http.put(f"/app/v1/songs/{entry_id}/sheet", json={"marks": [mark]})
    assert res.status_code == 200
    assert res.json() == {"kept": ["keep-after-delete"], "marksAt": now_ms}
    assert song_json.read_bytes() == before_song_bytes

    with env.nas.database.read() as db:
        song_row = db.execute("SELECT * FROM section_songs WHERE song_id = ?", (song_id,)).fetchone()
    assert song_row is not None
    assert (song_row["video"], song_row["title"], song_row["artist"], song_row["duration"]) == (
        "aqz-KE-bpKQ",
        "Tune",
        "Band",
        DURATION,
    )
    assert len(json.loads(song_row["beats"])) > 0

    # Owner deletes the song: both the marks and the song metadata in section_songs stay.
    assert owner_client.delete(f"/api/songs/{song_id}").status_code == 204
    with env.nas.database.read() as db:
        saved_marks = db.execute("SELECT id, song_id, person_id FROM sheet_marks WHERE song_id = ?", (song_id,)).fetchall()
        still_song = db.execute("SELECT song_id FROM section_songs WHERE song_id = ?", (song_id,)).fetchone()
    assert [(r["id"], r["song_id"], r["person_id"]) for r in saved_marks] == [("keep-after-delete", song_id, person.id)]
    assert still_song is not None


def test_removed_person_keeps_marks_without_name(env):
    max_p, ana_p = env.join("Max"), env.join("Ana")
    max_entry = max_p.http.post("/app/v1/songs", json={"link": LINK}).json()["id"]
    song_id = env.finish_split()
    run_id = env.run_hits()
    ana_entry = ana_p.http.post("/app/v1/songs", json={"link": LINK}).json()["id"]

    now_ms = int(env.clock() * 1000)
    res = max_p.http.put(
        f"/app/v1/songs/{max_entry}/sheet",
        json={"marks": [make_is("max-m1", now_ms, run_id)]},
    )
    assert res.status_code == 200

    env.nas.people.remove(max_p.id)

    assert max_p.http.get(f"/app/v1/songs/{max_entry}/sheet").status_code == 401
    with env.nas.database.read() as db:
        rows = db.execute("SELECT id, person_id, song_id FROM sheet_marks").fetchall()
    assert [(r["id"], r["person_id"], r["song_id"]) for r in rows] == [("max-m1", None, song_id)]

    # Others cannot see the anonymized marks and cannot claim their IDs.
    assert ana_p.http.get(f"/app/v1/songs/{ana_entry}").json()["sheet"]["marksAt"] == 0
    assert ana_p.http.get(f"/app/v1/songs/{ana_entry}/sheet").json()["marks"] == []
    collide = ana_p.http.put(
        f"/app/v1/songs/{ana_entry}/sheet",
        json={"marks": [make_is("max-m1", now_ms + 1000, run_id)]},
    )
    assert collide.status_code == 200
    assert collide.json() == {"kept": [], "marksAt": 0}


def test_upgrade_from_schema_3_and_older_version_running_on_schema_4(tmp_path, monkeypatch):
    assert (SCHEMA, NEWEST_SCHEMA) == (4, 4)
    db_path = tmp_path / "app.db"
    with closing(sqlite3.connect(db_path)) as db:
        db.executescript((FIXTURES / "schema-3.sql").read_text(encoding="utf-8"))
        db.execute("INSERT INTO people (name, name_key, owner, password) VALUES ('Olive', 'olive', 1, 'hash')")
        db.execute("INSERT INTO meta VALUES (?, ?)", (WORKER_KEY, fingerprint(KEY)))
        db.execute(
            "INSERT INTO section_songs (song_id, video, title, artist, duration, beats) "
            "VALUES ('s1', 'vid12345678', 'Song', 'Band', 60.0, '[]')"
        )
        db.execute(
            "INSERT INTO section_runs (id, song_id, model, version, raw, shown, rules, made, seconds, device, peak_mib) "
            "VALUES ('r1', 's1', 'hits.one', 'v1', '{\"format\":1,\"hits\":[],\"doubt\":null,\"heard\":{}}', NULL, NULL, 100.0, 1.0, 'cpu', 300)"
        )
        db.commit()

    migrate(tmp_path)

    with closing(sqlite3.connect(db_path)) as db:
        assert db.execute("PRAGMA user_version").fetchone()[0] == 4
        assert db.execute("SELECT name FROM people").fetchall() == [("Olive",)]
        assert db.execute("SELECT id, model FROM section_runs").fetchall() == [("r1", "hits.one")]
        indexes = {
            row[0] for row in db.execute("SELECT name FROM sqlite_master WHERE type='index'")
        }
        assert {"sheet_marks_by_song", "sheet_own_shown"} <= indexes
        assert db.execute("SELECT COUNT(*) FROM sheet_own").fetchone()[0] == 0
        assert db.execute("SELECT COUNT(*) FROM sheet_own_old").fetchone()[0] == 0
    with closing(sqlite3.connect(tmp_path / "backup" / "pre-migration.db")) as saved:
        assert saved.execute("PRAGMA user_version").fetchone()[0] == 3

    def columns(path: Path) -> dict:
        with closing(sqlite3.connect(path)) as db:
            names = [row[0] for row in db.execute("SELECT name FROM sqlite_master WHERE type='table'")]
            return {
                name: [row[1:] for row in db.execute(f"PRAGMA table_info({name})")]
                for name in names
                if not name.startswith("sqlite_")
            }

    fresh = tmp_path / "fresh.db"
    Database(fresh).close()
    from_fixture = tmp_path / "fixture-4.db"
    with closing(sqlite3.connect(from_fixture)) as db:
        db.executescript((FIXTURES / "schema-4.sql").read_text(encoding="utf-8"))
    assert columns(db_path) == columns(fresh) == columns(from_fixture)

    # Store a mark on the upgraded schema-4 database.
    with closing(Database(db_path, initialize=False)) as upgraded:
        sheets = Sheets(upgraded, now=lambda: 1_800_000_000.0)
        saved_res = sheets.save(
            1,
            {"id": "s1", "status": "ready", "duration": 60.0, "title": "Song", "artist": "Band"},
            {"marks": [make_is("m1", 1_800_000_000_000, "r1")]},
        )
        assert saved_res == {"kept": ["m1"], "marksAt": 1_800_000_000_000}

    # Older release (SCHEMA=3, NEWEST_SCHEMA=4) runs on the schema-4 database without errors or downgrading.
    (tmp_path / "index.html").write_text("ok")
    (tmp_path / "assets").mkdir()
    (tmp_path / "assets" / "app.js").write_text("ok")
    monkeypatch.setattr(db_module, "SCHEMA", 3)
    monkeypatch.setattr("stemapp.nas.app.SCHEMA", 3)

    with closing(Database(db_path, initialize=True)) as old_init:
        assert old_init.get(WORKER_KEY) == fingerprint(KEY)
    parts = build(Config(tmp_path, "http://localhost", web_dir=tmp_path, slot="blue", build=1, control=tmp_path))
    with closing(parts.database):
        client = TestClient(parts.app, base_url="http://localhost", client=("127.0.0.1", 123))
        ready = client.get("/internal/ready")
        assert ready.status_code == 200
        assert ready.json()["schema"] == 3
        with parts.database.read() as db:
            assert db.execute("PRAGMA user_version").fetchone()[0] == 4
            assert db.execute("SELECT id, taken FROM sheet_marks").fetchall()[0][:] == ("m1", None)
            assert db.execute("SELECT COUNT(*) FROM sheet_own").fetchone()[0] == 0
            assert db.execute("SELECT COUNT(*) FROM sheet_own_old").fetchone()[0] == 0
