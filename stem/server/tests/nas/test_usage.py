"""What the owner sees and can do about other people."""

import pytest

VIDEO = "aqz-KE-bpKQ"
HOME = "203.0.113.9"


def row(owner, person):
    return next(row for row in owner.get("/api/people").json() if row["id"] == person)


def test_a_new_person_gets_a_code(nas):
    owner = nas.owner()
    made = owner.post("/api/people", json={"name": " Max "}).json()
    empty = {"off": False, "hasCode": True, "devices": 0, "songs": 0, "plays7": 0, "plays30": 0, "lastUsed": None}
    assert made["person"] == {"id": 2, "name": "Max", "owner": False, **empty}
    assert nas.passes.activate(made["code"], "Phone", HOME)[0].name == "Max"
    rows = owner.get("/api/people").json()
    assert rows[0] == {"id": 1, "name": "Olive", "owner": True, **empty, "hasCode": False}
    assert rows[1]["devices"] == 1
    assert owner.post("/api/people", json={"name": "max"}).status_code == 422
    assert owner.post("/api/people/2/link").status_code == 405


def test_a_new_code_ends_the_old_devices_and_the_owner_can_have_one_too(nas):
    owner = nas.owner()
    person, old = nas.person(owner)
    _, device_pass = nas.passes.activate(old, "Phone", HOME)
    new = owner.post(f"/api/people/{person}/code").json()["code"]
    assert new != old and nas.passes.who(device_pass) is None
    own = owner.post("/api/people/1/code").json()["code"]
    assert nas.passes.activate(own, "Phone", HOME)[0].owner
    assert owner.get("/api/songs").status_code == 200  # still signed in here


def test_switching_off_and_on(nas):
    owner = nas.owner()
    person, code = nas.person(owner)
    _, device_pass = nas.passes.activate(code, "Phone", HOME)
    assert owner.patch(f"/api/people/{person}", json={"off": True}).json()["off"] is True
    assert nas.passes.who(device_pass) is None
    assert owner.patch(f"/api/people/{person}", json={"off": False}).json()["off"] is False
    assert nas.passes.who(device_pass)
    refused = owner.patch("/api/people/1", json={"off": True})
    assert (refused.status_code, refused.json()["detail"]) == (422, "The owner can't be switched off.")


def test_one_person_with_devices_songs_and_plays(nas, clock):
    owner = nas.owner()
    person, code = nas.person(owner)
    nas.passes.activate(code, "Phone", HOME)
    entry = nas.entries.add(person, VIDEO, ("Tune", "Band"))
    nas.library.update(entry["song_id"], status="ready")
    nas.entries.played(person, entry["id"])
    start = clock()
    clock.wait(8 * 86_400)
    nas.entries.played(person, entry["id"])
    detail = owner.get(f"/api/people/{person}").json()
    assert detail["person"] == row(owner, person)
    assert (detail["person"]["songs"], detail["person"]["plays7"], detail["person"]["plays30"]) == (1, 1, 2)
    assert detail["person"]["lastUsed"] == clock()
    assert detail["songs"] == [{
        "id": entry["song_id"], "title": "Tune", "artist": "Band", "added": start, "status": "ready", "plays": 2,
        "lastPlayed": clock(),
    }]
    device = detail["devices"][0]
    assert device == {"id": device["id"], "label": "Phone", "made": start, "lastUsed": start}
    assert owner.delete(f"/api/people/{person}/devices/{device['id']}").status_code == 204
    assert owner.get(f"/api/people/{person}").json()["devices"] == []


def test_removing_someone_keeps_the_split(nas):
    owner = nas.owner()
    person, code = nas.person(owner)
    _, device_pass = nas.passes.activate(code, "Phone", HOME)
    entry = nas.entries.add(person, VIDEO, None)
    assert owner.delete(f"/api/people/{person}").status_code == 204
    assert nas.passes.who(device_pass) is None
    assert nas.library.get(entry["song_id"])
    assert nas.entries.listeners() == {}


@pytest.mark.parametrize(("method", "path", "body"), [
    ("GET", "/api/people/99", None), ("PATCH", "/api/people/99", {"off": True}), ("DELETE", "/api/people/99", None),
    ("POST", "/api/people/99/code", None), ("DELETE", "/api/people/1/devices/99", None),
])
def test_people_and_devices_that_are_gone(nas, method, path, body):
    assert nas.owner().request(method, path, json=body).status_code == 404


def test_splits_with_who_has_them_and_their_size(nas):
    owner = nas.owner()
    entries = [nas.entries.add(nas.person(owner, name)[0], VIDEO, None) for name in ("Max", "Ana")]
    song = entries[0]["song_id"]
    plain = nas.song()["id"]
    small = nas.library.folder(song) / "small/drums"
    small.mkdir(parents=True)
    (small / "0000.m4a").write_bytes(b"x" * 5000)
    nas.library.update(song, status="ready")
    listed = {split["id"]: split for split in owner.get("/api/usage/songs").json()}
    assert set(listed[song]) == {"id", "title", "artist", "status", "people", "bytes"}
    assert listed[song]["people"] == ["Ana", "Max"] and 5000 < listed[song]["bytes"] < 6000
    assert listed[plain]["people"] == [] and listed[plain]["bytes"] > 0
    songs = {song["id"]: song["people"] for song in owner.get("/api/songs").json()["songs"]}
    assert songs == {song: ["Ana", "Max"], plain: []}


def test_deleting_a_split_takes_it_off_every_list(nas):
    owner = nas.owner()
    person, _ = nas.person(owner)
    entry = nas.entries.add(person, VIDEO, None)
    assert owner.delete(f"/api/songs/{entry['song_id']}").status_code == 204
    assert nas.entries.of(person) == []
    assert nas.entries.add(person, VIDEO, None)["song_id"] != entry["song_id"]
