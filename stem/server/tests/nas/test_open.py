"""With sign-in turned off, for an app that only opens at home."""

import dataclasses
import socket

import pytest
from fastapi.testclient import TestClient

from conftest import ADDRESS, PROXY
from stemapp.nas.app import build
from stemapp.nas.config import Config, load_config

# Python counts the addresses reserved for examples as private, so these are real ones.
HOME, STREET, STRANGER = "192.168.1.20", "8.8.4.4", "9.9.9.9"
AWAY = {"detail": "This only opens at home."}


@pytest.fixture
def home(tmp_path, monkeypatch):
    """The app at an address that leads to STREET, the way some routers show people inside."""
    monkeypatch.setattr(socket, "getaddrinfo", lambda *_: [(0, 0, 0, "", (STREET, 443))])
    parts = build(Config(tmp_path, ADDRESS, proxy=PROXY, sign_in=False))

    def visit(caller=HOME, peer=PROXY, origin=ADDRESS):
        headers = {**({"X-Real-IP": caller} if caller is not None else {}), **({"Origin": origin} if origin else {})}
        return TestClient(parts.app, base_url=ADDRESS, headers=headers, client=(peer, 5000), raise_server_exceptions=False)

    visit.parts = parts
    yield visit
    parts.database.close()


@pytest.mark.parametrize("caller", [HOME, STREET])
def test_everyone_at_home_is_the_owner(home, caller):
    visitor = home(caller)
    assert visitor.get("/api/me").json() == {"me": {"name": "Owner", "owner": True, "open": True}, "needsSetup": False}
    assert visitor.get("/api/songs").status_code == 200
    assert visitor.post("/api/people", json={"name": "Max"}).json()["code"]


@pytest.mark.parametrize("caller", [STRANGER, "", "unknown", None, "2620:fe::9"])
def test_nobody_else_gets_anything(home, caller):
    visitor = home(caller)
    for method, path in (("GET", "/api/me"), ("GET", "/api/songs"), ("GET", "/api/people"), ("POST", "/api/people"),
                         ("POST", "/api/setup"), ("POST", "/api/sign-in"), ("DELETE", "/api/songs/0123456789ab")):
        answer = visitor.request(method, path, json={"name": "Max"})
        assert (answer.status_code, answer.json()) == (403, AWAY), path


def test_a_neighbour_that_goes_around_the_proxy_is_refused(home):
    for peer in (HOME, "172.30.0.7"):
        assert home(HOME, peer=peer).get("/api/songs").status_code == 403


@pytest.mark.parametrize("origin", ["https://evil.example", "null", None])
def test_other_sites_cannot_act_for_someone_at_home(home, origin):
    assert home(origin=origin).post("/api/people", json={"name": "Max"}).status_code == 403
    assert [p["name"] for p in home().get("/api/people").json()] == ["Owner"]


def test_the_worker_still_needs_its_key(home):
    assert home().post("/worker/claim", json={}).status_code == 401


def test_the_street_address_is_asked_for_again_soon_after_it_failed(home, monkeypatch, clock):
    monkeypatch.setattr("stemapp.nas.guard.time.monotonic", clock)

    def broken(*_):
        raise OSError

    working = socket.getaddrinfo
    monkeypatch.setattr(socket, "getaddrinfo", broken)
    assert home(STREET).get("/api/me").status_code == 403
    monkeypatch.setattr(socket, "getaddrinfo", working)
    clock.wait(11)
    assert home(STREET).get("/api/me").status_code == 200


def test_starting_again_keeps_the_owner_and_a_taken_name_is_no_problem(tmp_path):
    first = build(Config(tmp_path, ADDRESS))
    first.people.add("Owner")
    first.database.close()
    for _ in range(2):
        parts = build(Config(tmp_path, ADDRESS, sign_in=False))
        assert [(p["name"], p["owner"]) for p in parts.people.everyone()] == [("Owner 2", True), ("Owner", False)]
        parts.database.close()


def test_an_owner_who_was_there_before_stays(nas, monkeypatch):
    nas.owner()
    parts = build(dataclasses.replace(nas.config, sign_in=False))
    client = TestClient(parts.app, base_url=ADDRESS, headers={"X-Real-IP": HOME}, client=(PROXY, 5000))
    assert client.get("/api/me").json()["me"]["name"] == "Olive"
    parts.database.close()


@pytest.mark.parametrize("value, wanted", [(None, True), ("on", True), ("", True), ("false", True), ("off", False), (" OFF ", False)])
def test_only_the_word_off_turns_it_off(monkeypatch, value, wanted):
    if value is None:
        monkeypatch.delenv("STEMAPP_SIGN_IN", raising=False)
    else:
        monkeypatch.setenv("STEMAPP_SIGN_IN", value)
    assert load_config().sign_in is wanted
