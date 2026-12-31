import hashlib
import io
import json
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import Mock

import pytest
from fastapi.testclient import TestClient

from conftest import ADDRESS, KEY, PASSWORD, PROXY
from stemapp.nas import routes_app
from stemapp.nas.app import create_app
from stemapp.nas.entries import Entries
from stemapp.nas.guard import APP_KEY, Busy
from stemapp.nas.library import Library
from stemapp.nas.passes import Passes
from stemapp.nas.people import fingerprint
from stemapp.nas.routes_app import create_app_api
from stemapp.nas.section_rules import RULES
from stemapp.nas.section_scores import ListRow, LiveSongRow, RunRow, SongRow, score_all
from stemapp.nas.sections import MAX_HEARD_BYTES, MAX_HITS, Sections
from stemapp.nas.sheets import Sheets
from stemapp.shared import PARTS, PROTOCOL, SAMPLE_RATE, SECTIONS_PROTOCOL, expected_files, piece_count

SECRET = "app-secret-key"
WORKER = {"Authorization": f"Bearer {KEY}"}
LINK = "https://youtu.be/aqz-KE-bpKQ"
NOT_YOURS = {"detail": "This song isn't on your list."}
DURATION = 60.0
FRAMES = int(DURATION * SAMPLE_RATE)
BEATS = [{"t": i * 0.5, "down": i % 4 == 0} for i in range(1, 120)]
RAW_DRUMS = {"changes": [12.0, 28.0], "fills": [[10.0, 12.0]]}
RAW_SEGMENTS = {
    "segments": [
        {"start": 0.0, "end": 20.0, "label": "intro"},
        {"start": 20.0, "end": 60.0, "label": "verse"},
    ]
}
HITS_V1 = [
    [1.0, "kick", 0.82, 0.94],
    [1.0, "hihat", 0.65, 0.88],
    [1.5, "snare", 0.91, 0.97],
]
HITS_V2 = [
    [1.0, "kick", 0.85, 0.96],
    [1.0, "hihat.closed", 0.72, 0.91],
    [1.5, "snare", 0.93, 0.98],
    [2.0, "cymbal.ride", 0.60, 0.84],
]
HITS_OTHER_MODEL = [
    [1.0, "kick", 0.90, 0.99],
    [1.25, "tom.high", 0.70, 0.85],
    [1.5, "hihat.open", 0.80, 0.92],
    [2.0, "cowbell.rim", 0.50, 0.75],
]


def make_hits_raw(hits=HITS_V1, doubt=None, heard=None) -> dict:
    return {
        "format": 1,
        "hits": hits,
        "doubt": doubt,
        "heard": {"secret": "internal-only"} if heard is None else heard,
    }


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
def env(nas, clock, monkeypatch):
    monkeypatch.setattr(routes_app, "look_up", lambda video: ("Tune", "Band"))
    passes = Passes(nas.database, clock)
    entries = Entries(nas.database, nas.library, nas.queue, clock)
    sections = Sections(nas.database, nas.library, nas.queue, clock)
    sheets = Sheets(nas.database)
    nas.queue.on_same, nas.queue.on_named = entries.moved, entries.named
    nas.database.set(APP_KEY, fingerprint(SECRET))
    app = create_app(
        nas.config, nas.database, nas.library, nas.people, nas.settings, nas.queue, passes, entries, Busy(), sections
    )
    app_api = create_app_api(nas.database, nas.library, nas.queue, passes, entries, nas.busy, sections, sheets)
    base_time = datetime(2026, 12, 29, 12, 0, tzinfo=timezone.utc)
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

    def run_model(model: str, version: str, raw: dict, device: str = "cpu"):
        claimed = sections.claim(SECTIONS_PROTOCOL, {model: version})
        assert claimed is not None and claimed["model"] == model
        sections.done(claimed["task"], raw, 1.2, device, 320)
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


