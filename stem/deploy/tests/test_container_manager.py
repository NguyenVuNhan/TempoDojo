"""The project for Container Manager, with something that can ask questions in the place of cloudflared."""

import json
import re
import socket
import subprocess
import time
import urllib.error
import urllib.request
from uuid import uuid4

import pytest

from deploy.tests.test_image import ROOT, docker, image  # noqa: F401
from deploy.tests.test_proxy import ASK

FILE = "deploy/nas/compose.yaml"
HIDDEN = ("/", "/api/me", "/worker/claim", "/deploy/report", "/internal/ready", "/internal/requests",
          "/app/v1/../../internal/ready", "/app/v1/%2e%2e/%2e%2e/api/me")
CODE = """
from stemapp.nas.__main__ import new_app_keys
from stemapp.nas.db import Database
from stemapp.nas.passes import Passes
from stemapp.nas.people import People
from pathlib import Path
database = Database(Path("/data/app.db"))
passes = Passes(database)
code = passes.new_code(People(database).add("Max")[0].id)
print(new_app_keys(database)[0], passes.activate(code, "Phone", "192.0.2.1")[1])
"""


def test_example_covers_every_setting():
    needed = set(re.findall(r"\$\{(\w+)", (ROOT / FILE).read_text())) - {"STEM_IMAGE"}
    example = (ROOT / "deploy/nas/.env.example").read_text()
    assert needed == set(re.findall(r"^(?:# )?([A-Z_]+)=", example, re.M))


def test_project_runs_and_the_tunnel_reaches_only_the_app_part(tmp_path, monkeypatch, image):  # noqa: F811
    name = "stem-cm-" + uuid4().hex
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    data = tmp_path / "data"
    data.mkdir()
    data.chmod(0o777)
    number = int(name[-2:], 16)
    repository, _, tag = image.partition(":")
    for key, value in dict(COMPOSE_PROJECT_NAME=name, STEM_IMAGE=repository, STEM_TAG=tag or "latest", STEM_USER="1000:1000",
                           STEM_ADDRESS="https://example.test", STEM_DATA=str(data), TUNNEL_TOKEN="made-up",
                           STEM_PORT=str(port), STEM_NET=f"172.25.{number}", STEM_TUNNEL_NET=f"172.26.{number}").items():
        monkeypatch.setenv(key, value)
    override = tmp_path / "test.yaml"
    override.write_text(json.dumps({"services": {"tunnel": dict(
        image=image, init=True, command=["python", "-c", "import time; time.sleep(600)"])}}))

    def compose(*args):
        return docker("compose", "-f", FILE, "-f", str(override), *args)

    def ask(*paths, server="gate:8422", host="stem", patience=20):
        questions = [(f"http://{server}{path}", host, key, device_pass, patience) for path in paths]
        return json.loads(compose("exec", "-T", "tunnel", "python", "-c", ASK, json.dumps(questions)))

    def ready():
        request = urllib.request.Request(f"http://127.0.0.1:{port}/", headers={"Host": "example.test"})
        for _ in range(100):
            try:
                return urllib.request.urlopen(request, timeout=5).status
            except (urllib.error.URLError, OSError):
                time.sleep(.2)
        pytest.fail(compose("logs", "app"))

    try:
        compose("up", "-d")
        assert ready() == 200
        assert compose("port", "app", "8420") == f"127.0.0.1:{port}"
        key, device_pass = compose("exec", "-T", "app", "python", "-c", CODE).split()

        me, seen, *hidden = ask("/app/v1/me", "/app/v1/nothing", *HIDDEN)
        assert me == [200, '{"name":"Max"}'] and seen[0] == 404
        assert [status for status, _ in hidden] == [404] * len(HIDDEN)
        assert {body[:6] for _, body in hidden} == {"<html>"}  # the gate's own answer, so the app never saw them
        networks = json.loads(docker("inspect", compose("ps", "-q", "app")))[0]["NetworkSettings"]["Networks"]
        assert len(networks) == 1
        address = next(iter(networks.values()))["IPAddress"]
        # Newer versions of Docker let neighbours in at 8420, because it is published. Then the owner's sign-in guards it.
        direct = ("app:8420/", "app:8422/", f"{address}:8422/")
        assert ask(*direct, server="", patience=3) == [[0, ""]] * 3
        assert ask("/", server="gate:8420", patience=3) == [[0, ""]]

        # The way Watchtower brings a new version: the old container goes, and another takes its name and settings.
        before = compose("ps", "-q", "gate")
        compose("up", "-d", "--force-recreate", "--no-deps", "app")
        assert ready() == 200
        for _ in range(30):
            if ask("/app/v1/me")[0][0] == 200:
                break
            time.sleep(.5)
        else:
            pytest.fail("the gate doesn't find the new version")
        assert compose("ps", "-q", "gate") == before
        labelled = docker("ps", "-q", "--no-trunc", "--filter", f"label=com.docker.compose.project={name}",
                          "--filter", "label=com.centurylinklabs.watchtower.enable=true")
        assert labelled == compose("ps", "-q", "app")
    finally:
        compose("down")


@pytest.mark.parametrize("missing", ["STEM_USER", "STEM_ADDRESS", "STEM_DATA", "TUNNEL_TOKEN"])
def test_a_missing_setting_is_named(tmp_path, monkeypatch, image, missing):  # noqa: F811
    for key in ("STEM_USER", "STEM_ADDRESS", "STEM_DATA", "TUNNEL_TOKEN"):
        monkeypatch.setenv(key, "" if key == missing else "x")
    found = subprocess.run(["docker", "compose", "-f", FILE, "config"], cwd=ROOT, capture_output=True, text=True)
    assert found.returncode and f"Set {missing} in .env" in found.stderr
