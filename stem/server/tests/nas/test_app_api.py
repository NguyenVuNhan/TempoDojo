import asyncio
import contextlib
import io
import json
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from stemapp.nas import routes_app
from stemapp.nas.entries import Entries
from stemapp.nas.guard import APP_KEY
from stemapp.nas.passes import Passes
from stemapp.nas.people import fingerprint
from stemapp.nas.routes_app import create_app_api
from stemapp.shared import PARTS, PROTOCOL, expected_files

SECRET = "app-secret-key"
LINK = "https://youtu.be/aqz-KE-bpKQ"
NOT_YOURS = {"detail": "This song isn't on your list."}


@pytest.fixture
def api(nas, clock, monkeypatch):
    monkeypatch.setattr(routes_app, "look_up", lambda video: ("Tune", "Band"))
    passes, entries = Passes(nas.database, clock), Entries(nas.database, nas.library, nas.queue, clock)
    nas.queue.on_same, nas.queue.on_named = entries.moved, entries.named
    nas.database.set(APP_KEY, fingerprint(SECRET))
    app = create_app_api(nas.database, nas.library, nas.queue, passes, entries, nas.busy)

    def client(device_pass=None, key=SECRET, caller="203.0.113.9"):
        headers = {"X-Stem-Client": caller}
        if key is not None:
            headers["X-Stem-Key"] = key
        if device_pass is not None:
            headers["Authorization"] = f"Bearer {device_pass}"
        return TestClient(app, base_url="http://stem", headers=headers, raise_server_exceptions=False)

    def join(name):
        person = nas.people.add(name)[0].id
        code = passes.new_code(person)
        answer = client().post("/app/v1/activate", json={"code": code, "label": "Phone"}).json()
        return SimpleNamespace(id=person, code=code, device_pass=answer["pass"], http=client(answer["pass"]))

    def finish(title=None):
        """Plays the PC worker for the song that waits longest."""
        job = nas.queue.claim(PROTOCOL, None)["job"]
        if title:
            nas.queue.downloaded(job, {"title": title, "channel": "", "track": "", "artist": ""})
        files = {path: path.encode() for path in expected_files(300_000)}
        files["beats.json"], files["peaks.json"] = b"[]", json.dumps(dict.fromkeys(PARTS, [])).encode()
        hashes = {path: __import__("hashlib").sha256(data).hexdigest() for path, data in files.items()}
        for path, data in files.items():
            nas.queue.put(job, path, data, hashes[path])
        nas.queue.finish(job, 300_000, hashes)

    return SimpleNamespace(**locals())


def calls(app):
    """Every route there is, with something in each gap, so that a new one can't be forgotten."""
    found = [(method, route.path.format(entry_id="f" * 16, part="drums", name="0000.m4a"))
             for route in app.routes for method in route.methods - {"HEAD"}]
    assert len(found) == 11
    return found


def test_nothing_answers_without_the_right_key(api):
    good = api.join("Max").device_pass
    for method, path in calls(api.app):
        for key in (None, "", "wrong", "é".encode("latin-1")):
            answer = api.client(good, key).request(method, path, json={})
            assert (answer.status_code, answer.json()) == (401, {"detail": "Wrong key."}), (method, path, key)


def test_nothing_answers_before_a_key_is_made(api, nas):
    good = api.join("Max").device_pass
    with nas.database.use() as db:
        db.execute("DELETE FROM meta WHERE key = ?", (APP_KEY,))
    for key in (None, "", SECRET):
        assert api.client(good, key).get("/app/v1/me").status_code == 401


def test_only_activating_works_without_a_pass(api):
    person = api.join("Max")
    api.passes.switch(person.id, True)
    for method, path in calls(api.app):
        if path == "/app/v1/activate":
            continue
        for bad in (None, "", "v1.made.up", person.device_pass):
            answer = api.client(bad).request(method, path, json={})
            assert (answer.status_code, answer.json()) == (401, {"detail": "This device is no longer active."}), path


def test_the_two_ports_have_nothing_in_common(api, nas):
    member, owner = api.join("Max").http, nas.owner()
    paths = {inner.path for route in nas.app.routes
             for inner in (route.original_router.routes if hasattr(route, "original_router") else [route])}
    assert len(paths) > 20
    for path in paths | {"/", "/index.html", "/docs", "/openapi.json"}:
        for method in ("GET", "POST", "DELETE"):
            assert member.request(method, path.replace("{", "").replace("}", "").replace(":path", "")).status_code == 404
    assert owner.get("/app/v1/me").text == "<html>page</html>"  # only the page, as for any unknown address
    assert owner.post("/app/v1/activate", json={}).status_code == 405


