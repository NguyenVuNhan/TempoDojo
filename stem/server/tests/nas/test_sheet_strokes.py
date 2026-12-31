import hashlib
import json
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from conftest import ADDRESS, PASSWORD, PROXY
from stemapp.nas import routes_app
from stemapp.nas.app import create_app
from stemapp.nas.db import NEWEST_SCHEMA, SCHEMA
from stemapp.nas.entries import Entries
from stemapp.nas.guard import APP_KEY, Busy
from stemapp.nas.passes import Passes
from stemapp.nas.people import fingerprint
from stemapp.nas.routes_app import create_app_api
from stemapp.nas.sections import Sections
from stemapp.nas.sheets import Sheets
from stemapp.shared import PARTS, PROTOCOL, SAMPLE_RATE, SECTIONS_PROTOCOL, expected_files

SECRET = "app-secret-key"
LINK = "https://youtu.be/aqz-KE-bpKQ"
DURATION = 60.0
FRAMES = int(DURATION * SAMPLE_RATE)
BEATS = [{"t": i * 0.5, "down": i % 4 == 0} for i in range(1, 120)]
HITS = [
    [1.0, "kick", 0.82, 0.94],
    [1.0, "hihat", 0.65, 0.88],
    [1.5, "snare", 0.91, 0.97],
]


def make_is(
    mid: str,
    at: int | float,
    base: str = "run1",
    bar=(0.0, 2.0),
    t: float = 1.0,
    kind: str = "snare",
    **extra,
) -> dict:
    return {"id": mid, "at": at, "base": base, "bar": list(bar), "say": "is", "t": t, "kind": kind, **extra}


def make_not(mid: str, at: int | float, base: str = "run1", bar=(0.0, 2.0), t: float = 1.5, kind: str = "hihat", **extra) -> dict:
    return {"id": mid, "at": at, "base": base, "bar": list(bar), "say": "not", "t": t, "kind": kind, **extra}


def make_right(mid: str, at: int | float, base: str = "run1", bar=(2.0, 4.0), notes=None, **extra) -> dict:
    return {
        "id": mid,
        "at": at,
        "base": base,
        "bar": list(bar),
        "say": "right",
        "notes": [[2.0, "kick"], [2.5, "snare"]] if notes is None else notes,
        **extra,
    }


def make_draft(mid: str, at: int | float, base: str = "run1", bar=(0.0, DURATION), **extra) -> dict:
    return {"id": mid, "at": at, "base": base, "bar": list(bar), "say": "draft", **extra}


def make_undo(mid: str, at: int | float, of: str, base: str = "run1", bar=(0.0, 2.0), **extra) -> dict:
    return {"id": mid, "at": at, "base": base, "bar": list(bar), "say": "undo", "of": of, **extra}


def make_swell(
    mid: str,
    at: int | float,
    base: str = "run1",
    bar=(0.0, 2.0),
    t: float = 1.0,
    to: float = 3.0,
    way: str = "louder",
    **extra,
) -> dict:
    return {"id": mid, "at": at, "base": base, "bar": list(bar), "say": "swell", "t": t, "to": to, "way": way, **extra}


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

    def fail_hits(version="v1", times=3):
        for i in range(times):
            claimed = sections.claim(SECTIONS_PROTOCOL, {"hits.one": version})
            assert claimed is not None
            sections.failed(claimed["task"], "broken")
            if i + 1 < times:
                clock.wait(3600)

    return SimpleNamespace(**locals())


