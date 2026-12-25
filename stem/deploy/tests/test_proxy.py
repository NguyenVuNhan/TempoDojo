"""Exercise the DSM boundary with an isolated project and real slot middleware."""

import http.client
import json
import socket
import subprocess
import time
from uuid import uuid4

import pytest

from deploy.tests.test_image import docker, image  # noqa: F401

# Only the disposable containers expose the echo route and a deterministic owner session.
APP = """
import uvicorn
from fastapi import Request
from stemapp.nas.app import build
from stemapp.nas.config import load_config

config = load_config()
app, _, people, *_ = build(config)
if config.slot == "blue":
    person = people.create_owner(people.setup_code(), "Ada", "a-long-password", "127.0.0.1")
    open("/data/session", "w").write(people.open_session(person))

@app.post("/api/echo")
async def echo(request: Request):
    return [config.slot, dict(request.headers), len(await request.body())]

uvicorn.run(app, host=config.host, port=config.port, proxy_headers=False)
"""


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
                            STEMAPP_PORT=str(port), STEMAPP_ADDRESS="https://example.test",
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

    try:
        proxy.bootstrap()
        assert proxy.route() is None and fetch("/")[0] == 503
        assert compose("port", "stem-proxy", "8420") == f"127.0.0.1:{port}"
        compose("run", "--rm", "--no-deps", "stem-blue", "python", "-m", "stemapp.nas.deployment", "migrate")
        for slot in ("blue", "green"):
            compose("up", "--wait", "--wait-timeout", "50", "stem-" + slot)
        proxy.switch("blue", 12)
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
        with pytest.raises(RuntimeError, match="Routed build verification failed"):
            proxy.switch("blue", 99)
        assert proxy.routed()["build"] == 12
        proxy.switch("green", 13)
        compose("rm", "-sf", "stem-green")
        compose("restart", "stem-proxy")
        proxy.switch("blue", 12)
        proxy.close()
        # For about 0.1 s after a reload, Nginx's old worker still takes requests too. `drained` waits for it to end.
        for _ in range(50):
            if fetch("/")[0] == 503:
                break
            time.sleep(.1)
        assert [fetch("/")[0] for _ in range(5)] == [503] * 5
    finally:
        compose("down")
