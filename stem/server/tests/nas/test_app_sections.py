import hashlib
import json
import math
from types import SimpleNamespace
from unittest.mock import Mock

import pytest
from fastapi.testclient import TestClient

from stemapp.nas import routes_app
from stemapp.nas.entries import Entries
from stemapp.nas.guard import APP_KEY
from stemapp.nas.passes import Passes
from stemapp.nas.people import fingerprint
from stemapp.nas.routes_app import create_app_api
from stemapp.nas.section_rules import KINDS, RULES
from stemapp.nas.sections import Sections
from stemapp.shared import PARTS, PROTOCOL, SECTIONS_PROTOCOL, expected_files

SECRET = "app-secret-key"
LINK = "https://youtu.be/aqz-KE-bpKQ"
NOT_YOURS = {"detail": "This song isn't on your list."}
DURATION = 60.0
FRAMES = int(DURATION * 44_100)
# 120 BPM (0.5 s/beat, 2 s/bar) -> bar starts at 2, 4, 6, ..., 58 s.
BEATS = [{"t": i * 0.5, "down": i % 4 == 0} for i in range(1, 120)]
RAW_DRUMS = {"changes": [12.0, 28.0], "fills": [[10.0, 12.0], [26.0, 28.0], [42.0, 44.0]]}
RAW_SF_V1 = {
    "segments": [
        {"start": 0.0, "end": 16.1, "label": "intro"},
        {"start": 16.1, "end": 36.2, "label": "verse"},
        {"start": 36.2, "end": 60.0, "label": "chorus"},
    ]
}
RAW_SF_V2 = {
    "segments": [
        {"start": 0.0, "end": 12.0, "label": "intro"},
        {"start": 12.0, "end": 32.0, "label": "pre-chorus"},
        {"start": 32.0, "end": 60.0, "label": "chorus"},
    ]
}
RAW_AI_V1 = {
    "segments": [
        {"start": 0.0, "end": 20.0, "label": "intro"},
        {"start": 20.0, "end": 60.0, "label": "verse"},
    ]
}


def assert_found_section(item: object) -> None:
    """Mirrors parseFoundSection in libs/adapters/stem-player/src/api.ts."""
    assert isinstance(item, dict)
    assert isinstance(item.get("id"), str) and len(item["id"]) > 0
    start = item.get("start")
    assert type(start) in (int, float) and math.isfinite(start) and start >= 0
    assert item.get("kind") in KINDS
    if "name" in item:
        assert isinstance(item["name"], str)


def assert_my_sections(value: object) -> None:
    """Mirrors parseMySections in libs/adapters/stem-player/src/api.ts."""
    assert isinstance(value, dict)
    assert set(value) == {"base", "list", "checked", "changedAt"}
    assert isinstance(value["base"], str)
    assert isinstance(value["list"], list)
    for item in value["list"]:
        assert_found_section(item)
    assert type(value["checked"]) is bool
    assert type(value["changedAt"]) in (int, float) and math.isfinite(value["changedAt"])


def assert_sections_answer(value: object) -> None:
    """Mirrors parseSectionsAnswer in libs/adapters/stem-player/src/api.ts."""
    assert isinstance(value, dict)
    assert set(value) == {"state", "run", "list", "drums", "mine"}
    assert value["state"] in ("waiting", "ready", "none")
    assert value["run"] is None or isinstance(value["run"], str)
    assert isinstance(value["list"], list)
    for item in value["list"]:
        assert_found_section(item)
    drums = value["drums"]
    assert isinstance(drums, dict) and set(drums) == {"changes", "fills"}
    assert isinstance(drums["changes"], list)
    for t in drums["changes"]:
        assert type(t) in (int, float) and math.isfinite(t)
    assert isinstance(drums["fills"], list)
    for pair in drums["fills"]:
        assert isinstance(pair, list) and len(pair) == 2
        assert all(type(x) in (int, float) and math.isfinite(x) for x in pair)
    if value["mine"] is not None:
        assert_my_sections(value["mine"])