def test_schema_unchanged_and_all_branches_report_writes_and_swells(env):
    assert (SCHEMA, NEWEST_SCHEMA) == (4, 4)
    person = env.join("Max")
    entry_id = person.http.post("/app/v1/songs", json={"link": LINK}).json()["id"]
    song_url = f"/app/v1/songs/{entry_id}"
    sheet_url = f"{song_url}/sheet"

    # Song not ready -> waiting.
    assert person.http.get(song_url).json()["sheet"] == {
        "state": "waiting",
        "run": None,
        "marksAt": 0,
        "writes": 2,
    }
    assert person.http.get(sheet_url).json() == {
        "state": "waiting",
        "run": None,
        "hits": [],
        "doubt": None,
        "marks": [],
        "swells": [],
        "marksAt": 0,
        "writes": 2,
    }

    # Song ready, no hits run -> waiting (with stored swell still returned in swells).
    env.finish_split()
    now_ms = int(env.clock() * 1000)
    swell = make_swell("sw-wait", now_ms, "offline", bar=(0.0, 2.0), t=0.5, to=2.5, way="louder")
    assert person.http.put(sheet_url, json={"marks": [swell]}).status_code == 200

    assert person.http.get(song_url).json()["sheet"] == {
        "state": "waiting",
        "run": None,
        "marksAt": now_ms,
        "writes": 2,
    }
    assert person.http.get(sheet_url).json() == {
        "state": "waiting",
        "run": None,
        "hits": [],
        "doubt": None,
        "marks": [],
        "swells": [swell],
        "marksAt": now_ms,
        "writes": 2,
    }

    # Exhausted tries -> none.
    env.fail_hits("v1", 3)
    assert person.http.get(song_url).json()["sheet"] == {
        "state": "none",
        "run": None,
        "marksAt": now_ms,
        "writes": 2,
    }
    assert person.http.get(sheet_url).json() == {
        "state": "none",
        "run": None,
        "hits": [],
        "doubt": None,
        "marks": [],
        "swells": [swell],
        "marksAt": now_ms,
        "writes": 2,
    }

    # Hits run ready -> ready.
    run_id = env.run_hits("v2")
    assert person.http.get(song_url).json()["sheet"] == {
        "state": "ready",
        "run": run_id,
        "marksAt": now_ms,
        "writes": 2,
    }
    assert person.http.get(sheet_url).json() == {
        "state": "ready",
        "run": run_id,
        "hits": HITS,
        "doubt": None,
        "marks": [],
        "swells": [swell],
        "marksAt": now_ms,
        "writes": 2,
    }


def test_each_form_round_trips_and_stores_only_sent_fields(env):
    person = env.join("Max")
    entry_id = person.http.post("/app/v1/songs", json={"link": LINK}).json()["id"]
    env.finish_split()
    run_id = env.run_hits()
    sheet_url = f"/app/v1/songs/{entry_id}/sheet"
    now_ms = int(env.clock() * 1000)

    m_is_also = make_is("m01", now_ms + 1, run_id, t=1.0, kind="tom.mid", also=["tom.low"])
    m_is_also_3 = make_is(
        "m02",
        now_ms + 2,
        run_id,
        t=1.25,
        kind="cymbal.crash",
        also=["cymbal.crashtwo", "cymbal.ride", "cymbal.bell"],
    )
    m_is_signs_empty = make_is("m03", now_ms + 3, run_id, t=1.5, kind="snare.normal", signs=[])
    m_is_signs_4 = make_is(
        "m04",
        now_ms + 4,
        run_id,
        t=1.75,
        kind="snare.rim",
        signs=["accent", "flam", "buzz", "ghost"],
    )
    m_is_both = make_is(
        "m05",
        now_ms + 5,
        run_id,
        t=2.0,
        kind="tom.high",
        also=["tom.low"],
        signs=["drag", "accent"],
    )
    m_is_plain_family = make_is("m06", now_ms + 6, run_id, t=2.25, kind="tom", also=["tom.high"])
    m_right_signs = make_right(
        "m07",
        now_ms + 7,
        run_id,
        bar=(2.0, 4.0),
        notes=[[2.0, "snare.rim"], [2.25, "tom.mid"], [2.5, "cymbal.bell"]],
        signs=[[0, ["accent"]], [2, []]],
    )
    m_right_empty_signs = make_right("m08", now_ms + 8, run_id, bar=(4.0, 6.0), notes=[], signs=[])
    m_sw_louder = make_swell("m09", now_ms + 9, run_id, bar=(0.0, 2.0), t=0.0, to=4.0, way="louder")
    m_sw_softer = make_swell("m10", now_ms + 10, run_id, bar=(4.0, 6.0), t=4.0, to=DURATION + 2.0, way="softer")
    m_sw_none = make_swell("m11", now_ms + 11, run_id, bar=(0.0, 2.0), t=0.0, to=4.0, way="none")
    m_undo_swell = make_undo("m12", now_ms + 12, "m09", run_id, bar=(0.0, 2.0))

    batch = [
        m_is_also,
        m_is_also_3,
        m_is_signs_empty,
        m_is_signs_4,
        m_is_both,
        m_is_plain_family,
        m_right_signs,
        m_right_empty_signs,
        m_sw_louder,
        m_sw_softer,
        m_sw_none,
        m_undo_swell,
    ]
    res = person.http.put(sheet_url, json={"marks": batch})
    assert res.status_code == 200
    assert res.json() == {"kept": [m["id"] for m in batch], "marksAt": now_ms}

    got = person.http.get(sheet_url).json()
    assert got["writes"] == 2
    assert got["marks"] == [
        m_is_also,
        m_is_also_3,
        m_is_signs_empty,
        m_is_signs_4,
        m_is_both,
        m_is_plain_family,
        m_right_signs,
        m_right_empty_signs,
        m_undo_swell,
    ]
    assert got["swells"] == [m_sw_louder, m_sw_softer, m_sw_none]
    assert all(m["say"] != "swell" for m in got["marks"])
    assert all(s["say"] == "swell" for s in got["swells"])

    with env.nas.database.read() as db:
        rows = {
            r["id"]: json.loads(r["data"])
            for r in db.execute("SELECT id, data FROM sheet_marks").fetchall()
        }
    assert set(rows["m01"]) == {"t", "kind", "also"}
    assert set(rows["m03"]) == {"t", "kind", "signs"}
    assert rows["m03"]["signs"] == []
    assert set(rows["m05"]) == {"t", "kind", "also", "signs"}
    assert set(rows["m07"]) == {"notes", "signs"}
    assert set(rows["m09"]) == {"t", "to", "way"}
    assert set(rows["m12"]) == {"of"}


