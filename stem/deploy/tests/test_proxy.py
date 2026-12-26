"""Exercise the DSM boundary with an isolated project and real slot middleware."""

import http.client
import json
import socket
import subprocess
import time
from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4

import pytest

from deploy.tests.test_image import docker, image  # noqa: F401

# Only the disposable containers expose the echo route and a deterministic owner session.
APP = """
import asyncio
import os

import uvicorn
from fastapi import Request
from fastapi.responses import StreamingResponse
from stemapp.nas.__main__ import app_listener
from stemapp.nas.app import build
from stemapp.nas.config import load_config
from stemapp.nas.guard import APP_KEY
from stemapp.nas.people import fingerprint

config = load_config()
parts = build(config)
app, people = parts.app, parts.people
if config.slot == "blue":
    person = people.create_owner(people.setup_code(), "Ada", "a-long-password", "127.0.0.1")
    open("/data/session", "w").write(people.open_session(person))
    code = parts.passes.new_code(people.add("Max")[0].id)
    open("/data/pass", "w").write(parts.passes.activate(code, "Phone", "192.0.2.1")[1])
    parts.database.set(APP_KEY, fingerprint("app-key"))

@app.post("/api/echo")
async def echo(request: Request):
    return [config.slot, dict(request.headers), len(await request.body())]

@parts.app_api.get("/app/v1/slow")
async def slow():
    async def pieces():
        yield config.slot[0].encode() * 100_000
        while not os.path.exists("/data/go-on"):
            await asyncio.sleep(.1)
        yield config.slot[0].encode() * 100_000
    return StreamingResponse(pieces(), headers={"Content-Length": "200000"})

@parts.app_api.get("/app/v1/seen")
async def seen(request: Request):
    return dict(request.headers)

with app_listener(config, parts.app_api):
    uvicorn.run(app, host=config.host, port=config.port, proxy_headers=False)
"""


ASK = """
import json, sys, urllib.error, urllib.request
from concurrent.futures import ThreadPoolExecutor

def ask(question):
    url, host, key, device_pass, patience = question
    headers = {"Host": host, "X-Stem-Key": key, "Authorization": "Bearer " + device_pass, "X-Real-IP": "192.0.2.1",
               "X-Stem-Client": "192.0.2.7", "Cookie": "a=b"}
    try:
        answer = urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=patience)
    except urllib.error.HTTPError as error:
        answer = error
    except OSError:
        return 0, ""
    return answer.status, answer.read().decode()

with ThreadPoolExecutor() as pool:
    print(json.dumps(list(pool.map(ask, json.loads(sys.argv[1])))))
"""


def _ask(compose, tmp_path, *paths, server="stem-proxy:8422", host="stem", key="app-key", patience=50):
    """What the tunnel gets for each path."""
    device_pass = (tmp_path / "data/pass").read_text()
    questions = [(f"http://{server}{path}", host, key, device_pass, patience) for path in paths]
    return [tuple(answer) for answer in json.loads(
        compose("exec", "-T", "stem-tunnel", "python", "-c", ASK, json.dumps(questions)))]


def _through_the_tunnel(compose, proxy, monkeypatch, tmp_path):
    assert compose("ps", "-aq", "stem-tunnel") == ""  # nothing extra without a token
    token = tmp_path / "token"
    token.write_text("made-up")
    monkeypatch.setenv("STEMAPP_TUNNEL_TOKEN_FILE", str(token))
    # As left behind by a version without the tunnel, whose container then counts as a stranger.
    route = tmp_path / "route/upstream.conf"
    route.write_text("\n".join(route.read_text().splitlines()[:2] + ["geo $inside { default 0; }", ""]))
    proxy._exec("nginx", "-s", "reload")
    proxy.bootstrap()
    running = compose("ps", "-q", "stem-tunnel")
    proxy.bootstrap()
    time.sleep(1)  # until the workers from before the reload are gone
    assert running and compose("ps", "-q", "stem-tunnel") == running

    hidden = ("/", "/api/me", "/worker/claim", "/deploy/report", "/internal/ready", "/internal/requests",
              "/app/v1/../../internal/ready", "/app/v1/%2e%2e/%2e%2e/api/me")
    me, seen, *others = _ask(compose, tmp_path, "/app/v1/me", "/app/v1/seen", *hidden)
    assert me == (200, '{"name":"Max"}')
    assert json.loads(seen[1])["x-stem-client"] == "192.0.2.7"
    assert not {"cookie", "x-real-ip", "x-forwarded-for"} & set(json.loads(seen[1]))
    assert [status for status, _ in others] == [404] * len(hidden)
    assert _ask(compose, tmp_path, "/app/v1/me", key="wrong") == [(401, '{"detail":"Wrong key."}')]
    admin = _ask(compose, tmp_path, *hidden, "/app/v1/me", server="stem-proxy:8420", host="example.test")
    assert {status for status, _ in admin} == {403}
    slot = json.loads(docker("inspect", compose("ps", "-q", "stem-blue")))[0]["NetworkSettings"]["Networks"]
    addresses = [network["IPAddress"] for network in slot.values()]
    assert len(addresses) == 2 and all(addresses)
    direct = [f"{host}:{port}/app/v1/me" for host in ("stem-blue", *addresses) for port in (8420, 8422)]
    assert _ask(compose, tmp_path, *direct, server="", patience=3) == [(0, "")] * 6
    # A slot can't use the tunnel's way in either.
    me = [("http://stem-proxy:8422/app/v1/me", "stem", "app-key", "", 5)]
    answers = json.loads(compose("exec", "-T", "stem-blue", "python", "-c", ASK, json.dumps(me)))
    assert [status for status, _ in answers] == [403]