def test_queue_order_puts_hits_between_songformer_and_allinone(env):
    first = env.ready_song("First")["id"]
    second = env.ready_song("Second")["id"]
    client = env.worker()
    models = {
        "drums": "1",
        "songformer": "sf-v1",
        "hits.beta": "hb-v1",
        "hits.alpha": "ha-v1",
        "allinone": "ai-v1",
    }

    seen = []
    while True:
        res = client.post("/worker/sections/claim", json={"protocol": SECTIONS_PROTOCOL, "models": models})
        if res.status_code == 204:
            break
        assert res.status_code == 200
        task = res.json()
        seen.append((task["song"], task["model"], task["version"]))
        if task["model"] == "drums":
            raw, device = RAW_DRUMS, "cpu"
        elif task["model"].startswith("hits."):
            raw, device = make_hits_raw(), "cpu"
        else:
            raw, device = RAW_SEGMENTS, "cuda"
        done = client.post(
            f"/worker/sections/{task['task']}/done",
            json={"raw": raw, "seconds": 1.0, "device": device, "peakMiB": 350},
        )
        assert done.status_code == 204

    assert seen == [
        (second, "drums", "1"),
        (second, "songformer", "sf-v1"),
        (first, "drums", "1"),
        (first, "songformer", "sf-v1"),
        (second, "hits.alpha", "ha-v1"),
        (second, "hits.beta", "hb-v1"),
        (first, "hits.alpha", "ha-v1"),
        (first, "hits.beta", "hb-v1"),
        (second, "allinone", "ai-v1"),
        (first, "allinone", "ai-v1"),
    ]

    with env.nas.database.read() as db:
        hit_runs = db.execute("SELECT model, shown, rules, raw FROM section_runs WHERE model LIKE 'hits.%'").fetchall()
    assert len(hit_runs) == 4
    for row in hit_runs:
        assert (row["shown"], row["rules"]) == (None, None)
        stored = json.loads(row["raw"])
        assert stored["heard"] == {"secret": "internal-only"}


def test_all_states_read_only_and_heard_never_leaves_nas(env, monkeypatch):
    person = env.join("Max")

    # Waiting song before split finishes.
    added = person.http.post("/app/v1/songs", json={"link": LINK}).json()
    assert added["status"] == "waiting"
    assert added["sheet"] == {"state": "waiting", "run": None, "marksAt": 0, "writes": 2}
    song_url = f"/app/v1/songs/{added['id']}"
    sheet_url = f"{song_url}/sheet"

    res_waiting = person.http.get(sheet_url)
    assert res_waiting.status_code == 200
    assert res_waiting.headers["cache-control"] == "no-store"
    assert res_waiting.json() == {
        "state": "waiting",
        "run": None,
        "hits": [],
        "doubt": None,
        "marks": [],
        "swells": [],
        "marksAt": 0,
        "writes": 2,
    }

    # Ready song with no hits runs or tries -> waiting, even after section models finish.
    song_id = env.finish_split()
    env.run_model("drums", "1", RAW_DRUMS, device="cpu")
    env.run_model("songformer", "sf-1", RAW_SEGMENTS, device="cuda")
    env.run_model("allinone", "ai-1", RAW_SEGMENTS, device="cuda")
    assert person.http.get(song_url).json()["sheet"] == {"state": "waiting", "run": None, "marksAt": 0, "writes": 2}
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

    # Failing twice stays waiting; third failure reaches none.
    env.fail_model("hits.one", "v1", 2)
    assert person.http.get(song_url).json()["sheet"] == {"state": "waiting", "run": None, "marksAt": 0, "writes": 2}
    assert person.http.get(sheet_url).json()["state"] == "waiting"

    env.clock.wait(3600)
    env.fail_model("hits.one", "v1", 1)
    assert person.http.get(song_url).json()["sheet"] == {"state": "none", "run": None, "marksAt": 0, "writes": 2}
    assert person.http.get(sheet_url).json() == {
        "state": "none",
        "run": None,
        "hits": [],
        "doubt": None,
        "marks": [],
        "swells": [],
        "marksAt": 0,
        "writes": 2,
    }

    # A new version or new model with a try left returns to waiting.
    env.fail_model("hits.one", "v2", 1)
    assert person.http.get(song_url).json()["sheet"] == {"state": "waiting", "run": None, "marksAt": 0, "writes": 2}
    assert person.http.get(sheet_url).json()["state"] == "waiting"

    # Once v2 finishes, both endpoints return ready, without ever writing or exposing `heard`.
    env.clock.wait(3600)
    run_id = env.run_model(
        "hits.one",
        "v2",
        make_hits_raw(hits=HITS_V1, doubt="soft", heard={"private": "never-expose", "frames": [1, 2, 3]}),
    )

    use_spy = Mock(wraps=env.nas.database.use)
    monkeypatch.setattr(env.nas.database, "use", use_spy)

    song = env.nas.library.get(song_id)
    assert env.sheets.news(person.id, song) == {"state": "ready", "run": run_id, "marksAt": 0, "writes": 2}
    assert env.sheets.answer(person.id, song) == {
        "state": "ready",
        "run": run_id,
        "hits": HITS_V1,
        "doubt": "soft",
        "marks": [],
        "swells": [],
        "marksAt": 0,
        "writes": 2,
    }
    assert use_spy.call_count == 0

    song_body = person.http.get(song_url).json()
    sheet_body = person.http.get(sheet_url).json()

    assert song_body["sheet"] == {"state": "ready", "run": run_id, "marksAt": 0, "writes": 2}
    assert sheet_body == {
        "state": "ready",
        "run": run_id,
        "hits": HITS_V1,
        "doubt": "soft",
        "marks": [],
        "swells": [],
        "marksAt": 0,
        "writes": 2,
    }
    for payload in (json.dumps(song_body), json.dumps(sheet_body)):
        assert "heard" not in payload
        assert "never-expose" not in payload

    # A completed run with empty hits and doubt="few" is still ready so the app can show the doubtful message.
    env.clock.wait(60)
    empty_run = env.run_model("hits.one", "v3", make_hits_raw(hits=[], doubt="few", heard={"empty": True}))
    assert person.http.get(song_url).json()["sheet"] == {"state": "ready", "run": empty_run, "marksAt": 0, "writes": 2}
    assert person.http.get(sheet_url).json() == {
        "state": "ready",
        "run": empty_run,
        "hits": [],
        "doubt": "few",
        "marks": [],
        "swells": [],
        "marksAt": 0,
        "writes": 2,
    }