def test_unknown_stroke_word_is_accepted(env):
    person = env.join("Max")
    entry_id = person.http.post("/app/v1/songs", json={"link": LINK}).json()["id"]
    env.finish_split()
    run_id = env.run_hits()
    sheet_url = f"/app/v1/songs/{entry_id}/sheet"
    now_ms = int(env.clock() * 1000)

    m_is = make_is("u1", now_ms + 1, run_id, signs=["futurestroke", "a", "z" * 20])
    m_right = make_right("u2", now_ms + 2, run_id, notes=[[2.0, "snare"]], signs=[[0, ["choke", "rimshot"]]])
    res = person.http.put(sheet_url, json={"marks": [m_is, m_right]})
    assert res.status_code == 200
    assert res.json()["kept"] == ["u1", "u2"]

    got = person.http.get(sheet_url).json()
    assert got["marks"] == [m_is, m_right]


def test_old_app_batch_stored_and_answered_as_before(env):
    person = env.join("Max")
    entry_id = person.http.post("/app/v1/songs", json={"link": LINK}).json()["id"]
    env.finish_split()
    run_id = env.run_hits()
    song_url = f"/app/v1/songs/{entry_id}"
    sheet_url = f"{song_url}/sheet"
    now_ms = int(env.clock() * 1000)

    batch = [
        make_is("old1", now_ms + 1, run_id, t=1.0, kind="snare"),
        make_not("old2", now_ms + 2, run_id, t=1.5, kind="hihat"),
        make_right("old3", now_ms + 3, run_id, bar=(2.0, 4.0), notes=[[2.0, "kick"], [2.5, "snare"]]),
        make_draft("old4", now_ms + 4, run_id),
        make_undo("old5", now_ms + 5, "old1", run_id),
    ]
    res = person.http.put(sheet_url, json={"marks": batch})
    assert res.status_code == 200
    assert res.json() == {"kept": ["old1", "old2", "old3", "old4", "old5"], "marksAt": now_ms}

    with env.nas.database.read() as db:
        rows = {
            r["id"]: json.loads(r["data"])
            for r in db.execute("SELECT id, data FROM sheet_marks").fetchall()
        }
    assert rows["old1"] == {"t": 1.0, "kind": "snare"}
    assert rows["old2"] == {"t": 1.5, "kind": "hihat"}
    assert rows["old3"] == {"notes": [[2.0, "kick"], [2.5, "snare"]]}
    assert rows["old4"] == {}
    assert rows["old5"] == {"of": "old1"}

    got = person.http.get(sheet_url).json()
    assert got["marks"] == batch
    assert got["swells"] == []
    assert got["writes"] == 2
    assert person.http.get(song_url).json()["sheet"] == {
        "state": "ready",
        "run": run_id,
        "marksAt": now_ms,
        "writes": 2,
    }


