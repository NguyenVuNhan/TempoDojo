"""Who can reach what."""

import re

import pytest
from fastapi.testclient import TestClient

from conftest import ADDRESS, KEY, PASSWORD, PROXY
from stemapp.nas.guard import OPEN
from stemapp.shared import PROTOCOL

SONG = "0123456789ab"
WORKER = {"Authorization": f"Bearer {KEY}"}


def routes(app):
    plain = [r for r in app.routes if hasattr(r, "methods")]
    nested = [r for r in app.routes if not hasattr(r, "methods")]
    for route in plain + [inner for router in nested for inner in router.original_router.routes]:
        for method in route.methods - {"HEAD"}:
            path = re.sub(r"\{song_id\}", SONG, route.path)
            path = re.sub(r"\{person_id\}", "1", path)
            yield method, re.sub(r"\{[^}]+\}", "x", path)


def test_strangers_reach_only_the_listed_routes(nas):
    nas.song()
    found = list(routes(nas.app))
    assert len(found) > 20
    reachable = set()
    for method, path in found:
        status = nas.browser().request(method, path).status_code
        if status != 401:
            reachable.add((method, path))
    assert reachable == OPEN | {("GET", "/x")}  # /x is the web page


def test_people_with_a_password_from_before_codes_are_shut_out(nas):
    owner = nas.owner()
    max_, secret = nas.people.add("Max")
    assert nas.browser().post("/api/join/check", json={"secret": secret}).status_code == 404
    assert nas.browser().post("/api/join", json={"secret": secret, "password": PASSWORD}).status_code == 422
    nas.people.join(secret, PASSWORD)
    wrong = nas.browser().post("/api/sign-in", json={"name": "Max", "password": PASSWORD})
    assert (wrong.status_code, wrong.json()["detail"]) == (403, "That name and password don't match.")
    assert "set-cookie" not in wrong.headers
    old = nas.browser()
    old.cookies.set("__Host-session", nas.people.open_session(max_), domain="songs.example.me", path="/")
    assert old.get("/api/me").json()["me"] is None
    for method, path in routes(nas.app):
        if (method, path) not in OPEN and path.startswith("/api/"):
            assert old.request(method, path).status_code == 401, path
    assert owner.get("/api/songs").status_code == 200


def test_the_worker_key_opens_only_worker_routes_and_a_sign_in_never_does(nas):
    stranger = nas.browser()
    for key in ("", "Bearer ", "Bearer wrong", KEY, f"Basic {KEY}"):
        assert stranger.post("/worker/claim", json={"protocol": PROTOCOL}, headers={"Authorization": key}).status_code == 401
    assert nas.owner().post("/worker/claim", json={"protocol": PROTOCOL}).status_code == 401
    assert stranger.post("/worker/claim", json={"protocol": PROTOCOL}, headers=WORKER).status_code == 204
    assert stranger.get("/api/songs", headers=WORKER).status_code == 401


def test_set_up_sign_out_and_sign_in(nas):
    browser = nas.browser()
    assert browser.get("/api/me").json() == {"me": None, "needsSetup": True}
    owner = nas.owner()
    assert owner.get("/api/me").json() == {"me": {"name": "Olive", "owner": True}, "needsSetup": False}
    owner.post("/api/sign-out")
    assert owner.get("/api/songs").status_code == 401
    wrong = owner.post("/api/sign-in", json={"name": "olive", "password": "not the password"})
    assert (wrong.status_code, wrong.json()["detail"]) == (403, "That name and password don't match.")
    right = owner.post("/api/sign-in", json={"name": "olive", "password": PASSWORD})
    cookie = right.headers["set-cookie"].lower()
    assert cookie.startswith("__host-session=")
    for flag in ("httponly", "secure", "samesite=lax", "path=/"):
        assert flag in cookie
    assert "domain" not in cookie
    assert owner.get("/api/songs").status_code == 200


def test_the_owner_can_choose_a_new_password_with_a_link(nas):
    owner = nas.owner()
    secret = nas.people.new_link(1)  # python -m stemapp.nas owner-link
    assert owner.get("/api/songs").status_code == 401
    browser = nas.browser()
    assert browser.post("/api/join/check", json={"secret": secret}).json() == {"name": "Olive"}
    assert browser.post("/api/join/check", json={"secret": "x"}).status_code == 404
    assert browser.post("/api/join", json={"secret": secret, "password": "another password"}).status_code == 200
    assert browser.get("/api/songs").status_code == 200


def test_too_many_tries_says_how_long_to_wait(nas):
    nas.owner()
    guesser = nas.browser("198.51.100.7")
    codes = [guesser.post("/api/sign-in", json={"name": "olive", "password": "x"}).status_code for _ in range(6)]
    assert codes == [403] * 5 + [429]
    assert guesser.post("/api/sign-in", json={"name": "olive", "password": "x"}).headers["retry-after"] == "1"
    assert nas.browser("198.51.100.8").post("/api/sign-in", json={"name": "olive", "password": PASSWORD}).is_success