def test_new_version_and_new_model_while_old_draft_still_shows(env):
    person = env.join("Max")
    entry_id = person.http.post("/app/v1/songs", json={"link": LINK}).json()["id"]
    song_url = f"/app/v1/songs/{entry_id}"
    sheet_url = f"{song_url}/sheet"
    env.finish_split()

    # Initial draft from hits.one v1.
    run_v1 = env.run_model("hits.one", "v1", make_hits_raw(hits=HITS_V1, doubt=None))
    assert person.http.get(song_url).json()["sheet"] == {"state": "ready", "run": run_v1, "marksAt": 0, "writes": 2}
    assert person.http.get(sheet_url).json()["hits"] == HITS_V1

    # Newer version hits.one v2 is claimed and later fails 3 times: old draft stays visible throughout.
    claimed_v2 = env.sections.claim(SECTIONS_PROTOCOL, {"hits.one": "v2"})
    assert claimed_v2 is not None and (claimed_v2["model"], claimed_v2["version"]) == ("hits.one", "v2")
    assert person.http.get(song_url).json()["sheet"] == {"state": "ready", "run": run_v1, "marksAt": 0, "writes": 2}
    assert person.http.get(sheet_url).json()["run"] == run_v1

    env.sections.failed(claimed_v2["task"], "broken")
    env.clock.wait(3600)
    env.fail_model("hits.one", "v2", 2)
    assert person.http.get(song_url).json()["sheet"] == {"state": "ready", "run": run_v1, "marksAt": 0, "writes": 2}
    assert person.http.get(sheet_url).json()["hits"] == HITS_V1

    # Newer version hits.one v3 succeeds: becomes the shown draft.
    env.clock.wait(60)
    run_v3 = env.run_model("hits.one", "v3", make_hits_raw(hits=HITS_V2, doubt=None))
    assert person.http.get(song_url).json()["sheet"] == {"state": "ready", "run": run_v3, "marksAt": 0, "writes": 2}
    assert person.http.get(sheet_url).json() == {
        "state": "ready",
        "run": run_v3,
        "hits": HITS_V2,
        "doubt": None,
        "marks": [],
        "swells": [],
        "marksAt": 0,
        "writes": 2,
    }

    # Brand new model hits.two v1 is claimed: hits.one v3 stays visible while hits.two runs.
    env.clock.wait(60)
    claimed_two = env.sections.claim(SECTIONS_PROTOCOL, {"hits.two": "v1"})
    assert claimed_two is not None and (claimed_two["model"], claimed_two["version"]) == ("hits.two", "v1")
    assert person.http.get(song_url).json()["sheet"]["run"] == run_v3
    assert person.http.get(sheet_url).json()["hits"] == HITS_V2

    # Once hits.two v1 finishes, it replaces hits.one v3 as the newest hits.* run.
    env.sections.done(claimed_two["task"], make_hits_raw(hits=HITS_OTHER_MODEL, doubt=None), 2.1, "cpu", 410)
    with env.nas.database.read() as db:
        run_two = db.execute("SELECT id FROM section_runs WHERE model = 'hits.two'").fetchone()["id"]
    assert person.http.get(song_url).json()["sheet"] == {"state": "ready", "run": run_two, "marksAt": 0, "writes": 2}
    assert person.http.get(sheet_url).json() == {
        "state": "ready",
        "run": run_two,
        "hits": HITS_OTHER_MODEL,
        "doubt": None,
        "marks": [],
        "swells": [],
        "marksAt": 0,
        "writes": 2,
    }