def _a_piece_during_a_switch(compose, proxy, tmp_path):
    """Green is serving, and blue takes over while a phone loads something slow."""
    with ThreadPoolExecutor() as pool:
        piece = pool.submit(_ask, compose, tmp_path, "/app/v1/slow")
        for _ in range(30):
            if proxy._requests("green") == 1:
                break
            time.sleep(.1)
        else:
            pytest.fail("the piece never started")
        proxy.switch("blue", 12)
        assert not proxy.drained("green")
        (tmp_path / "data/go-on").touch()
        assert piece.result() == [(200, "g" * 200_000)]
    for _ in range(20):
        if proxy.drained("green"):
            break
        time.sleep(.1)
    else:
        pytest.fail("green failed to drain")
    proxy.switch("green", 13)


def test_switch_and_drain(tmp_path, monkeypatch, image):
    from deploy.dsm import proxy

    project = "stem-proxy-" + uuid4().hex
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    for name in ("data", "control", "route"):
        path = tmp_path / name
        path.mkdir()
        path.chmod(0o777)
        monkeypatch.setenv("STEMAPP_" + name.upper(), str(path))
    for name, value in dict(COMPOSE_PROJECT_NAME=project, STEMAPP_NET=f"172.28.{int(project[-2:], 16)}",
                            STEMAPP_TUNNEL_NET=f"172.27.{int(project[-2:], 16)}", STEMAPP_PORT=str(port), STEMAPP_ADDRESS="https://example.test",
                            BLUE_BUILD="12", GREEN_BUILD="13", BLUE_IMAGE=image, GREEN_IMAGE=image).items():
        monkeypatch.setenv(name, value)
    script = tmp_path / "test.py"
    script.write_text(APP)
    override = tmp_path / "test.yaml"
    services = {}
    for slot in ("blue", "green"):
        assets = tmp_path / slot
        assets.mkdir()
        (assets / f"{slot}.js").write_text("012345")
        services["stem-" + slot] = dict(command=["python", "-m", "test"], volumes=[
            f"{script}:/app/test.py:ro", f"{assets}:/app/web/assets:ro"])
    # Stands where cloudflared runs, with something that can ask questions.
    services["stem-tunnel"] = dict(image=image, init=True, entrypoint=[], command=["python", "-c", "import time; time.sleep(600)"])
    monkeypatch.delenv("STEMAPP_TUNNEL_TOKEN_FILE", raising=False)
    override.write_text(json.dumps({"services": services}))

    def compose(*args):
        return docker("compose", "-f", "deploy/compose.yaml", "-f", str(override), "--profile", "*", *args)

    def connection():
        return http.client.HTTPConnection("127.0.0.1", port, timeout=20)

    headers = {"Host": "example.test", "X-Real-IP": "192.0.2.1", "Forwarded": "for=evil",
               "X-Forwarded-For": "evil", "X-Forwarded-Host": "evil", "X-Forwarded-Proto": "http"}

    def fetch(path, **extra):
        client = connection()
        try:
            client.request("GET", path, headers={**headers, **extra})
            response = client.getresponse()
            return response.status, response.headers, response.read()
        finally:
            client.close()

    monkeypatch.setattr(proxy, "_compose", compose)
    try:
        proxy.bootstrap()
        assert proxy.route() is None and fetch("/")[0] == 503
        assert compose("port", "stem-proxy", "8420") == f"127.0.0.1:{port}"
        compose("run", "--rm", "--no-deps", "stem-blue", "python", "-m", "stemapp.nas.deployment", "migrate")
        for slot in ("blue", "green"):
            compose("up", "--wait", "--wait-timeout", "50", "stem-" + slot)
        proxy.switch("blue", 12)
        _through_the_tunnel(compose, proxy, monkeypatch, tmp_path)
        assert fetch("/", Host="evil.test")[0] == 400
        assert fetch("/", **{"X-Real-IP": ""})[0] == 400
        for path in ("/internal/ready", "/internal/requests", "/api/health", "/%69nternal/ready"):
            assert fetch(path)[0] == 404
        assert "no-store" in fetch("/")[1]["Cache-Control"]
        with monkeypatch.context() as patch:
            patch.setattr(proxy, "_include", lambda slot: "broken directive;")
            with pytest.raises(subprocess.CalledProcessError):
                proxy.switch("green", 13)
        assert proxy.route() == "blue" and proxy.routed()["build"] == 12

        headers["Cookie"] = "__Host-session=" + (tmp_path / "data/session").read_text()
        client = connection()
        client.request("POST", "/api/echo", b"a" * 65536, {**headers, "Content-Length": "65537"})
        for _ in range(20):
            if proxy._requests("blue") == 1:
                break
            time.sleep(.1)
        else:
            pytest.fail("upload was buffered")
        proxy.switch("green", 13)
        assert not proxy.drained("blue")
        assert json.loads(fetch("/api/me")[2])["me"]["name"] == "Ada"
        status, _, body = fetch("/assets/blue.js", Range="bytes=2-4")
        assert (status, body) == (206, b"234")
        client.send(b"b")
        slot, received, length = json.loads(client.getresponse().read())
        client.close()
        assert (slot, length) == ("blue", 65537)
        assert received["x-forwarded-for"] == received["x-real-ip"] == "192.0.2.1"
        assert received["x-forwarded-proto"] == "https"
        assert received["host"] == received["x-forwarded-host"] == "example.test"
        assert "forwarded" not in received
        for _ in range(10):
            if proxy.drained("blue"):
                break
            time.sleep(.1)
        else:
            pytest.fail("blue failed to drain")
        assert not proxy.drained("green")
        _a_piece_during_a_switch(compose, proxy, tmp_path)
        with pytest.raises(RuntimeError, match="Routed build verification failed"):
            proxy.switch("blue", 99)
        assert proxy.routed()["build"] == 12
        proxy.switch("green", 13)
        compose("rm", "-sf", "stem-green")
        compose("restart", "stem-proxy")
        proxy.switch("blue", 12)
        monkeypatch.delenv("STEMAPP_TUNNEL_TOKEN_FILE")
        proxy.bootstrap()
        assert compose("ps", "-aq", "stem-tunnel") == ""  # gone with its setting
        proxy.close()
        # For about 0.1 s after a reload, Nginx's old worker still takes requests too. `drained` waits for it to end.
        # The two take turns until then, so one refusal says nothing yet.
        for _ in range(50):
            answers = [fetch("/")[0] for _ in range(5)]
            if answers == [503] * 5:
                break
            time.sleep(.1)
        else:
            pytest.fail(f"still answering after closing: {answers}")
    finally:
        compose("down")


