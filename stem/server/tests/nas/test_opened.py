import errno
import logging
import sqlite3
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from conftest import ADDRESS, PASSWORD, PROXY
from stemapp.nas.app import create_app
from stemapp.nas.settings import Settings


@pytest.fixture
def app_with_clock(nas, clock):
    settings = Settings(nas.database, clock)
    app = create_app(nas.config, nas.database, nas.library, nas.people, settings, nas.queue)

    def browser(caller="203.0.113.9", peer=PROXY):
        headers = {"X-Real-IP": caller, "Origin": ADDRESS}
        return TestClient(app, base_url=ADDRESS, headers=headers, client=(peer, 5000), raise_server_exceptions=False)

    def owner():
        client = browser()
        body = {"code": nas.people.setup_code(), "name": "Olive", "password": PASSWORD}
        assert client.post("/api/setup", json=body).status_code == 200
        return client

    def member(by, name="Max"):
        link = by.post("/api/people", json={"name": name}).json()["link"]
        client = browser()
        body = {"secret": link.rsplit("/", 1)[1], "password": PASSWORD}
        assert client.post("/api/join", json=body).status_code == 200
        return client

    return SimpleNamespace(
        settings=settings,
        database=nas.database,
        library=nas.library,
        clock=clock,
        owner=owner,
        member=member,
        song=nas.song,
    )


def _opened_at(client, song_id):
    songs = client.get("/api/songs").json()["songs"]
    return next(song for song in songs if song["id"] == song_id)["openedAt"]


def test_opened_at_is_per_person_and_null_until_that_person_opens(app_with_clock):
    owner = app_with_clock.owner()
    member = app_with_clock.member(owner)
    song = app_with_clock.song(status="ready")["id"]

    assert _opened_at(owner, song) is None
    assert _opened_at(member, song) is None

    first = app_with_clock.clock()
    assert owner.get(f"/api/songs/{song}").status_code == 200
    assert _opened_at(owner, song) == first
    assert _opened_at(member, song) is None
    assert "openedAt" not in app_with_clock.library.get(song)

    app_with_clock.clock.wait(30)
    second = app_with_clock.clock()
    assert member.get(f"/api/songs/{song}").status_code == 200
    assert _opened_at(owner, song) == first
    assert _opened_at(member, song) == second


def test_newest_open_wins(app_with_clock):
    owner = app_with_clock.owner()
    song = app_with_clock.song(status="ready")["id"]

    first = app_with_clock.clock()
    assert owner.get(f"/api/songs/{song}").status_code == 200
    assert _opened_at(owner, song) == first

    app_with_clock.clock.wait(120)
    latest = app_with_clock.clock()
    assert owner.get(f"/api/songs/{song}").status_code == 200
    assert _opened_at(owner, song) == latest


def test_not_ready_or_missing_song_is_not_recorded(app_with_clock):
    owner = app_with_clock.owner()
    song = app_with_clock.song(status="waiting")["id"]

    assert owner.get(f"/api/songs/{song}").status_code == 409
    assert _opened_at(owner, song) is None
    assert owner.get("/api/songs/000000000000").status_code == 404
    with app_with_clock.database.read() as db:
        assert db.execute("SELECT count(*) FROM opened").fetchone()[0] == 0


def test_opened_rows_are_removed_with_the_song(app_with_clock):
    owner = app_with_clock.owner()
    member = app_with_clock.member(owner)
    song = app_with_clock.song(status="ready")["id"]

    assert owner.get(f"/api/songs/{song}").status_code == 200
    assert member.get(f"/api/songs/{song}").status_code == 200
    with app_with_clock.database.read() as db:
        assert db.execute("SELECT count(*) FROM opened WHERE song_id = ?", (song,)).fetchone()[0] == 2

    assert owner.delete(f"/api/songs/{song}").status_code == 204
    with app_with_clock.database.read() as db:
        assert db.execute("SELECT count(*) FROM opened WHERE song_id = ?", (song,)).fetchone()[0] == 0


@pytest.mark.parametrize(
    "error",
    [sqlite3.OperationalError("database or disk is full"), OSError(errno.ENOSPC, "No space left on device")],
)
def test_write_failure_is_logged_and_still_opens_song(app_with_clock, monkeypatch, caplog, error):
    owner = app_with_clock.owner()
    song = app_with_clock.song(status="ready")["id"]

    def fail(*_args):
        raise error

    monkeypatch.setattr(app_with_clock.settings, "opened_now", fail)
    with caplog.at_level(logging.ERROR, logger="stemapp.nas.routes_songs"):
        answer = owner.get(f"/api/songs/{song}")

    assert answer.status_code == 200
    assert answer.json()["song"]["id"] == song
    assert any(record.levelno >= logging.ERROR and record.exc_info for record in caplog.records)


def test_renaming_keeps_when_it_was_opened(app_with_clock):
    owner = app_with_clock.owner()
    song = app_with_clock.song(status="ready")["id"]
    owner.get(f"/api/songs/{song}")
    renamed = owner.patch(f"/api/songs/{song}", json={"title": "New"}).json()
    assert renamed["openedAt"] == app_with_clock.clock()