def make_list(*starts_and_kinds: tuple[float, str, str | None]) -> list[dict]:
    items = []
    for idx, entry in enumerate(starts_and_kinds, start=1):
        start, kind = entry[0], entry[1]
        name = entry[2] if len(entry) > 2 else None
        item: dict = {"id": f"s{idx}", "start": start, "kind": kind}
        if name is not None:
            item["name"] = name
        items.append(item)
    return items


def make_change(
    cid: str,
    at: int | float,
    base: str,
    op: str = "rename",
    before: list[dict] | None = None,
    after: list[dict] | None = None,
) -> dict:
    return {
        "id": cid,
        "at": at,
        "base": base,
        "op": op,
        "before": before if before is not None else [{"id": "s1", "start": 0.0, "kind": "intro"}],
        "after": after if after is not None else [{"id": "s1", "start": 0.0, "kind": "verse"}],
    }


@pytest.fixture
def env(nas, clock, monkeypatch):
    monkeypatch.setattr(routes_app, "look_up", lambda video: ("Tune", "Band"))
    passes = Passes(nas.database, clock)
    entries = Entries(nas.database, nas.library, nas.queue, clock)
    sections = Sections(nas.database, nas.library, nas.queue, clock)
    nas.queue.on_same, nas.queue.on_named = entries.moved, entries.named
    nas.database.set(APP_KEY, fingerprint(SECRET))
    app = create_app_api(nas.database, nas.library, nas.queue, passes, entries, nas.busy, sections)

    def client(device_pass=None, key=SECRET, caller="203.0.113.9"):
        headers = {"X-Stem-Client": caller}
        if key is not None:
            headers["X-Stem-Key"] = key
        if device_pass is not None:
            headers["Authorization"] = f"Bearer {device_pass}"
        return TestClient(app, base_url="http://stem", headers=headers, raise_server_exceptions=False)

    def join(name):
        person_id = nas.people.add(name)[0].id
        code = passes.new_code(person_id)
        answer = client().post("/app/v1/activate", json={"code": code, "label": "Phone"}).json()
        return SimpleNamespace(id=person_id, code=code, device_pass=answer["pass"], http=client(answer["pass"]))

    def finish_split(beats=BEATS):
        job = nas.queue.claim(PROTOCOL, None)["job"]
        files = {path: path.encode() for path in expected_files(FRAMES)}
        files["beats.json"] = json.dumps(beats).encode()
        files["peaks.json"] = json.dumps(dict.fromkeys(PARTS, [])).encode()
        hashes = {path: hashlib.sha256(data).hexdigest() for path, data in files.items()}
        for path, data in files.items():
            nas.queue.put(job, path, data, hashes[path])
        nas.queue.finish(job, FRAMES, hashes)
        return nas.library.list()[0]["id"]

    def run_model(model: str, version: str, raw: dict, device: str = "cuda"):
        claimed = sections.claim(SECTIONS_PROTOCOL, {model: version})
        assert claimed is not None and claimed["model"] == model
        sections.done(claimed["task"], raw, 1.5, device, 0 if device == "cpu" else 2048)
        with nas.database.read() as db:
            row = db.execute(
                "SELECT id FROM section_runs WHERE song_id = ? AND model = ? AND version = ?",
                (claimed["song"], model, version),
            ).fetchone()
        return row["id"]

    def fail_model(model: str, version: str, times: int, reason: str = "broken"):
        for i in range(times):
            claimed = sections.claim(SECTIONS_PROTOCOL, {model: version})
            assert claimed is not None and claimed["model"] == model
            sections.failed(claimed["task"], reason)
            if i + 1 < times:
                clock.wait(3600)

    return SimpleNamespace(**locals())