def test_raw_validation_and_limits(env):
    env.ready_song("Limits Song")
    client = env.worker()
    task = client.post(
        "/worker/sections/claim", json={"protocol": SECTIONS_PROTOCOL, "models": {"hits.one": "v1"}}
    ).json()["task"]
    url = f"/worker/sections/{task}/done"

    def post_raw(raw):
        return client.post(url, json={"raw": raw, "seconds": 1.0, "device": "cpu", "peakMiB": 300})

    bad_payloads = [
        {"segments": []},
        {"changes": [], "fills": []},
        {"format": 1, "hits": [], "doubt": None},
        {"format": 1, "hits": [], "doubt": None, "heard": {}, "extra": 1},
        {"format": 2, "hits": [], "doubt": None, "heard": {}},
        {"format": 0, "hits": [], "doubt": None, "heard": {}},
        {"format": True, "hits": [], "doubt": None, "heard": {}},
        {"format": 1.0, "hits": [], "doubt": None, "heard": {}},
        {"format": "1", "hits": [], "doubt": None, "heard": {}},
        {"format": 1, "hits": [], "doubt": "bars", "heard": {}},
        {"format": 1, "hits": [], "doubt": "", "heard": {}},
        {"format": 1, "hits": [], "doubt": False, "heard": {}},
        {"format": 1, "hits": [], "doubt": None, "heard": []},
        {"format": 1, "hits": [], "doubt": None, "heard": None},
        {"format": 1, "hits": "none", "doubt": None, "heard": {}},
        {"format": 1, "hits": [[1.0, "kick", 0.5]], "doubt": None, "heard": {}},
        {"format": 1, "hits": [[1.0, "kick", 0.5, 0.9, 1]], "doubt": None, "heard": {}},
        {"format": 1, "hits": [{"t": 1.0, "kind": "kick"}], "doubt": None, "heard": {}},
        {"format": 1, "hits": [[-0.001, "kick", 0.5, 0.9]], "doubt": None, "heard": {}},
        {"format": 1, "hits": [[DURATION + 2.01, "kick", 0.5, 0.9]], "doubt": None, "heard": {}},
        {"format": 1, "hits": [[True, "kick", 0.5, 0.9]], "doubt": None, "heard": {}},
        {"format": 1, "hits": [[2.0, "kick", 0.5, 0.9], [1.999, "snare", 0.5, 0.9]], "doubt": None, "heard": {}},
        {"format": 1, "hits": [[1.0, "", 0.5, 0.9]], "doubt": None, "heard": {}},
        {"format": 1, "hits": [[1.0, ".", 0.5, 0.9]], "doubt": None, "heard": {}},
        {"format": 1, "hits": [[1.0, ".kick", 0.5, 0.9]], "doubt": None, "heard": {}},
        {"format": 1, "hits": [[1.0, "kick.", 0.5, 0.9]], "doubt": None, "heard": {}},
        {"format": 1, "hits": [[1.0, "kick..open", 0.5, 0.9]], "doubt": None, "heard": {}},
        {"format": 1, "hits": [[1.0, "a.b.c", 0.5, 0.9]], "doubt": None, "heard": {}},
        {"format": 1, "hits": [[1.0, "Kick", 0.5, 0.9]], "doubt": None, "heard": {}},
        {"format": 1, "hits": [[1.0, "kick_1", 0.5, 0.9]], "doubt": None, "heard": {}},
        {"format": 1, "hits": [[1.0, "a" * 41, 0.5, 0.9]], "doubt": None, "heard": {}},
        {"format": 1, "hits": [[1.0, 123, 0.5, 0.9]], "doubt": None, "heard": {}},
        {"format": 1, "hits": [[1.0, "kick", -0.01, 0.9]], "doubt": None, "heard": {}},
        {"format": 1, "hits": [[1.0, "kick", 1.01, 0.9]], "doubt": None, "heard": {}},
        {"format": 1, "hits": [[1.0, "kick", True, 0.9]], "doubt": None, "heard": {}},
        {"format": 1, "hits": [[1.0, "kick", 0.5, -0.01]], "doubt": None, "heard": {}},
        {"format": 1, "hits": [[1.0, "kick", 0.5, 1.01]], "doubt": None, "heard": {}},
        {"format": 1, "hits": [[1.0, "kick", 0.5, False]], "doubt": None, "heard": {}},
        {"format": 1, "hits": [[1.0, "kick", 0.5, "0.9"]], "doubt": None, "heard": {}},
    ]
    for bad in bad_payloads:
        res = post_raw(bad)
        assert res.status_code == 422, bad

    # Non-finite numbers in hits or heard are rejected.
    for bad_num in ("NaN", "Infinity", "-Infinity"):
        res = client.post(
            url,
            content=f'{{"raw":{{"format":1,"hits":[[{bad_num},"kick",0.5,0.9]],"doubt":null,"heard":{{}}}},"seconds":1,"device":"cpu","peakMiB":1}}',
            headers={"Content-Type": "application/json"},
        )
        assert res.status_code == 422

    # More than 20,000 hits is rejected even when total JSON is under 1 MB.
    too_many_hits = [[0, "k", 0, 0]] * (MAX_HITS + 1)
    assert len(json.dumps(make_hits_raw(hits=too_many_hits, heard={}), separators=(",", ":")).encode()) < 1_000_000
    assert post_raw(make_hits_raw(hits=too_many_hits, heard={})).status_code == 422

    # Heard over 600,000 bytes is rejected even when total JSON is under 1 MB.
    overhead = len('{"d":""}')
    heard_too_big = {"d": "x" * (MAX_HEARD_BYTES - overhead + 1)}
    assert len(json.dumps(heard_too_big, separators=(",", ":")).encode()) == MAX_HEARD_BYTES + 1
    assert post_raw(make_hits_raw(hits=[], heard=heard_too_big)).status_code == 422

    # Total raw over 1,000,000 bytes is rejected even when hits <= 20,000 and heard <= 600,000.
    big_hits = [[round(i * 0.001, 3), "cymbal.crash", 0.55, 0.88] for i in range(15_000)]
    big_heard = {"d": "x" * 550_000}
    assert len(json.dumps(big_heard, separators=(",", ":")).encode()) <= MAX_HEARD_BYTES
    assert len(json.dumps(make_hits_raw(hits=big_hits, heard=big_heard), separators=(",", ":")).encode()) > 1_000_000
    assert post_raw(make_hits_raw(hits=big_hits, heard=big_heard)).status_code == 422

    # Boundary valid payload succeeds: equal times, 0 and 1 endpoints, 40-char kind, max margin time, exact 600 kB heard.
    heard_exact = {"d": "x" * (MAX_HEARD_BYTES - overhead)}
    assert len(json.dumps(heard_exact, separators=(",", ":")).encode()) == MAX_HEARD_BYTES
    boundary_hits = [
        [0, "kick", 0, 0],
        [0.0, "a" * 20 + "." + "b" * 19, 1, 1],
        [12.345, "other.custom", 0.5, 0.75],
        [DURATION + 2.0, "cymbal.ride", 0.99, 0.99],
    ]
    assert post_raw(make_hits_raw(hits=boundary_hits, doubt="few", heard=heard_exact)).status_code == 204

    # Exactly 20,000 hits also succeeds on a fresh version.
    task2 = client.post(
        "/worker/sections/claim", json={"protocol": SECTIONS_PROTOCOL, "models": {"hits.one": "v2"}}
    ).json()["task"]
    exact_hits = [[0, "k", 0, 0]] * MAX_HITS
    assert (
        client.post(
            f"/worker/sections/{task2}/done",
            json={"raw": make_hits_raw(hits=exact_hits, heard={}), "seconds": 1.0, "device": "cpu", "peakMiB": 300},
        ).status_code
        == 204
    )


