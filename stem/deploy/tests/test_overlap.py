import hashlib
import io
import json
import sqlite3
import time
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from dataclasses import replace
from pathlib import Path
from threading import Barrier, Event, Thread

import pytest
from fastapi.testclient import TestClient

from stemapp.nas.app import build
from stemapp.nas.config import Config
from stemapp.nas.db import Database
from stemapp.nas.guard import WORKER_KEY
from stemapp.nas.library import Library
from stemapp.nas.people import fingerprint
from stemapp.shared import OLDEST_PROTOCOL, PARTS, PROTOCOL, expected_files


def test_unmigrated_slot_does_not_initialize_schema(tmp_path, monkeypatch):
    from stemapp.nas.config import load_config

    monkeypatch.setenv("SLOT", "green")
    monkeypatch.setenv("BUILD", "2")
    monkeypatch.setenv("STEMAPP_DATA", str(tmp_path))
    with pytest.raises(RuntimeError):
        build(load_config())
    assert not (tmp_path / "app.db").exists()


@pytest.fixture
def config(tmp_path):
    from stemapp.nas.deployment import migrate

    migrate(tmp_path)
    (tmp_path / "index.html").write_text("ok")
    (tmp_path / "assets").mkdir()
    (tmp_path / "assets/app.js").write_text("ok")
    return Config(tmp_path, "http://localhost", web_dir=tmp_path, slot="green", build=2, control=tmp_path)


def test_standby_preserves_legacy_job_and_pending_cleanup(config):
    root = config.data_dir
    library = Library(root)
    song = library.add(io.BytesIO(b"song"), "song.mp3")["id"]
    library.update(song, status="splitting")
    leftover = root / "songs/.deleting-old"
    leftover.mkdir()
    with closing(Database(root / "app.db")) as old:
        with old.use() as db:
            db.execute("INSERT INTO jobs VALUES ('legacy', ?, 1, 123, 1)", (song,))
        standby = build(config)
        with closing(standby.database):
            standby.queue.check_silence()
            assert standby.queue.claim(PROTOCOL, None) is None
            assert leftover.exists()
            with old.read() as db:
                assert tuple(db.execute("SELECT active,last_seen FROM jobs").fetchone()) == (1, 123)
            standby.queue.progress("legacy", 40)
            assert library.get(song)["progress"] == 40


def test_single_coordinator(config):
    from stemapp.nas.deployment import leadership

    (config.control / "coordinator").write_text("green\n")
    barrier = Barrier(2, timeout=5)

    def contend(_):
        barrier.wait()
        with leadership(config) as owner:
            barrier.wait()
            return owner

    with ThreadPoolExecutor(2) as pool:
        assert sorted(pool.map(contend, range(2))) == [False, True]
    with leadership(replace(config, slot="blue")) as owner:
        assert not owner
    with leadership(config) as owner:
        assert owner


def test_idempotent_finish_across_slots(config):
    first, second = build(config), build(replace(config, slot="blue", build=1))
    with closing(first.database), closing(second.database):
        library = Library(config.data_dir)
        song = library.add(io.BytesIO(b"song"), "song.mp3")["id"]
        job = first.queue.claim(PROTOCOL, None)["job"]
        files = {path: b"data" for path in expected_files(100)}
        files["beats.json"] = b"[]"
        files["peaks.json"] = json.dumps(dict.fromkeys(PARTS, [])).encode()
        hashes = {path: hashlib.sha256(data).hexdigest() for path, data in files.items()}
        for path, data in files.items():
            first.queue.put(job, path, data, hashes[path])
        barrier = Barrier(2, timeout=5)

        def finish(slot):
            barrier.wait()
            slot.queue.finish(job, 100, hashes)

        with ThreadPoolExecutor(2) as pool:
            list(pool.map(finish, [first, second]))
        assert library.get(song)["status"] == "ready"
        assert all((library.folder(song) / path).read_bytes() == data for path, data in files.items())
        second.queue.finish(job, 100, hashes)


def test_private_readiness_and_authenticated_version(config):
    parts = build(config)
    with closing(parts.database):
        parts.database.set(WORKER_KEY, fingerprint("secret"))
        client = TestClient(parts.app, base_url=config.address, client=("127.0.0.1", 123))
        assert client.get("/internal/ready").json() == {
            "build": 2, "schema": 2, "protocol": [OLDEST_PROTOCOL, PROTOCOL], "coordinator": False,
        }
        remote = TestClient(parts.app, base_url=config.address, client=("192.168.0.2", 123))
        assert remote.get("/internal/ready").status_code == 401
        assert remote.get("/worker/version").status_code == 401
        headers = {"Authorization": "Bearer secret"}
        assert remote.get("/worker/version", headers=headers).json() == {"protocol": [OLDEST_PROTOCOL, PROTOCOL]}
        (config.web_dir / "index.html").unlink()
        assert client.get("/internal/ready").status_code == 503


