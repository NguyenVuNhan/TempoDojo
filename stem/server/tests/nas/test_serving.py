"""The service on its two ports, started the way it runs."""

import socket
import urllib.error
import urllib.request

import pytest

from stemapp.nas.__main__ import app_listener, new_app_keys
from stemapp.nas.app import build
from stemapp.nas.config import Config, load_config


def free_port():
    with socket.socket() as taken:
        taken.bind(("127.0.0.1", 0))
        return taken.getsockname()[1]


def test_the_app_port_opens_and_closes(tmp_path):
    config = Config(tmp_path, "http://localhost", app_port=free_port())
    parts = build(config)
    app_key, pass_key = new_app_keys(parts.database)
    assert pass_key == parts.passes.signing_key()
    request = urllib.request.Request(f"http://127.0.0.1:{config.app_port}/app/v1/me", headers={"X-Stem-Key": app_key})
    with app_listener(config, parts.app_api):
        with pytest.raises(urllib.error.HTTPError) as answer:
            urllib.request.urlopen(request, timeout=5)
        assert b"no longer active" in answer.value.read()
    with pytest.raises(urllib.error.URLError):
        urllib.request.urlopen(request, timeout=5)
    parts.database.close()


def test_a_taken_port_stops_the_service(tmp_path):
    with socket.socket() as taken:
        taken.bind(("127.0.0.1", 0))
        taken.listen()
        config = Config(tmp_path, "http://localhost", app_port=taken.getsockname()[1])
        parts = build(config)
        with pytest.raises(SystemExit):
            with app_listener(config, parts.app_api):
                pytest.fail("the service went on without its app port")
        parts.database.close()


def test_the_port_is_a_setting(monkeypatch):
    assert load_config().app_port == 8422
    monkeypatch.setenv("STEMAPP_APP_PORT", "9000")
    assert load_config().app_port == 9000