def test_comparison_leaves_out_hits_models(env):
    owner = env.owner()
    person_id, _ = env.nas.person(owner, "Max")
    song = env.ready_song("Compare Song", "Compare Band", video="aqz-KE-bpKQ")
    song_id = song["id"]

    sf_shown = [
        {"id": "s1", "start": 0.0, "kind": "intro"},
        {"id": "s2", "start": 20.0, "kind": "verse"},
    ]
    ai_shown = [
        {"id": "s1", "start": 0.0, "kind": "intro"},
        {"id": "s2", "start": 24.0, "kind": "verse"},
    ]
    with env.nas.database.use() as db:
        db.execute(
            "INSERT INTO section_songs (song_id, video, title, artist, duration, beats) VALUES (?, ?, ?, ?, ?, ?)",
            (song_id, "aqz-KE-bpKQ", "Compare Song", "Compare Band", DURATION, json.dumps(BEATS)),
        )
        db.execute(
            "INSERT INTO section_runs (id, song_id, model, version, raw, shown, rules, made, seconds, device, peak_mib) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            ("r-sf", song_id, "songformer", "sf-1", json.dumps(RAW_SEGMENTS), json.dumps(sf_shown), RULES, 100.0, 2.0, "cuda", 2000),
        )
        db.execute(
            "INSERT INTO section_runs (id, song_id, model, version, raw, shown, rules, made, seconds, device, peak_mib) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            ("r-ai", song_id, "allinone", "ai-1", json.dumps(RAW_SEGMENTS), json.dumps(ai_shown), RULES, 110.0, 2.0, "cuda", 2000),
        )
        db.execute(
            "INSERT INTO section_lists (person_id, song_id, base, list, checked, changed_at, saved) "
            "VALUES (?, ?, ?, ?, ?, ?, ?)",
            (person_id, song_id, "r-sf", json.dumps(sf_shown), 200.0, 200_000.0, 200.0),
        )

    before = owner.get("/api/sections").json()

    # Add hits runs and exhausted hits tries; the comparison output must stay identical.
    env.run_model("hits.one", "v1", make_hits_raw(hits=HITS_V1))
    env.run_model("hits.two", "v1", make_hits_raw(hits=HITS_V2))
    env.fail_model("hits.three", "v1", 3)

    after = owner.get("/api/sections").json()
    assert after == before
    assert [m["model"] for m in after["models"]] == ["songformer", "allinone"]
    assert "hits." not in json.dumps(after)

    # Also verify score_all directly ignores hits.* RunRows even if passed in memory.
    song_row = SongRow(song_id, "aqz-KE-bpKQ", DURATION, BEATS)
    base_runs = [
        RunRow(song_id, "songformer", "sf-1", RAW_SEGMENTS, shown=sf_shown, rules=RULES, made=100.0),
        RunRow(song_id, "allinone", "ai-1", RAW_SEGMENTS, shown=ai_shown, rules=RULES, made=110.0),
    ]
    hits_runs = [
        RunRow(song_id, "hits.one", "v1", make_hits_raw(hits=HITS_V1), shown=None, rules=None, made=120.0),
        RunRow(song_id, "hits.two", "v1", make_hits_raw(hits=HITS_V2), shown=None, rules=None, made=130.0),
    ]
    lists = [ListRow(person_id, song_id, sf_shown, checked=200.0, changed_at=200_000.0, saved=200.0)]
    live = [LiveSongRow(song_id, "aqz-KE-bpKQ", "ready")]
    assert score_all([song_row], base_runs + hits_runs, lists, live) == score_all([song_row], base_runs, lists, live)