def test_every_broken_rule_gives_422_and_stores_nothing_of_batch(env):
    person = env.join("Max")
    entry_id = person.http.post("/app/v1/songs", json={"link": LINK}).json()["id"]
    env.finish_split()
    run_id = env.run_hits()
    sheet_url = f"/app/v1/songs/{entry_id}/sheet"
    now_ms = int(env.clock() * 1000)

    bad_marks = [
        # `is.also` rules
        make_is("b", now_ms, run_id, kind="tom.mid", also="tom.low"),
        make_is("b", now_ms, run_id, kind="tom.mid", also=[]),
        make_is("b", now_ms, run_id, kind="cymbal.crash", also=["cymbal.crashtwo", "cymbal.ride", "cymbal.bell", "cymbal.splash"]),
        make_is("b", now_ms, run_id, kind="tom.mid", also=[123]),
        make_is("b", now_ms, run_id, kind="tom.mid", also=["Tom.low"]),
        make_is("b", now_ms, run_id, kind="tom.mid", also=["a.b.c"]),
        make_is("b", now_ms, run_id, kind="tom.mid", also=[""]),
        make_is("b", now_ms, run_id, kind="tom.mid", also=["a" * 41]),
        make_is("b", now_ms, run_id, kind="tom.mid", also=["snare.rim"]),
        make_is("b", now_ms, run_id, kind="tom", also=["cymbal.ride"]),
        make_is("b", now_ms, run_id, kind="tom.mid", also=["tom.mid"]),
        make_is("b", now_ms, run_id, kind="tom.mid", also=["tom.low", "tom.low"]),
        # `is.signs` rules
        make_is("b", now_ms, run_id, signs="accent"),
        make_is("b", now_ms, run_id, signs=["a", "b", "c", "d", "e"]),
        make_is("b", now_ms, run_id, signs=[123]),
        make_is("b", now_ms, run_id, signs=[True]),
        make_is("b", now_ms, run_id, signs=[""]),
        make_is("b", now_ms, run_id, signs=["a" * 21]),
        make_is("b", now_ms, run_id, signs=["Accent"]),
        make_is("b", now_ms, run_id, signs=["s1"]),
        make_is("b", now_ms, run_id, signs=["a_b"]),
        make_is("b", now_ms, run_id, signs=["a-b"]),
        make_is("b", now_ms, run_id, signs=["a b"]),
        make_is("b", now_ms, run_id, signs=["buzz\n"]),
        make_is("b", now_ms, run_id, signs=["café"]),
        make_is("b", now_ms, run_id, signs=["buzz", "buzz"]),
        # Optional fields disallowed on other kinds
        make_not("b", now_ms, run_id, also=["hihat.open"]),
        make_not("b", now_ms, run_id, signs=["accent"]),
        make_draft("b", now_ms, run_id, also=["tom.low"]),
        make_draft("b", now_ms, run_id, signs=["accent"]),
        make_undo("b", now_ms, "x", run_id, also=["tom.low"]),
        make_undo("b", now_ms, "x", run_id, signs=["accent"]),
        make_right("b", now_ms, run_id, also=["snare.rim"]),
        # `right.signs` rules
        make_right("b", now_ms, run_id, signs="bad"),
        make_right("b", now_ms, run_id, signs=[[0]]),
        make_right("b", now_ms, run_id, signs=[[0, ["accent"], 1]]),
        make_right("b", now_ms, run_id, signs=[[True, ["accent"]]]),
        make_right("b", now_ms, run_id, signs=[[False, ["accent"]]]),
        make_right("b", now_ms, run_id, signs=[[0.0, ["accent"]]]),
        make_right("b", now_ms, run_id, signs=[["0", ["accent"]]]),
        make_right("b", now_ms, run_id, signs=[[-1, ["accent"]]]),
        make_right("b", now_ms, run_id, signs=[[2, ["accent"]]]),
        make_right("b", now_ms, run_id, notes=[], signs=[[0, []]]),
        make_right("b", now_ms, run_id, signs=[[0, ["accent"]], [0, ["ghost"]]]),
        make_right("b", now_ms, run_id, signs=[[1, ["accent"]], [0, ["ghost"]]]),
        make_right("b", now_ms, run_id, signs=[[0, "accent"]]),
        make_right("b", now_ms, run_id, signs=[[0, ["a", "b", "c", "d", "e"]]]),
        make_right("b", now_ms, run_id, signs=[[0, ["buzz", "buzz"]]]),
        make_right("b", now_ms, run_id, signs=[[0, ["BAD"]]]),
        # `swell` rules
        {k: v for k, v in make_swell("b", now_ms, run_id).items() if k != "t"},
        {k: v for k, v in make_swell("b", now_ms, run_id).items() if k != "to"},
        {k: v for k, v in make_swell("b", now_ms, run_id).items() if k != "way"},
        make_swell("b", now_ms, run_id, signs=["accent"]),
        make_swell("b", now_ms, run_id, also=["tom.low"]),
        make_swell("b", now_ms, run_id, extra=1),
        make_swell("b", now_ms, run_id, t=2.0, to=2.0),
        make_swell("b", now_ms, run_id, t=3.0, to=2.0),
        make_swell("b", now_ms, run_id, t=-0.01, to=2.0),
        make_swell("b", now_ms, run_id, t=1.0, to=DURATION + 2.01),
        make_swell("b", now_ms, run_id, t=False, to=2.0),
        make_swell("b", now_ms, run_id, t=1.0, to=True),
        make_swell("b", now_ms, run_id, t="1.0", to=2.0),
        make_swell("b", now_ms, run_id, t=1.0, to="2.0"),
        make_swell("b", now_ms, run_id, way="up"),
        make_swell("b", now_ms, run_id, way="LOUDER"),
        make_swell("b", now_ms, run_id, way=""),
        make_swell("b", now_ms, run_id, way=None),
        make_swell("b", now_ms, run_id, way=123),
        make_swell("b", now_ms, run_id, bar=[2.0, 2.0]),
        make_swell("b", now_ms, run_id, way=[["louder"]]),
        make_is("b", now_ms, run_id, also=[["tom.low"]]),
        make_is("b", now_ms, run_id, signs=["a"] * 2000),
        make_right("b", now_ms, run_id, signs=[[0, [["accent"]]]]),
        # Unknown say
        {"id": "b", "at": now_ms, "base": run_id, "bar": [0.0, 2.0], "say": "other"},
    ]

    for i, bad in enumerate(bad_marks):
        good = make_is(f"good-{i}", now_ms, run_id, signs=["accent"])
        res = person.http.put(sheet_url, json={"marks": [good, bad]})
        assert res.status_code == 422, bad
        detail = res.json()["detail"]
        assert isinstance(detail, str) and detail.endswith("."), bad

    good = make_is("valid", now_ms, run_id)
    for field, raw in [
        ("to", "NaN"),
        ("way", "[" * 5000 + "]" * 5000),
        ("to", "9" * 400),
        ("at", "9" * 400),
    ]:
        bad = make_swell("bad", now_ms, run_id)
        bad[field] = "placeholder"
        body = json.dumps({"marks": [good, bad]}).replace('"placeholder"', raw)
        assert person.http.put(sheet_url, content=body).status_code == 422, field

    with env.nas.database.read() as db:
        count = db.execute("SELECT COUNT(*) FROM sheet_marks").fetchone()[0]
    assert count == 0
    assert person.http.get(sheet_url).json()["marksAt"] == 0