def test_all_states_and_done_fills_shown_and_reads_only(env, monkeypatch):
    person = env.join("Max")

    # Waiting song: returns waiting/empty without writing to DB.
    added = person.http.post("/app/v1/songs", json={"link": LINK}).json()
    assert added["status"] == "waiting"
    assert_sections_answer(added["sections"])
    assert added["sections"] == {
        "state": "waiting",
        "run": None,
        "list": [],
        "drums": {"changes": [], "fills": []},
        "mine": None,
    }
    url = f"/app/v1/songs/{added['id']}"

    # Ready song with no runs yet -> waiting.
    song_id = env.finish_split()
    got = person.http.get(url).json()["sections"]
    assert_sections_answer(got)
    assert got == {
        "state": "waiting",
        "run": None,
        "list": [],
        "drums": {"changes": [], "fills": []},
        "mine": None,
    }

    # Drums finished -> still waiting, but all drum changes and fills are returned unchanged.
    env.run_model("drums", "1", RAW_DRUMS, device="cpu")
    with env.nas.database.read() as db:
        drum_run = db.execute("SELECT shown, rules FROM section_runs WHERE model = 'drums'").fetchone()
    assert (drum_run["shown"], drum_run["rules"]) == (None, None)

    got = person.http.get(url).json()["sections"]
    assert_sections_answer(got)
    assert got["state"] == "waiting"
    assert got["drums"] == RAW_DRUMS

    # All-in-one finished -> shown & rules filled in DB, but app still waits for songformer.
    env.run_model("allinone", "ai-1", RAW_AI_V1)
    with env.nas.database.read() as db:
        ai_run = db.execute("SELECT shown, rules FROM section_runs WHERE model = 'allinone'").fetchone()
    assert ai_run["rules"] == RULES
    assert json.loads(ai_run["shown"]) == [
        {"id": "s1", "start": 0.0, "kind": "intro"},
        {"id": "s2", "start": 20.0, "kind": "verse"},
    ]
    assert person.http.get(url).json()["sections"]["state"] == "waiting"

    # Songformer failing twice -> still waiting; third failure -> none.
    env.fail_model("songformer", "sf-1", 2)
    assert person.http.get(url).json()["sections"]["state"] == "waiting"
    env.clock.wait(3600)
    env.fail_model("songformer", "sf-1", 1)
    none_ans = person.http.get(url).json()["sections"]
    assert_sections_answer(none_ans)
    assert none_ans == {
        "state": "none",
        "run": None,
        "list": [],
        "drums": RAW_DRUMS,
        "mine": None,
    }

    # A new songformer version with a try left returns to waiting.
    env.fail_model("songformer", "sf-2", 1)
    assert person.http.get(url).json()["sections"]["state"] == "waiting"

    # Songformer finishes -> ready, done filled shown & rules, and GET only reads the DB.
    env.clock.wait(3600)
    run_id = env.run_model("songformer", "sf-2", RAW_SF_V1)
    with env.nas.database.read() as db:
        sf_run = db.execute("SELECT shown, rules FROM section_runs WHERE id = ?", (run_id,)).fetchone()
    assert sf_run["rules"] == RULES
    assert json.loads(sf_run["shown"]) == [
        {"id": "s1", "start": 0.0, "kind": "intro"},
        {"id": "s2", "start": 16.0, "kind": "verse"},
        {"id": "s3", "start": 36.0, "kind": "chorus"},
    ]

    use_spy = Mock(wraps=env.nas.database.use)
    monkeypatch.setattr(env.nas.database, "use", use_spy)
    assert env.sections.answer(person.id, env.nas.library.get(song_id)) == {
        "state": "ready",
        "run": run_id,
        "list": [
            {"id": "s1", "start": 0.0, "kind": "intro"},
            {"id": "s2", "start": 16.0, "kind": "verse"},
            {"id": "s3", "start": 36.0, "kind": "chorus"},
        ],
        "drums": RAW_DRUMS,
        "mine": None,
    }
    assert use_spy.call_count == 0

    ready_ans = person.http.get(url).json()["sections"]
    assert_sections_answer(ready_ans)
    assert ready_ans == {
        "state": "ready",
        "run": run_id,
        "list": [
            {"id": "s1", "start": 0.0, "kind": "intro"},
            {"id": "s2", "start": 16.0, "kind": "verse"},
            {"id": "s3", "start": 36.0, "kind": "chorus"},
        ],
        "drums": RAW_DRUMS,
        "mine": None,
    }