def test_older_worker_never_offering_hits_leaves_sheet_waiting(env):
    person = env.join("Max")
    entry_id = person.http.post("/app/v1/songs", json={"link": LINK}).json()["id"]
    env.finish_split()

    worker = env.worker()
    old_models = {"drums": "1", "songformer": "sf-v1", "allinone": "ai-v1"}
    seen = []
    while True:
        res = worker.post("/worker/sections/claim", json={"protocol": SECTIONS_PROTOCOL, "models": old_models})
        if res.status_code == 204:
            break
        task = res.json()
        seen.append(task["model"])
        raw = RAW_DRUMS if task["model"] == "drums" else RAW_SEGMENTS
        assert worker.post(
            f"/worker/sections/{task['task']}/done",
            json={"raw": raw, "seconds": 1.0, "device": "cpu" if task["model"] == "drums" else "cuda", "peakMiB": 500},
        ).status_code == 204

    assert seen == ["drums", "songformer", "allinone"]
    song_body = person.http.get(f"/app/v1/songs/{entry_id}").json()
    assert song_body["sections"]["state"] == "ready"
    assert song_body["sheet"] == {"state": "waiting", "run": None, "marksAt": 0, "writes": 2}
    assert person.http.get(f"/app/v1/songs/{entry_id}/sheet").json() == {
        "state": "waiting",
        "run": None,
        "hits": [],
        "doubt": None,
        "marks": [],
        "swells": [],
        "marksAt": 0,
        "writes": 2,
    }


