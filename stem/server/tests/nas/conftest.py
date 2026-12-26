import io
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from stemapp.nas.app import create_app
from stemapp.nas.config import Config
from stemapp.nas.db import Database
from stemapp.nas.entries import Entries
from stemapp.nas.guard import WORKER_KEY, Busy
from stemapp.nas.library import Library
from stemapp.nas.passes import Passes
from stemapp.nas.people import People, fingerprint
from stemapp.nas.queue import Queue
from stemapp.nas.settings import Settings

ADDRESS = "https://songs.example.me"
PROXY = "172.30.0.1"
KEY = "worker-secret-key"
PASSWORD = "correct horse"


class Clock:
    def __init__(self):
        self.time = 1_800_000_000.0

    def __call__(self):
        return self.time

    def wait(self, seconds):
        self.time += seconds


@pytest.fixture
def clock():
    return Clock()


@pytest.fixture(autouse=True)
def quick_hashing(request, monkeypatch):
    """The real hash is slow on purpose; tests marked real_hash use it."""
    if "real_hash" not in request.keywords:
        import hashlib

        monkeypatch.setattr("stemapp.nas.people._scrypt", lambda p, s: hashlib.sha512(s + p.encode()).digest())


@pytest.fixture
def nas(tmp_path, clock):
    web = tmp_path / "web"
    (web / "assets").mkdir(parents=True)
    (web / "index.html").write_text("<html>page</html>")
    (web / "assets" / "app-1.js").write_text("ok")
    config = Config(tmp_path / "data", ADDRESS, proxy=PROXY, web_dir=web)
    database = Database(config.data_dir / "app.db")
    library = Library(config.data_dir)
    people = People(database, clock)
    queue = Queue(database, library, clock)
    settings = Settings(database)
    database.set(WORKER_KEY, fingerprint(KEY))
    passes, entries = Passes(database, clock), Entries(database, library, queue, clock)
    busy = Busy()
    app = create_app(config, database, library, people, settings, queue, passes, entries, busy)

    def browser(caller="203.0.113.9", peer=PROXY):
        headers = {"X-Real-IP": caller, "Origin": ADDRESS}
        return TestClient(app, base_url=ADDRESS, headers=headers, client=(peer, 5000), raise_server_exceptions=False)

    def owner():
        client = browser()
        body = {"code": people.setup_code(), "name": "Olive", "password": PASSWORD}
        assert client.post("/api/setup", json=body).status_code == 200
        return client

    def person(by, name="Max"):
        made = by.post("/api/people", json={"name": name}).json()
        return made["person"]["id"], made["code"]

    def song(name="Band - Track.mp3", **fields):
        made = library.add(io.BytesIO(b"audio"), name)
        return library.update(made["id"], **fields) if fields else made

    yield SimpleNamespace(**locals())
    database.close()