def test_step_4_run_without_shown_is_filled_once_on_first_read(env, monkeypatch):
    person = env.join("Max")
    entry_id = person.http.post("/app/v1/songs", json={"link": LINK}).json()["id"]
    song_id = env.finish_split()
    run_id = env.run_model("songformer", "sf-1", RAW_SF_V1)

    # Simulate a run stored by step 4 before shown/rules existed.
    with env.nas.database.use() as db:
        db.execute("UPDATE section_runs SET shown = NULL, rules = NULL WHERE id = ?", (run_id,))

    song = env.nas.library.get(song_id)
    use_spy = Mock(wraps=env.nas.database.use)
    monkeypatch.setattr(env.nas.database, "use", use_spy)

    first = env.sections.answer(person.id, song)
    assert_sections_answer(first)
    assert first["state"] == "ready"
    assert first["list"] == [
        {"id": "s1", "start": 0.0, "kind": "intro"},
        {"id": "s2", "start": 16.0, "kind": "verse"},
        {"id": "s3", "start": 36.0, "kind": "chorus"},
    ]
    assert use_spy.call_count == 1

    # Second read uses the stored shown value without writing.
    second = env.sections.answer(person.id, song)
    assert second == first
    assert use_spy.call_count == 1
    assert person.http.get(f"/app/v1/songs/{entry_id}").json()["sections"] == first


def test_sending_twice_checking_and_future_time_clamping(env):
    person = env.join("Max")
    entry_id = person.http.post("/app/v1/songs", json={"link": LINK}).json()["id"]
    env.finish_split()
    run_id = env.run_model("songformer", "sf-1", RAW_SF_V1)
    url = f"/app/v1/songs/{entry_id}/sections"

    now_ms = int(env.clock() * 1000)
    edited = make_list((0.0, "intro"), (12.0, "verse"), (36.0, "other", "Big Chorus"))
    c1 = make_change("c1", now_ms - 5000, run_id, op="move")
    body = {"base": run_id, "list": edited, "checked": False, "changedAt": now_ms - 1000, "changes": [c1]}

    first = person.http.put(url, json=body)
    assert first.status_code == 200
    assert_my_sections(first.json()["mine"])
    assert first.json() == {
        "mine": {"base": run_id, "list": edited, "checked": False, "changedAt": now_ms - 1000},
        "kept": ["c1"],
    }

    # Sending the exact same update again later is idempotent.
    saved_first = env.clock()
    env.clock.wait(30)
    second = person.http.put(url, json=body)
    assert second.status_code == 200
    assert second.json() == first.json()

    with env.nas.database.read() as db:
        list_row = db.execute("SELECT checked, saved FROM section_lists").fetchone()
        changes = db.execute("SELECT id FROM section_changes").fetchall()
    assert (list_row["checked"], list_row["saved"]) == (None, saved_first)
    assert [row["id"] for row in changes] == ["c1"]

    # Checking stores the save timestamp in `checked` and returns `checked: True`.
    env.clock.wait(20)
    checked_at_sec = env.clock()
    checked_ms = int(checked_at_sec * 1000)
    c2 = make_change("c2", checked_ms, run_id, op="right", before=[], after=[])
    res = person.http.put(
        url,
        json={"base": run_id, "list": edited, "checked": True, "changedAt": checked_ms, "changes": [c2]},
    )
    assert res.status_code == 200
    assert res.json()["mine"]["checked"] is True
    assert res.json()["kept"] == ["c2"]

    with env.nas.database.read() as db:
        assert db.execute("SELECT checked FROM section_lists").fetchone()["checked"] == checked_at_sec

    # GET returns the model's list and run untouched, alongside `mine`.
    song_sections = person.http.get(f"/app/v1/songs/{entry_id}").json()["sections"]
    assert_sections_answer(song_sections)
    assert song_sections["run"] == run_id
    assert song_sections["list"][1]["start"] == 16.0
    assert song_sections["mine"] == {"base": run_id, "list": edited, "checked": True, "changedAt": checked_ms}

    # A timestamp more than a day ahead is clamped to now; exactly one day ahead is kept.
    env.clock.wait(10)
    now_ms = int(env.clock() * 1000)
    far_future = now_ms + 86_400_001
    c3 = make_change("c3", far_future, run_id, op="rename")
    clamped = person.http.put(
        url,
        json={"base": run_id, "list": edited, "checked": False, "changedAt": far_future, "changes": [c3]},
    )
    assert clamped.status_code == 200
    assert clamped.json()["mine"]["changedAt"] == now_ms
    assert clamped.json()["mine"]["checked"] is False
    with env.nas.database.read() as db:
        assert db.execute("SELECT at FROM section_changes WHERE id = 'c3'").fetchone()["at"] == now_ms
        assert db.execute("SELECT checked FROM section_lists").fetchone()["checked"] is None

    one_day = now_ms + 86_400_000
    c4 = make_change("c4", one_day, run_id, op="rename")
    kept_future = person.http.put(
        url,
        json={"base": run_id, "list": edited, "checked": False, "changedAt": one_day, "changes": [c4]},
    )
    assert kept_future.status_code == 200
    assert kept_future.json()["mine"]["changedAt"] == one_day