def test_from_the_code_to_playing(api, nas, clock):
    api.nas.people.add("Someone else")
    person = api.join("Max")
    assert person.http.get("/app/v1/me").json() == {"name": "Max"}
    song = person.http.post("/app/v1/songs", json={"link": LINK}).json()
    assert song == {
        "id": song["id"], "video": "aqz-KE-bpKQ", "title": "Tune", "artist": "Band", "status": "waiting", "progress": 0,
        "error": None, "worker": "away", "duration": 0, "frames": 0, "pieces": 0, "beats": [], "shift": 0,
        "sections": {"state": "waiting", "run": None, "list": [], "drums": {"changes": [], "fills": []}, "mine": None},
        "sheet": {"state": "waiting", "run": None, "marksAt": 0, "writes": 2},
    }
    url = f"/app/v1/songs/{song['id']}"
    early = person.http.get(f"{url}/drums/0000.m4a")
    assert (early.status_code, early.json()) == (409, {"detail": "This song isn't ready yet."})
    api.finish()
    ready = person.http.get(url).json()
    assert (ready["status"], ready["progress"], ready["worker"]) == ("ready", 100, "ok")
    assert (ready["frames"], ready["pieces"], ready["duration"]) == (300_000, 2, pytest.approx(6.8, abs=0.01))
    piece = person.http.get(f"{url}/drums/0001.m4a")
    assert (piece.status_code, piece.content) == (200, b"small/drums/0001.m4a")
    assert (piece.headers["content-type"], piece.headers["cache-control"]) == ("audio/mp4", "no-store")
    assert person.http.post(f"{url}/used").status_code == 204
    assert api.entries.usage()[person.id]["plays7"] == 1
    assert person.http.delete(url).status_code == 204
    assert person.http.get(url).status_code == 404
    assert len(nas.library.list()) == 1
    assert person.http.post("/app/v1/deactivate").status_code == 204
    assert person.http.get("/app/v1/me").status_code == 401


def test_someone_elses_song_looks_like_none_at_all(api):
    mine, other = api.join("Max"), api.join("Ana")
    song = mine.http.post("/app/v1/songs", json={"link": LINK}).json()["id"]
    api.finish()
    for method, path in calls(api.app):
        if "f" * 16 in path:
            answers = [other.http.request(method, path.replace("f" * 16, id)) for id in (song, "f" * 16)]
            assert [(a.status_code, a.json()) for a in answers] == [(404, NOT_YOURS)] * 2, path
    assert mine.http.get(f"/app/v1/songs/{song}").status_code == 200


def test_a_reused_split_says_nothing_about_who_had_it_first(api, nas):
    first = api.join("Maximilian")
    first.http.post("/app/v1/songs", json={"link": LINK})
    api.finish("Band - Tune")
    split = nas.library.list()[0]["id"]
    nas.library.update(split, title="Private name", artist="Private band", renamed=True)
    second = api.join("Ana")
    song = second.http.post("/app/v1/songs", json={"link": LINK}).json()
    assert (song["status"], song["title"]) == ("ready", "Tune")
    seen = json.dumps([song, second.http.get(f"/app/v1/songs/{song['id']}").json(), second.http.get("/app/v1/me").json()])
    for secret in ("Maximilian", "Private", split, "same"):
        assert secret not in seen


def test_switched_off_in_the_middle_of_a_song(api):
    person = api.join("Max")
    song = person.http.post("/app/v1/songs", json={"link": LINK}).json()["id"]
    api.finish()
    assert person.http.get(f"/app/v1/songs/{song}/drums/0000.m4a").status_code == 200
    api.passes.switch(person.id, True)
    assert person.http.get(f"/app/v1/songs/{song}/drums/0001.m4a").status_code == 401


@pytest.mark.parametrize("path", [
    "drums/0002.m4a", "drums/99999.m4a", "drums/0000.flac", "drums/0000", "parts/0000.m4a", "cowbell/0000.m4a",
    "drums/..%2f0000.m4a", "drums/%2e%2e", "drums/٠٠٠٠.m4a",
])
def test_pieces_that_are_not_there(api, path):
    person = api.join("Max")
    song = person.http.post("/app/v1/songs", json={"link": LINK}).json()["id"]
    api.finish()
    assert person.http.get(f"/app/v1/songs/{song}/{path}").status_code == 404


def test_wrong_codes_and_full_ones(api):
    person = api.join("Max")
    ask = lambda code, **who: api.client(**who).post("/app/v1/activate", json={"code": code, "label": "x"})  # noqa: E731
    assert [ask(person.code).status_code for _ in range(5)] == [200] * 4 + [409]
    assert ask("AAAA-AAAA-AAAA-AAAA").status_code == 403
    for _ in range(4):
        ask("AAAA-AAAA-AAAA-AAAA")
    slow = ask(person.code)
    assert (slow.status_code, int(slow.headers["retry-after"]) > 0) == (429, True)
    assert ask(person.code, caller="198.51.100.7").status_code == 409


@pytest.mark.parametrize("link", ["", "https://example.com/watch?v=aqz-KE-bpKQ", "x" * 2001])
def test_other_links(api, nas, link):
    assert api.join("Max").http.post("/app/v1/songs", json={"link": link}).status_code == 422
    assert nas.library.list() == []