def test_migration_backs_up_and_rolls_back_partial_expansion(tmp_path):
    from stemapp.nas.deployment import migrate

    path = tmp_path / "app.db"
    with closing(sqlite3.connect(path, isolation_level=None)) as db:
        db.execute("CREATE VIEW settings AS SELECT 1")
        db.execute("CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT NOT NULL)")
        db.execute("INSERT INTO meta VALUES ('old','value')")
        with pytest.raises(sqlite3.Error):
            migrate(tmp_path)
        assert db.execute("PRAGMA user_version").fetchone()[0] == 0
        assert not db.execute("SELECT 1 FROM sqlite_master WHERE name='people'").fetchone()
        with closing(sqlite3.connect(tmp_path / "backup/pre-migration.db")) as saved:
            assert saved.execute("SELECT value FROM meta").fetchone() == ("value",)
        db.execute("DROP VIEW settings")
        migrate(tmp_path)
        assert db.execute("SELECT value FROM meta").fetchone() == ("value",)
        db.execute("INSERT INTO meta VALUES ('two','old writer')")
        with closing(Database(path, initialize=False)) as new:
            assert new.get("two") == "old writer"
            new.set("three", "new writer")
        assert db.execute("SELECT value FROM meta WHERE key='three'").fetchone() == ("new writer",)


def test_reject_newer_schema_before_writes(config):
    from stemapp.nas.db import NEWEST_SCHEMA
    from stemapp.nas.deployment import migrate

    with closing(sqlite3.connect(config.data_dir / "app.db")) as db:
        db.execute(f"PRAGMA user_version={NEWEST_SCHEMA + 1}")
        with pytest.raises(RuntimeError):
            migrate(config.data_dir)
        with pytest.raises(RuntimeError):
            build(config)
        assert db.execute("PRAGMA user_version").fetchone()[0] == NEWEST_SCHEMA + 1


def test_incomplete_legacy_jobs_rolls_back_expansion(tmp_path):
    from stemapp.nas.deployment import migrate

    with closing(sqlite3.connect(tmp_path / "app.db", isolation_level=None)) as db:
        db.execute("CREATE TABLE jobs(id TEXT PRIMARY KEY, active INTEGER)")
        db.execute("INSERT INTO jobs VALUES ('old', 1)")
        with pytest.raises(sqlite3.Error):
            migrate(tmp_path)
        assert db.execute("PRAGMA user_version").fetchone()[0] == 0
        assert not db.execute("SELECT 1 FROM sqlite_master WHERE name='job_protocol'").fetchone()
        assert db.execute("SELECT * FROM jobs").fetchone() == ("old", 1)


def test_readiness_rechecks_required_columns(config):
    parts = build(config)
    with closing(parts.database):
        client = TestClient(parts.app, base_url=config.address, client=("127.0.0.1", 123))
        assert client.get("/internal/ready").status_code == 200
        with parts.database.use() as db:
            db.execute("ALTER TABLE jobs DROP COLUMN last_seen")
        assert client.get("/internal/ready").status_code == 503


def test_incompatible_live_protocol_blocks_slot(config):
    with closing(sqlite3.connect(config.data_dir / "app.db", isolation_level=None)) as db:
        db.execute("INSERT INTO jobs VALUES ('future','song',1,123,1)")
        db.execute("INSERT INTO job_protocol VALUES ('future',?,0)", (PROTOCOL + 1,))
        with pytest.raises(RuntimeError):
            build(config)
        assert db.execute("SELECT active,last_seen FROM jobs").fetchone() == (1, 123)
        db.execute("UPDATE jobs SET active=0")
        build(config).database.close()


def test_handoff_and_slot_local_uploads(config):
    from stemapp.nas.__main__ import coordinate, upload_dir

    blue = replace(config, slot="blue", build=1)
    active_upload = upload_dir(blue) / "upload"
    active_upload.write_bytes(b"pending")
    assert upload_dir(config) != active_upload.parent
    assert active_upload.read_bytes() == b"pending"
    slots = [build(blue), build(config)]
    stop = Event()
    threads = [Thread(target=coordinate, args=(cfg, parts, stop)) for cfg, parts in zip((blue, config), slots)]
    for thread in threads:
        thread.start()
    try:
        for name, expected in (("blue", [True, False]), ("green", [False, True])):
            (config.control / "coordinator").write_text(name)
            deadline = time.monotonic() + 5
            while [slot.queue.coordinator for slot in slots] != expected:
                assert time.monotonic() < deadline
                time.sleep(0.05)
        assert (config.data_dir / "backup/app.db").is_file()
    finally:
        stop.set()
        for thread, parts in zip(threads, slots):
            thread.join(5)
            assert not thread.is_alive()
            parts.database.close()