@pytest.mark.parametrize("order", ["older-then-newer", "newer-then-older"])
def test_two_phones_in_both_orders(env, order):
    person = env.join("Max")
    entry_id = person.http.post("/app/v1/songs", json={"link": LINK}).json()["id"]
    env.finish_split()
    run_id = env.run_model("songformer", "sf-1", RAW_SF_V1)
    url = f"/app/v1/songs/{entry_id}/sections"

    now_ms = int(env.clock() * 1000)
    list_old = make_list((0.0, "intro"), (14.0, "verse"), (36.0, "chorus"))
    list_new = make_list((0.0, "intro"), (18.0, "verse"), (36.0, "chorus"))
    older = {
        "base": run_id,
        "list": list_old,
        "checked": False,
        "changedAt": now_ms - 10_000,
        "changes": [make_change("phone-a", now_ms - 10_000, run_id, op="move")],
    }
    newer = {
        "base": run_id,
        "list": list_new,
        "checked": True,
        "changedAt": now_ms - 5_000,
        "changes": [make_change("phone-b", now_ms - 5_000, run_id, op="move")],
    }

    first, second = (older, newer) if order == "older-then-newer" else (newer, older)
    res1 = person.http.put(url, json=first)
    res2 = person.http.put(url, json=second)
    assert (res1.status_code, res2.status_code) == (200, 200)

    # Both phones' changes are stored, and the newer list always wins.
    assert res2.json()["mine"] == {
        "base": run_id,
        "list": list_new,
        "checked": True,
        "changedAt": now_ms - 5_000,
    }
    assert res2.json()["kept"] == [second["changes"][0]["id"]]

    with env.nas.database.read() as db:
        ids = {row["id"] for row in db.execute("SELECT id FROM section_changes")}
    assert ids == {"phone-a", "phone-b"}