def test_a_stranger_cannot_pretend_to_be_another_address(nas):
    nas.owner()
    guesser = nas.browser("1.1.1.1", peer="203.0.113.50")  # not through the proxy
    for i in range(6):
        answer = guesser.post(
            "/api/sign-in", json={"name": "olive", "password": "x"}, headers={"X-Real-IP": f"9.9.9.{i}"}
        )
    assert answer.status_code == 429


@pytest.mark.parametrize("host", ["evil.com", "songs.example.me.evil.com", "192.168.1.5:5000", ""])
def test_other_addresses_are_refused(nas, host):
    assert nas.browser().get("/", headers={"Host": host}).status_code == 400


def test_other_sites_cannot_make_changes(nas):
    owner = nas.owner()
    song = nas.song()["id"]
    for origin in ("https://evil.com", "null", "http://songs.example.me", "http://localhost:8420"):
        assert owner.delete(f"/api/songs/{song}", headers={"Origin": origin}).status_code == 403
        assert owner.post("/api/sign-out", headers={"Origin": origin}).status_code == 403
    assert owner.delete(f"/api/songs/{song}").status_code == 204


def test_local_development_works(nas):
    client = TestClient(nas.app, base_url="http://localhost:8420", client=("127.0.0.1", 1))
    body = {"code": nas.people.setup_code(), "name": "Olive", "password": PASSWORD}
    assert client.post("/api/setup", json=body, headers={"Origin": "http://localhost:8420"}).status_code == 200


def test_answers_carry_safety_headers_and_never_echo_input(nas):
    answer = nas.browser().post("/api/sign-in", json={"name": "x", "password": {"secret": "hunter2hunter2"}})
    assert answer.status_code == 422
    assert "hunter2" not in answer.text
    page = nas.browser().get("/")
    assert "frame-ancestors 'none'" in page.headers["content-security-policy"]
    assert page.headers["x-content-type-options"] == "nosniff"
    assert nas.browser().get("/api/me").headers["cache-control"] == "no-store"


def test_the_web_page_and_nothing_beside_it(nas):
    (nas.config.data_dir / "secret.txt").write_text("secret")
    stranger = nas.browser()
    assert stranger.get("/").text == "<html>page</html>"
    assert stranger.get("/any/route").text == "<html>page</html>"
    assert "immutable" in stranger.get("/assets/app-1.js").headers["cache-control"]
    for path in ("/../data/secret.txt", "/..%2fdata%2fsecret.txt", "/%2e%2e/data/app.db", "/assets/..%5c..%5cdata%5csecret.txt"):
        assert "secret" not in stranger.get(path).text
    assert stranger.post("/").status_code == 405


@pytest.mark.parametrize(
    ("caller", "near"),
    [("192.168.1.20", True), ("10.0.0.4", True), ("203.0.113.9", False), ("198.51.100.1", True), ("", False), ("junk", False)],
)
def test_near_means_the_studio(nas, monkeypatch, caller, near):
    monkeypatch.setattr(
        "stemapp.nas.guard.socket.getaddrinfo", lambda *a, **k: [(0, 0, 0, "", ("198.51.100.1", 443))]
    )
    monkeypatch.setattr("stemapp.nas.guard._is_private", lambda a: a.startswith(("192.168.", "10.")))
    owner = nas.owner()
    song = nas.song(status="ready")["id"]
    assert owner.get(f"/api/songs/{song}", headers={"X-Real-IP": caller}).json()["near"] is near


def test_near_is_not_guessed_when_the_proxy_is_missing(nas):
    owner = nas.owner()
    song = nas.song(status="ready")["id"]
    direct = nas.browser(peer="172.30.0.9")
    direct.cookies = owner.cookies
    assert direct.get(f"/api/songs/{song}").json()["near"] is False


def test_a_device_that_signed_in_before_is_remembered(nas):
    owner = nas.owner()
    cookies = owner.post("/api/sign-in", json={"name": "olive", "password": PASSWORD}).headers.get_list("set-cookie")
    device = next(c for c in cookies if c.startswith("__Host-device="))
    assert "HttpOnly" in device and "Secure" in device
    for i in range(25):
        nas.clock.wait(31)
        nas.browser(f"198.51.100.{i}").post("/api/sign-in", json={"name": "olive", "password": "x"})
    body = {"name": "olive", "password": PASSWORD}
    assert nas.browser("8.8.8.8").post("/api/sign-in", json=body).status_code == 429
    owner.post("/api/sign-out")
    assert owner.post("/api/sign-in", json=body, headers={"X-Real-IP": "9.9.9.9"}).status_code == 200