def test_song_not_on_persons_list_and_access_control(env):
    max_p, ana_p = env.join("Max"), env.join("Ana")
    max_entry = max_p.http.post("/app/v1/songs", json={"link": LINK}).json()["id"]
    env.finish_split()
    run_id = env.run_model("hits.one", "v1", make_hits_raw(hits=HITS_V1))

    # Ana does not have the song on her list: both Max's entry id and a made-up id look identical (404).
    for target in (max_entry, "f" * 16):
        res = ana_p.http.get(f"/app/v1/songs/{target}/sheet")
        assert (res.status_code, res.json()) == (404, NOT_YOURS)

    # Wrong Cloudflare key or missing/bad pass is refused with 401.
    assert env.app_client(max_p.device_pass, key="wrong").get(f"/app/v1/songs/{max_entry}/sheet").status_code == 401
    assert env.app_client(None).get(f"/app/v1/songs/{max_entry}/sheet").status_code == 401

    # Once Ana adds the same video to her own list, she gets the same draft under her own entry id.
    ana_entry = ana_p.http.post("/app/v1/songs", json={"link": LINK}).json()["id"]
    assert ana_entry != max_entry
    assert ana_p.http.get(f"/app/v1/songs/{ana_entry}").json()["sheet"] == {"state": "ready", "run": run_id, "marksAt": 0, "writes": 2}
    assert ana_p.http.get(f"/app/v1/songs/{ana_entry}/sheet").json() == {
        "state": "ready",
        "run": run_id,
        "hits": HITS_V1,
        "doubt": None,
        "marks": [],
        "swells": [],
        "marksAt": 0,
        "writes": 2,
    }


def test_hits_tasks_and_sheet_reads_never_modify_song_json(env):
    person = env.join("Max")
    entry_id = person.http.post("/app/v1/songs", json={"link": LINK}).json()["id"]
    song_id = env.finish_split()
    song_json = env.nas.library.folder(song_id) / "song.json"
    before_bytes = song_json.read_bytes()
    before_song = env.nas.library.get(song_id)
    worker = env.worker()
    offer = {"protocol": SECTIONS_PROTOCOL, "models": {"hits.one": "v1"}}

    # Full lifecycle: claim, download parts, heartbeat, stop, claim, fail, retry, done, read song & sheet.
    t1 = worker.post("/worker/sections/claim", json=offer).json()["task"]
    assert worker.get(f"/worker/sections/{t1}/parts/drums/0").status_code == 200
    assert worker.post(f"/worker/sections/{t1}/alive").json() == {"stop": False}
    assert worker.post(f"/worker/sections/{t1}/stopped").status_code == 204

    t2 = worker.post("/worker/sections/claim", json=offer).json()["task"]
    assert worker.post(f"/worker/sections/{t2}/failed", json={"reason": "broken"}).status_code == 204
    env.clock.wait(600)

    t3 = worker.post("/worker/sections/claim", json=offer).json()["task"]
    assert worker.post(
        f"/worker/sections/{t3}/done",
        json={"raw": make_hits_raw(hits=HITS_V1), "seconds": 1.5, "device": "cpu", "peakMiB": 320},
    ).status_code == 204

    assert person.http.get(f"/app/v1/songs/{entry_id}").json()["sheet"]["state"] == "ready"
    assert person.http.get(f"/app/v1/songs/{entry_id}/sheet").json()["state"] == "ready"

    assert song_json.read_bytes() == before_bytes
    after_song = env.nas.library.get(song_id)
    assert (after_song["status"], after_song["progress"], after_song["error"]) == (
        before_song["status"],
        before_song["progress"],
        before_song["error"],
    )