def test_wrong_lists_and_bad_requests_return_422_with_plain_sentence(env):
    max_p, ana_p = env.join("Max"), env.join("Ana")
    entry_id = max_p.http.post("/app/v1/songs", json={"link": LINK}).json()["id"]
    url = f"/app/v1/songs/{entry_id}/sections"
    now_ms = int(env.clock() * 1000)

    # Song not ready -> 422.
    not_ready = max_p.http.put(
        url,
        json={"base": "run1", "list": make_list((0.0, "intro")), "checked": False, "changedAt": now_ms, "changes": []},
    )
    assert not_ready.status_code == 422 and isinstance(not_ready.json()["detail"], str)

    env.finish_split()
    run_id = env.run_model("songformer", "sf-1", RAW_SF_V1)

    # Another person's song or unknown id gets 404 even with no body.
    assert (ana_p.http.put(url).status_code, ana_p.http.put(url).json()) == (404, NOT_YOURS)
    missing = f"/app/v1/songs/{'f' * 16}/sections"
    assert (max_p.http.put(missing).status_code, max_p.http.put(missing).json()) == (404, NOT_YOURS)

    # Raw malformed JSON and NaN/Infinity.
    for raw_bytes in (b"", b"{bad", b"[]", b'{"base":"r","list":[],"checked":false,"changedAt":NaN,"changes":[]}'):
        ans = max_p.http.put(url, content=raw_bytes, headers={"Content-Type": "application/json"})
        assert ans.status_code == 422 and ans.json()["detail"]

    valid_list = make_list((0.0, "intro"), (16.0, "verse"))
    base_body = {"base": run_id, "list": valid_list, "checked": False, "changedAt": now_ms, "changes": []}

    too_many_parts = [{"id": f"s{i}", "start": float(i) * 0.5, "kind": "verse"} for i in range(61)]
    bad_bodies = [
        {**base_body, "extra": 1},
        {k: v for k, v in base_body.items() if k != "changes"},
        {**base_body, "base": ""},
        {**base_body, "checked": 1},
        {**base_body, "checked": "true"},
        {**base_body, "changedAt": -1},
        {**base_body, "changedAt": True},
        {**base_body, "list": []},
        {**base_body, "list": too_many_parts},
        {**base_body, "list": make_list((1.0, "intro"))},
        {**base_body, "list": make_list((0.0, "intro"), (0.24, "verse"))},
        {**base_body, "list": make_list((0.0, "intro"), (10.0, "verse"), (10.0, "chorus"))},
        {**base_body, "list": make_list((0.0, "intro"), (10.0, "verse"), (8.0, "chorus"))},
        {**base_body, "list": make_list((0.0, "intro"), (DURATION, "outro"))},
        {**base_body, "list": [{"id": "s1", "start": 0.0, "kind": "pre-chorus"}]},
        {**base_body, "list": [{"id": "s1", "start": 0.0, "kind": "intro"}, {"id": "s1", "start": 5.0, "kind": "verse"}]},
        {**base_body, "list": [{"id": "", "start": 0.0, "kind": "intro"}]},
        {**base_body, "list": [{"id": "s1", "start": 0.0, "kind": "intro", "name": None}]},
        {**base_body, "list": [{"id": "s1", "start": 0.0, "kind": "intro", "name": "   "}]},
        {**base_body, "list": [{"id": "s1", "start": 0.0, "kind": "intro", "name": "a" * 41}]},
        # 27 3-byte chars = 27 chars (<= 40), 81 UTF-8 bytes (> 80).
        {**base_body, "list": [{"id": "s1", "start": 0.0, "kind": "intro", "name": "あ" * 27}]},
        {**base_body, "changes": [make_change(f"c{i}", now_ms, run_id) for i in range(11)]},
        {**base_body, "changes": [make_change("c1", now_ms, run_id, op="explode")]},
        {**base_body, "changes": [make_change("", now_ms, run_id)]},
        {**base_body, "changes": [make_change("c1", now_ms, run_id, after=[{"id": "s1", "start": DURATION + 1, "kind": "verse"}])]},
    ]
    for payload in bad_bodies:
        ans = max_p.http.put(url, json=payload)
        assert ans.status_code == 422, payload
        detail = ans.json()["detail"]
        assert isinstance(detail, str) and len(detail) > 0 and detail.endswith(".")

    # Boundary valid values: 40 two-byte chars (80 bytes) and 0.25 s spacing.
    ok_list = [
        {"id": "s1", "start": 0.0, "kind": "intro", "name": "é" * 40},
        {"id": "s2", "start": 0.25, "kind": "verse"},
    ]
    ok = max_p.http.put(url, json={**base_body, "list": ok_list})
    assert ok.status_code == 200
    assert_my_sections(ok.json()["mine"])


