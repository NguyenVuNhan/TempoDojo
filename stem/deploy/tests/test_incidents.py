"""Follows failures from both machines to what DSM puts in the email."""

import json
import sys
import threading
from contextlib import closing
from dataclasses import replace
from http.server import BaseHTTPRequestHandler, HTTPServer
from io import BytesIO

import pytest
from fastapi.testclient import TestClient

from deploy import download, incidents
from deploy.dsm import state, update
from deploy.tests.test_reconcile import NEXT, host  # noqa: F401
from deploy.windows import launcher as win
from stemapp.nas.__main__ import new_worker_key
from stemapp.nas.app import build
from stemapp.nas.config import Config
from stemapp.nas.db import NEWEST_SCHEMA
from stemapp.nas.guard import REPORT_KEY
from stemapp.shared import PROTOCOL

GOOD = dict(id="0" * 20 + "-0123abcd", host="pc", build=12, phase="check", cause="Broken", rollback="restored")


@pytest.fixture
def nas(tmp_path):
    parts = build(Config(tmp_path / "DATA", "http://localhost"))
    with closing(parts.database):
        client = TestClient(parts.app, base_url="http://localhost")
        client.parts = parts
        client.key = new_worker_key(parts.database, REPORT_KEY)
        client.report = lambda record, key=None: client.post(
            "/deploy/incidents", json=record, headers={"Authorization": f"Bearer {key or client.key}"})
        yield client


def test_only_the_reporting_key_reports_and_it_opens_nothing_else(nas):
    worker = new_worker_key(nas.parts.database)
    for wrong in ("wrong", worker):
        assert nas.report(GOOD, wrong).status_code == 401
    assert nas.post("/deploy/incidents", json=GOOD).status_code == 401
    ask = dict(json={"protocol": PROTOCOL, "have": None})
    assert nas.post("/worker/claim", headers={"Authorization": f"Bearer {nas.key}"}, **ask).status_code == 401
    assert not (nas.parts.queue._library.root / "incidents").exists()


def test_new_reporting_key_leaves_the_job_alone(nas):
    worker = {"Authorization": f"Bearer {new_worker_key(nas.parts.database)}"}
    nas.parts.queue._library.add(BytesIO(b"song"), "song.mp3")
    job = nas.post("/worker/claim", headers=worker, json={"protocol": PROTOCOL, "have": None}).json()["job"]
    old, nas.key = nas.key, new_worker_key(nas.parts.database, REPORT_KEY)
    assert nas.report(GOOD, old).status_code == 401 and nas.report(GOOD).status_code == 204
    assert nas.post(f"/worker/jobs/{job}/progress", headers=worker, json={"progress": 5}).status_code == 204


@pytest.mark.parametrize("changes", [
    dict(host="nas"), dict(id="../../app"), dict(phase="a b"), dict(cause="x" * 201), dict(build=-1),
    dict(rollback="maybe"), dict(more=1),
])
def test_bounded_reports_only(nas, changes):
    assert nas.report(GOOD | changes).status_code == 422
    assert nas.report(GOOD | {"cause": "x" * 20_000}).status_code == 413


def test_reports_are_limited(nas, monkeypatch):
    from stemapp.nas import routes_deploy

    monkeypatch.setattr(routes_deploy, "MOST_AN_HOUR", 2)
    assert [nas.report(GOOD).status_code for _ in range(3)] == [204, 204, 429]


@pytest.mark.parametrize("text", [
    "token=abc123secret", "Authorization: Bearer abc123secret", "https://user:abc123secret@host/",
    "ghp_abc123secret", "github_pat_abc123secret", "https://cdn/file?sig=abc123secret", "abc123secret" * 5,
])
def test_no_credentials_in_reports(text):
    assert "abc123secret" not in incidents.clean(f"Failed\n{text}\x1b[0m") and "\n" not in incidents.clean(text)


def test_once_until_resolved(tmp_path):
    def report(after=1):
        book = incidents.Book(tmp_path / "book.json")
        result = book.report("pc", 12, "check", "Broken", "restored", after)
        book.save()
        return bool(result)

    assert [report(), report()] == [True, False]
    book = incidents.Book(tmp_path / "book.json")
    assert not book.resolve("nas") and book.resolve("pc") and not book.resolve("pc")
    book.save()
    assert [report(3) for _ in range(4)] == [False, False, True, False]