def test_trouble_with_the_tunnel_does_not_stop_the_site(monkeypatch, tmp_path, capsys):
    from deploy.dsm import proxy

    def compose(*args):
        if "stem-tunnel" in args:
            raise subprocess.CalledProcessError(1, "docker", stderr="secret-token")
        return ""

    monkeypatch.setenv("STEMAPP_ROUTE", str(tmp_path))
    monkeypatch.setenv("STEMAPP_ADDRESS", "https://example.test")
    monkeypatch.setenv("STEMAPP_TUNNEL_TOKEN_FILE", "/nowhere")
    monkeypatch.setattr(proxy, "_compose", compose)
    monkeypatch.setattr(proxy, "_live", lambda: "blue")
    proxy.bootstrap()
    assert capsys.readouterr().out == "The tunnel to Cloudflare could not be started.\n"


@pytest.mark.parametrize("slot", ["blue", "closed"])
def test_a_changed_setting_reaches_the_route_without_an_update(monkeypatch, tmp_path, slot):
    from deploy.dsm import proxy

    done = []
    monkeypatch.setenv("STEMAPP_ROUTE", str(tmp_path))
    monkeypatch.setenv("STEMAPP_ADDRESS", "https://example.test")
    monkeypatch.delenv("STEMAPP_TUNNEL_TOKEN_FILE", raising=False)
    monkeypatch.setattr(proxy, "_compose", lambda *args: done.append(args) or slot)
    route = tmp_path / "upstream.conf"
    reloads = lambda: sum("reload" in args for args in done)  # noqa: E731
    route.write_text(proxy._include(slot))
    proxy.bootstrap()
    assert reloads() == 0
    monkeypatch.setenv("STEMAPP_TUNNEL_NET", "172.30.99")
    proxy.bootstrap()
    assert "172.30.99.0/24 2;" in route.read_text() and route.read_text() == proxy._include(slot)
    assert reloads() == 1