def test_two_people_stay_completely_isolated(env):
    max_p, ana_p = env.join("Max"), env.join("Ana")
    max_entry = max_p.http.post("/app/v1/songs", json={"link": LINK}).json()["id"]
    env.finish_split()
    run_id = env.run_model("songformer", "sf-1", RAW_SF_V1)
    ana_entry = ana_p.http.post("/app/v1/songs", json={"link": LINK}).json()["id"]

    now_ms = int(env.clock() * 1000)
    max_list = make_list((0.0, "intro", "Max Secret Name"), (15.0, "verse"))
    ana_list = make_list((0.0, "intro", "Ana Own Name"), (20.0, "chorus"))

    res_max = max_p.http.put(
        f"/app/v1/songs/{max_entry}/sections",
        json={
            "base": run_id,
            "list": max_list,
            "checked": True,
            "changedAt": now_ms,
            "changes": [make_change("shared-id", now_ms, run_id)],
        },
    )
    assert res_max.status_code == 200

    # Ana sees nothing of Max's corrections or that Max has the song.
    ana_song = ana_p.http.get(f"/app/v1/songs/{ana_entry}").json()
    assert_sections_answer(ana_song["sections"])
    assert ana_song["sections"]["mine"] is None
    assert "Max" not in json.dumps(ana_song)
    assert "Secret" not in json.dumps(ana_song)

    # Ana saves her own list; colliding on Max's change id does not overwrite Max's change or claim it.
    res_ana = ana_p.http.put(
        f"/app/v1/songs/{ana_entry}/sections",
        json={
            "base": run_id,
            "list": ana_list,
            "checked": False,
            "changedAt": now_ms + 1000,
            "changes": [make_change("shared-id", now_ms + 1000, run_id), make_change("ana-1", now_ms + 1000, run_id)],
        },
    )
    assert res_ana.status_code == 200
    assert res_ana.json()["kept"] == ["ana-1"]
    assert res_ana.json()["mine"]["list"] == ana_list
    assert max_p.http.get(f"/app/v1/songs/{max_entry}").json()["sections"]["mine"]["list"] == max_list


def test_removed_person_keeps_data_anonymized_and_invisible_to_others(env):
    max_p, ana_p = env.join("Max"), env.join("Ana")
    max_entry = max_p.http.post("/app/v1/songs", json={"link": LINK}).json()["id"]
    env.finish_split()
    run_id = env.run_model("songformer", "sf-1", RAW_SF_V1)
    ana_entry = ana_p.http.post("/app/v1/songs", json={"link": LINK}).json()["id"]

    now_ms = int(env.clock() * 1000)
    max_list = make_list((0.0, "intro"), (12.0, "verse"))
    assert max_p.http.put(
        f"/app/v1/songs/{max_entry}/sections",
        json={
            "base": run_id,
            "list": max_list,
            "checked": True,
            "changedAt": now_ms,
            "changes": [make_change("max-c1", now_ms, run_id)],
        },
    ).status_code == 200

    env.nas.people.remove(max_p.id)

    # Max's rows remain with person_id NULL, Max is signed out, and others see mine=None.
    assert max_p.http.get(f"/app/v1/songs/{max_entry}").status_code == 401
    with env.nas.database.read() as db:
        lists = db.execute("SELECT person_id, base FROM section_lists").fetchall()
        changes = db.execute("SELECT person_id, id FROM section_changes").fetchall()
    assert [(row["person_id"], row["base"]) for row in lists] == [(None, run_id)]
    assert [(row["person_id"], row["id"]) for row in changes] == [(None, "max-c1")]

    assert ana_p.http.get(f"/app/v1/songs/{ana_entry}").json()["sections"]["mine"] is None
    newcomer = env.join("Leo")
    leo_entry = newcomer.http.post("/app/v1/songs", json={"link": LINK}).json()["id"]
    assert newcomer.http.get(f"/app/v1/songs/{leo_entry}").json()["sections"]["mine"] is None