def test_nas_update_is_silent_until_something_fails(host, capsys, monkeypatch):  # noqa: F811
    host.poll = update.run
    assert [host.poll(), host.poll()] == [0, 0]
    assert capsys.readouterr().out == ""
    host.release, host.failures = NEXT, {"green"}
    assert host.poll() == 1
    told = capsys.readouterr().out
    assert told == "NAS: build 13 failed during switch. reload failed. Rollback: restored.\n"
    assert host.route == "blue"
    assert [host.poll(), host.poll()] == [0, 0]
    assert host.poll(13) == 1, "an explicit retry that fails is news"
    assert "reload failed" in (host.root / "update.log").read_text()
    capsys.readouterr()

    def away(_):
        raise download.Unavailable("Private release download failed")

    monkeypatch.setattr(update.download, "latest", away)
    assert [host.poll() for _ in range(update.PATIENCE + 2)] == [0] * (update.PATIENCE - 1) + [1, 0, 0]
    assert "Private release download failed" in capsys.readouterr().out


def test_low_memory_is_reported_once(host, capsys):  # noqa: F811
    host.ram = 10
    assert [update.run(), update.run()] == [1, 0]
    assert "build 12 failed during preflight. Insufficient memory" in capsys.readouterr().out


def test_second_poll_leaves_the_first_alone(host, capsys):  # noqa: F811
    with state.lock(host.root, "poll.lock"):
        assert update.run() == 0
        assert capsys.readouterr().out == ""
        assert update.run(12) == 1


def test_untrusted_files_are_ignored(tmp_path):
    folder = tmp_path / "incidents"
    folder.mkdir()
    for index, text in enumerate(("{", "[]", '"pc"', json.dumps(GOOD | {"build": "12"}), "[" * 4000, "x" * 9000,
                                  json.dumps(GOOD | {"phase": "a\nb"}), json.dumps(GOOD | {"host": "nas"}))):
        (folder / f"{index}.json").write_text(text)
    with incidents.inbox(folder) as inbox:
        assert incidents.collect(inbox, incidents.Book(tmp_path / "book.json")) == [] and len(inbox.names) == 8
        inbox.empty()
    assert not list(folder.iterdir())


@pytest.fixture
def pc(tmp_path, monkeypatch, nas):
    """The launcher's side, talking to the app through a real connection."""
    answers = []

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self):
            body = self.rfile.read(int(self.headers["Content-Length"]))
            code = nas.post(self.path, content=body, headers={
                name: self.headers[name] for name in ("Authorization", "Content-Type")}).status_code
            if answers:  # what the PC gets to see, whatever the app did
                code = answers.pop(0)
            self.send_response(code)
            self.end_headers()

        def log_message(self, *_):
            pass

    server = HTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    home = tmp_path / "pc"
    home.mkdir()
    (home / "report.txt").write_text(nas.key)
    monkeypatch.setenv("STEMAPP_WORK", str(home))
    monkeypatch.setenv("STEMAPP_NAS", f"http://127.0.0.1:{server.server_port}")
    yield home, answers
    server.shutdown()
    server.server_close()


def test_pc_failure_reaches_the_email_once(host, pc, capsys, monkeypatch):  # noqa: F811
    home, answers = pc
    host.release = replace(host.release, schema=(0, NEWEST_SCHEMA))  # the database here is a real one
    update.run()
    address = win.os.environ["STEMAPP_NAS"]
    monkeypatch.setenv("STEMAPP_NAS", "http://127.0.0.1:9")  # nobody there
    win.failure(12, "check", "Worker check failed", "restored")
    win.failure(12, "check", "Worker check failed", "restored")
    assert len(list((home / "outbox").iterdir())) == 1
    monkeypatch.setenv("STEMAPP_NAS", address)
    answers.append(503)  # taken in, but the answer got lost
    win.deliver()
    assert update.run() == 1
    assert capsys.readouterr().out == "PC: build 12 failed during check. Worker check failed. Rollback: restored.\n"
    win.deliver()
    assert not list((home / "outbox").iterdir())
    assert [update.run(), update.run()] == [0, 0]
    win.success()
    win.success()
    assert update.run() == 0 and capsys.readouterr().out == ""
    win.failure(12, "check", "Worker check failed", "failed")
    assert update.run() == 1 and "Rollback: failed" in capsys.readouterr().out


def test_missing_reporting_key_never_stops_the_worker(pc):
    home, _ = pc
    (home / "report.txt").unlink()
    win.failure(12, "check", "Worker check failed", "restored")
    assert len(list((home / "outbox").iterdir())) == 1


@pytest.mark.skipif(sys.platform == "win32", reason="Runs on the NAS")
def test_swapped_folder_leads_root_nowhere(tmp_path):
    folder, state = tmp_path / "incidents", tmp_path / "state"
    for path in (folder, state):
        path.mkdir()
        (path / "journal.json").write_text("{}")
    (folder / "folder.json").mkdir()
    with incidents.inbox(folder) as inbox:
        folder.rename(tmp_path / "moved")
        folder.symlink_to(state)
        incidents.collect(inbox, incidents.Book(tmp_path / "book.json"))
        inbox.empty()
    assert (state / "journal.json").exists() and not (tmp_path / "moved/journal.json").exists()
    with incidents.inbox(folder) as inbox:
        assert inbox.names == []