def test_too_many_waiting_and_a_full_disk(api, monkeypatch):
    person = api.join("Max").http
    for number in range(5):
        assert person.post("/app/v1/songs", json={"link": f"https://youtu.be/aqz-KE-bpK{number}"}).status_code == 200
    sixth = person.post("/app/v1/songs", json={"link": LINK})
    assert (sixth.status_code, sixth.json()) == (429, {"detail": "5 songs are already waiting. Add more when one is done."})
    monkeypatch.setattr(routes_app, "has_room", lambda *_: False)
    assert person.post("/app/v1/songs", json={"link": LINK}).status_code == 507


def test_failures_are_told_in_words_that_fit_the_app(api, nas):
    person = api.join("Max").http
    song = person.post("/app/v1/songs", json={"link": LINK}).json()["id"]
    nas.queue.fail(nas.queue.claim(PROTOCOL, None)["job"], "yt_broken")
    failed = person.get(f"/app/v1/songs/{song}").json()
    assert failed["status"] == "failed"
    assert failed["error"] == "The download didn't work. YouTube may have changed something. Try again tomorrow."


def test_large_requests_are_refused(api):
    person = api.join("Max").http
    big = b'{"link": "' + b"x" * 17_000 + b'"}'
    assert person.post("/app/v1/songs", content=big).status_code == 413
    assert person.post("/app/v1/songs", content=iter([big[:9000], big[9000:]])).status_code == 413


def test_answers_never_repeat_what_was_sent(api):
    answer = api.client().post("/app/v1/activate", json={"code": ["my-secret-code"], "label": "x"})
    assert answer.status_code == 422 and "my-secret-code" not in answer.text


def test_a_file_the_owner_added_is_never_listed(api, nas):
    nas.library.add(io.BytesIO(b"x"), "Private.mp3")
    assert api.entries.of(api.join("Max").id) == []


def test_a_split_that_failed_for_being_the_same_says_nothing_about_the_other(api, nas):
    private = nas.song("Private band - Private name.mp3", status="ready", duration=100.0)["id"]
    nas.owner().post("/api/songs/link", json={"link": LINK})
    person = api.join("Max").http
    song = person.post("/app/v1/songs", json={"link": LINK}).json()["id"]
    nas.queue.same(nas.queue.claim(PROTOCOL, None)["job"], private)  # a worker that can't say how far apart they are
    answer = person.get(f"/app/v1/songs/{song}")
    assert (answer.json()["status"], answer.json()["error"]) == ("failed", "This didn't work. Try again.")
    assert "rivate" not in answer.text and "same" not in answer.text
    assert person.post("/app/v1/songs", json={"link": LINK}).json()["status"] == "waiting"


@pytest.mark.parametrize("leaves", [False, True])
def test_an_update_can_see_that_a_piece_is_still_on_its_way(api, nas, leaves):
    person = api.join("Max")
    song = person.http.post("/app/v1/songs", json={"link": LINK}).json()["id"]
    api.finish()
    updater = TestClient(nas.app, base_url="http://localhost", client=("127.0.0.1", 5000))
    running, asked = [], []

    async def receive():
        if asked:
            await asyncio.sleep(60)  # nothing more to say
        asked.append(True)
        return {"type": "http.request", "body": b"", "more_body": False}

    async def send(message):
        running.append(updater.get("/internal/requests").json())
        if leaves and message["type"] == "http.response.body":
            raise OSError("the phone is gone")

    path = f"/app/v1/songs/{song}/drums/0000.m4a"
    headers = [(b"x-stem-key", SECRET.encode()), (b"authorization", f"Bearer {person.device_pass}".encode())]
    scope = {"type": "http", "method": "GET", "path": path, "raw_path": path.encode(), "query_string": b"",
             "root_path": "", "scheme": "http", "http_version": "1.1", "headers": headers}
    with contextlib.suppress(Exception):
        asyncio.run(api.app(scope, receive, send))
    assert len(running) >= 2 and set(running) == {1}
    assert updater.get("/internal/requests").json() == 0


@pytest.mark.parametrize("caller", ["", "unknown", "203.0.113.9, 198.51.100.7"])
def test_a_code_is_not_looked_at_without_a_real_address(api, caller):
    code = api.join("Max").code
    for _ in range(12):
        answer = api.client(caller=caller).post("/app/v1/activate", json={"code": "AAAA-AAAA-AAAA-AAAA"})
        assert (answer.status_code, answer.json()) == (400, {"detail": "The caller's address is missing."})
    assert api.client().post("/app/v1/activate", json={"code": code}).status_code == 200


def test_adding_and_removing_leaves_no_work_behind(api, nas):
    person = api.join("Max").http
    for number in range(10):
        song = person.post("/app/v1/songs", json={"link": f"https://youtu.be/aqz-KE-bp{number:02}"}).json()["id"]
        assert person.delete(f"/app/v1/songs/{song}").status_code == 204
    assert nas.library.list() == []