def test_new_model_version_with_and_without_mine(env):
    max_p, ana_p = env.join("Max"), env.join("Ana")
    max_entry = max_p.http.post("/app/v1/songs", json={"link": LINK}).json()["id"]
    env.finish_split()
    r1 = env.run_model("songformer", "sf-1", RAW_SF_V1)
    ana_entry = ana_p.http.post("/app/v1/songs", json={"link": LINK}).json()["id"]

    now_ms = int(env.clock() * 1000)
    max_list = make_list((0.0, "intro"), (14.0, "verse"), (36.0, "chorus"))
    assert max_p.http.put(
        f"/app/v1/songs/{max_entry}/sections",
        json={"base": r1, "list": max_list, "checked": False, "changedAt": now_ms, "changes": []},
    ).status_code == 200

    # A newer version of songformer and drums arrives.
    env.clock.wait(60)
    r2 = env.run_model("songformer", "sf-2", RAW_SF_V2)
    drums_v2 = {"changes": [16.0], "fills": [[14.0, 16.0]]}
    env.run_model("drums", "2", drums_v2, device="cpu")

    v2_shown = [
        {"id": "s1", "start": 0.0, "kind": "intro"},
        {"id": "s2", "start": 12.0, "kind": "prechorus"},
        {"id": "s3", "start": 32.0, "kind": "chorus"},
    ]

    # Ana had no corrections, so she sees the new model's sections.
    ana_sec = ana_p.http.get(f"/app/v1/songs/{ana_entry}").json()["sections"]
    assert_sections_answer(ana_sec)
    assert ana_sec == {"state": "ready", "run": r2, "list": v2_shown, "drums": drums_v2, "mine": None}

    # Max's corrected list stays intact with its original base, while `list` and `run` reflect the newest model.
    max_sec = max_p.http.get(f"/app/v1/songs/{max_entry}").json()["sections"]
    assert_sections_answer(max_sec)
    assert max_sec == {
        "state": "ready",
        "run": r2,
        "list": v2_shown,
        "drums": drums_v2,
        "mine": {"base": r1, "list": max_list, "checked": False, "changedAt": now_ms},
    }


def test_request_size_limit_15000_bytes(env):
    person = env.join("Max")
    entry_id = person.http.post("/app/v1/songs", json={"link": LINK}).json()["id"]
    env.finish_split()
    run_id = env.run_model("songformer", "sf-1", RAW_SF_V1)
    url = f"/app/v1/songs/{entry_id}/sections"

    now_ms = int(env.clock() * 1000)
    parts = [{"id": f"s{i}", "start": float(i), "kind": "verse", "name": f"Part {i:02d}"} for i in range(60)]
    changes = [make_change(f"c{i}", now_ms, run_id) for i in range(10)]
    base_json = json.dumps(
        {"base": run_id, "list": parts, "checked": False, "changedAt": now_ms, "changes": changes},
        separators=(",", ":"),
    ).encode("utf-8")
    assert len(base_json) < 15_000

    # Exactly 15,000 bytes succeeds.
    exact = base_json + b" " * (15_000 - len(base_json))
    assert len(exact) == 15_000
    ok = person.http.put(url, content=exact, headers={"Content-Type": "application/json"})
    assert ok.status_code == 200
    assert_my_sections(ok.json()["mine"])
    assert len(ok.json()["kept"]) == 10

    # 15,001 bytes is rejected with 422.
    too_big = exact + b" "
    assert len(too_big) == 15_001
    refused = person.http.put(url, content=too_big, headers={"Content-Type": "application/json"})
    assert refused.status_code == 422 and isinstance(refused.json()["detail"], str)

    # Over 16,000 bytes is rejected by AppGuard with 413.
    huge = base_json + b" " * (16_001 - len(base_json))
    assert person.http.put(url, content=huge, headers={"Content-Type": "application/json"}).status_code == 413