def test_two_people_with_one_song_and_same_batch_twice(env):
    max_p, ana_p = env.join("Max"), env.join("Ana")
    max_entry = max_p.http.post("/app/v1/songs", json={"link": LINK}).json()["id"]
    env.finish_split()
    run_id = env.run_hits()
    ana_entry = ana_p.http.post("/app/v1/songs", json={"link": LINK}).json()["id"]

    t0 = int(env.clock() * 1000)
    max_batch = [
        make_is("mx-is", t0 + 1, run_id, kind="tom.mid", also=["tom.low"], signs=["flam"]),
        make_swell("mx-sw", t0 + 2, run_id, t=1.0, to=5.0, way="louder"),
    ]
    res1 = max_p.http.put(f"/app/v1/songs/{max_entry}/sheet", json={"marks": max_batch})
    assert res1.status_code == 200
    assert res1.json() == {"kept": ["mx-is", "mx-sw"], "marksAt": t0}

    # Same batch sent twice later stores nothing new and preserves marksAt.
    env.clock.wait(30)
    res2 = max_p.http.put(f"/app/v1/songs/{max_entry}/sheet", json={"marks": max_batch})
    assert res2.status_code == 200
    assert res2.json() == {"kept": ["mx-is", "mx-sw"], "marksAt": t0}

    # Ana sees none of Max's strokes or swells.
    ana_got = ana_p.http.get(f"/app/v1/songs/{ana_entry}/sheet").json()
    assert ana_got["marks"] == []
    assert ana_got["swells"] == []
    assert ana_got["marksAt"] == 0
    assert ana_got["writes"] == 2

    # Ana cannot claim Max's swell id, and stores her own independently.
    t1 = int(env.clock() * 1000)
    ana_sw = make_swell("an-sw", t1 + 1, run_id, t=2.0, to=6.0, way="softer")
    res_ana = ana_p.http.put(f"/app/v1/songs/{ana_entry}/sheet", json={"marks": [max_batch[1], ana_sw]})
    assert res_ana.status_code == 200
    assert res_ana.json() == {"kept": ["an-sw"], "marksAt": t1}

    max_got = max_p.http.get(f"/app/v1/songs/{max_entry}/sheet").json()
    ana_got = ana_p.http.get(f"/app/v1/songs/{ana_entry}/sheet").json()
    assert (max_got["marks"], max_got["swells"]) == ([max_batch[0]], [max_batch[1]])
    assert (ana_got["marks"], ana_got["swells"]) == ([], [ana_sw])