def test_every_table_change_raises_the_schema(tmp_path):
    """Databases on the NAS only gain what `expand` adds for a higher SCHEMA. Never edit an existing schema-N.sql."""
    from stemapp.nas.db import NEWEST_SCHEMA, SCHEMA

    def columns(path):
        with closing(sqlite3.connect(path)) as db:
            names = [row[0] for row in db.execute("SELECT name FROM sqlite_master WHERE type='table'")]
            return {name: [row[1:] for row in db.execute(f"PRAGMA table_info({name})")]
                    for name in names if not name.startswith("sqlite_")}

    assert SCHEMA <= NEWEST_SCHEMA <= SCHEMA + 1
    assert NEWEST_SCHEMA == 2
    Database(tmp_path / "new.db").close()
    for version in range(1, SCHEMA + 1):
        old = tmp_path / f"{version}.db"
        with closing(sqlite3.connect(old)) as db:
            db.executescript((Path(__file__).parent / f"fixtures/schema-{version}.sql").read_text())
        Database(old).close()
        assert columns(old) == columns(tmp_path / "new.db")


def test_old_version_runs_on_the_next_versions_tables(config, monkeypatch):
    from stemapp.nas import db as module

    following = module.NEWEST_SCHEMA + 1
    with closing(sqlite3.connect(config.data_dir / "app.db")) as db:
        db.execute(f"PRAGMA user_version={following}")
    with pytest.raises(RuntimeError):
        build(config)
    monkeypatch.setattr(module, "NEWEST_SCHEMA", following)
    build(config).database.close()


def test_nas_serves_the_previous_worker_while_it_updates(config, monkeypatch):
    from stemapp.nas import db, queue

    for module in (db, queue):
        monkeypatch.setattr(module, "PROTOCOL", PROTOCOL + 1)
    parts = build(config)
    with closing(parts.database):
        Library(config.data_dir).add(io.BytesIO(b"song"), "song.mp3")
        with pytest.raises(queue.WrongVersion):
            parts.queue.claim(PROTOCOL + 2, None)
        assert parts.queue.claim(PROTOCOL, None)
        assert parts.queue.worker_state() == "ok"
        parts.database.validate()


@pytest.fixture
def before_codes(tmp_path):
    """A database of schema 1 with someone in it."""
    path = tmp_path / "app.db"
    with closing(sqlite3.connect(path)) as db:
        db.executescript((Path(__file__).parent / "fixtures/schema-1.sql").read_text())
        db.execute("INSERT INTO people (name, name_key, owner, password) VALUES ('Olive', 'olive', 1, 'hash')")
        db.execute("INSERT INTO sessions VALUES ('session', 1, 5)")
        db.execute("INSERT INTO settings VALUES (1, 'song', '{}')")
        db.execute("PRAGMA user_version=1")
        db.commit()
    return path


def test_codes_and_lists_are_added_without_losing_anything(before_codes):
    from stemapp.nas.deployment import migrate

    migrate(before_codes.parent)
    with closing(sqlite3.connect(before_codes)) as db:
        assert db.execute("PRAGMA user_version").fetchone()[0] == 2
        assert db.execute("SELECT name, owner, password, off FROM people").fetchall() == [("Olive", 1, "hash", 0)]
        assert db.execute("SELECT * FROM sessions").fetchall() == [("session", 1, 5)]
        assert db.execute("SELECT * FROM settings").fetchall() == [(1, "song", "{}")]
        assert db.execute("SELECT * FROM entries").fetchall() == []
    with closing(sqlite3.connect(before_codes.parent / "backup/pre-migration.db")) as saved:
        assert saved.execute("PRAGMA user_version").fetchone()[0] == 1
        assert saved.execute("SELECT name FROM people").fetchall() == [("Olive",)]


def test_a_failure_halfway_leaves_the_old_tables(before_codes):
    from stemapp.nas.deployment import migrate

    with closing(sqlite3.connect(before_codes, isolation_level=None)) as db:
        db.execute("CREATE VIEW plays AS SELECT 1")
        with pytest.raises(sqlite3.Error):
            migrate(before_codes.parent)
        assert db.execute("PRAGMA user_version").fetchone()[0] == 1
        assert "off" not in [row[1] for row in db.execute("PRAGMA table_info(people)")]
        assert not db.execute("SELECT 1 FROM sqlite_master WHERE name='codes'").fetchone()
