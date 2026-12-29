"""The database for accounts, personal settings and jobs. Songs themselves are plain folders."""

import sqlite3
import threading
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

from stemapp.shared import OLDEST_PROTOCOL, PROTOCOL

# Raise this with every change to the tables, and teach `expand` the step from the version before.
SCHEMA = 4
# The newest tables this version can live with. While switching, the old version runs on the new version's
# tables, so raise this one release before SCHEMA. See docs/deployment.md.
NEWEST_SCHEMA = 4
# What the last version without `job_protocol` spoke, for a job it left unfinished.
LEGACY_PROTOCOL = 3
_TABLES = """
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS people (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    name_key TEXT NOT NULL UNIQUE,
    owner INTEGER NOT NULL DEFAULT 0,
    password TEXT
);
CREATE TABLE IF NOT EXISTS links (
    secret TEXT PRIMARY KEY,
    person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
    expires REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
    secret TEXT PRIMARY KEY,
    person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
    last_used REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS devices (
    secret TEXT PRIMARY KEY,
    person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS settings (
    person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
    song_id TEXT NOT NULL,
    data TEXT NOT NULL,
    PRIMARY KEY (person_id, song_id)
);
CREATE TABLE IF NOT EXISTS opened (
    person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
    song_id TEXT NOT NULL,
    at REAL NOT NULL,
    PRIMARY KEY (person_id, song_id)
);
CREATE TABLE IF NOT EXISTS jobs (
    id TEXT PRIMARY KEY,
    song_id TEXT NOT NULL,
    active INTEGER NOT NULL,
    last_seen REAL NOT NULL,
    used INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS prints (song_id TEXT PRIMARY KEY, print TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS lost (song_id TEXT PRIMARY KEY, times INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS job_protocol (
    job TEXT PRIMARY KEY REFERENCES jobs(id) ON DELETE CASCADE,
    protocol INTEGER NOT NULL,
    completed INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS received (
    song_id TEXT NOT NULL,
    path TEXT NOT NULL,
    sha256 TEXT NOT NULL,
    PRIMARY KEY (song_id, path)
);
"""
# What each schema adds to the one before. Schema 1 is `_TABLES`.
_STEPS = {
    2: """
ALTER TABLE people ADD COLUMN off INTEGER NOT NULL DEFAULT 0;
CREATE TABLE codes (
    person_id INTEGER PRIMARY KEY REFERENCES people(id) ON DELETE CASCADE,
    secret TEXT NOT NULL UNIQUE,
    made REAL NOT NULL
);
CREATE TABLE passes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    secret TEXT NOT NULL UNIQUE,
    person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
    label TEXT NOT NULL,
    made REAL NOT NULL,
    last_used REAL NOT NULL
);
CREATE TABLE entries (
    id TEXT PRIMARY KEY,
    person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
    video TEXT NOT NULL,
    title TEXT NOT NULL,
    artist TEXT NOT NULL,
    song_id TEXT NOT NULL,
    shift REAL NOT NULL DEFAULT 0,
    added REAL NOT NULL,
    UNIQUE (person_id, video)
);
CREATE TABLE known (video TEXT PRIMARY KEY, song_id TEXT NOT NULL, shift REAL NOT NULL);
CREATE TABLE plays (
    person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
    song_id TEXT NOT NULL,
    at REAL NOT NULL
);
CREATE INDEX plays_by_person ON plays (person_id, at);
""",
    3: """
CREATE TABLE section_songs (
    song_id TEXT PRIMARY KEY,
    video TEXT,
    title TEXT NOT NULL,
    artist TEXT NOT NULL,
    duration REAL NOT NULL,
    beats TEXT NOT NULL
);
CREATE TABLE section_runs (
    id TEXT PRIMARY KEY,
    song_id TEXT NOT NULL,
    model TEXT NOT NULL,
    version TEXT NOT NULL,
    raw TEXT NOT NULL,
    shown TEXT,
    rules INTEGER,
    made REAL NOT NULL,
    seconds REAL NOT NULL,
    device TEXT NOT NULL,
    peak_mib INTEGER NOT NULL,
    UNIQUE (song_id, model, version)
);
CREATE TABLE section_tries (
    song_id TEXT NOT NULL,
    model TEXT NOT NULL,
    version TEXT NOT NULL,
    task TEXT UNIQUE,
    last_seen REAL NOT NULL,
    tries INTEGER NOT NULL DEFAULT 0,
    not_before REAL NOT NULL DEFAULT 0,
    reason TEXT,
    PRIMARY KEY (song_id, model, version)
);
CREATE TABLE section_lists (
    person_id INTEGER REFERENCES people(id) ON DELETE SET NULL,
    song_id TEXT NOT NULL,
    base TEXT NOT NULL,
    list TEXT NOT NULL,
    checked REAL,
    changed_at REAL NOT NULL,
    saved REAL NOT NULL,
    UNIQUE (person_id, song_id)
);
CREATE TABLE section_changes (
    id TEXT PRIMARY KEY,
    person_id INTEGER REFERENCES people(id) ON DELETE SET NULL,
    song_id TEXT NOT NULL,
    base TEXT NOT NULL,
    op TEXT NOT NULL,
    before TEXT NOT NULL,
    after TEXT NOT NULL,
    at REAL NOT NULL,
    saved REAL NOT NULL
);
""",
    4: """
CREATE TABLE sheet_marks (
    id TEXT PRIMARY KEY,
    person_id INTEGER REFERENCES people(id) ON DELETE SET NULL,
    song_id TEXT NOT NULL,
    base TEXT NOT NULL,
    say TEXT NOT NULL,
    bar_from REAL NOT NULL,
    bar_to REAL NOT NULL,
    data TEXT NOT NULL,
    at REAL NOT NULL,
    saved REAL NOT NULL,
    taken TEXT
);
CREATE INDEX sheet_marks_by_song ON sheet_marks (song_id, person_id);
CREATE TABLE sheet_own (
    id TEXT PRIMARY KEY,
    person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
    song_id TEXT NOT NULL,
    name TEXT NOT NULL,
    base TEXT,
    shown INTEGER NOT NULL DEFAULT 1,
    rev INTEGER NOT NULL,
    data TEXT NOT NULL,
    changed REAL NOT NULL
);
CREATE UNIQUE INDEX sheet_own_shown ON sheet_own (person_id, song_id) WHERE shown = 1;
CREATE TABLE sheet_own_old (
    own_id TEXT NOT NULL REFERENCES sheet_own(id) ON DELETE CASCADE,
    rev INTEGER NOT NULL,
    data TEXT NOT NULL,
    changed REAL NOT NULL,
    PRIMARY KEY (own_id, rev)
);
""",
}


class Database:
    """One connection shared by all threads; `use` gives it to one thread at a time."""

    def __init__(self, path: Path, *, initialize: bool = True, backup_first: bool = False) -> None:
        if not initialize and not path.is_file():
            raise RuntimeError("Database migration required")
        existing = path.exists()
        path.parent.mkdir(parents=True, exist_ok=True)
        self._path = path
        self._lock = threading.RLock()
        self._connection = sqlite3.connect(path, check_same_thread=False, isolation_level=None)
        self._connection.row_factory = sqlite3.Row
        self._connection.execute("PRAGMA foreign_keys = ON")
        try:
            if initialize:
                if existing and backup_first and self._connection.execute("PRAGMA user_version").fetchone()[0] < SCHEMA:
                    self.back_up("pre-migration.db")
                self.expand()
            self.validate()
        except BaseException:
            self.close()
            raise

    def validate(self) -> None:
        with self.read() as db:
            if db.execute("PRAGMA user_version").fetchone()[0] not in range(SCHEMA, NEWEST_SCHEMA + 1):
                raise RuntimeError("Unsupported database schema")
            # CREATE TABLE IF NOT EXISTS leaves incomplete legacy tables untouched.
            # Compile the columns we need without scanning or changing any rows.
            db.execute("SELECT key,value FROM meta LIMIT 0")
            db.execute("SELECT id,name,name_key,owner,password,off FROM people LIMIT 0")
            db.execute("SELECT secret,person_id,expires FROM links LIMIT 0")
            db.execute("SELECT secret,person_id,last_used FROM sessions LIMIT 0")
            db.execute("SELECT secret,person_id FROM devices LIMIT 0")
            db.execute("SELECT person_id,song_id,data FROM settings LIMIT 0")
            db.execute("SELECT id,song_id,active,last_seen,used FROM jobs LIMIT 0")
            db.execute("SELECT song_id,times FROM lost LIMIT 0")
            db.execute("SELECT song_id,path,sha256 FROM received LIMIT 0")
            db.execute("SELECT song_id,print FROM prints LIMIT 0")
            db.execute("SELECT person_id,song_id,at FROM opened LIMIT 0")
            db.execute("SELECT person_id,secret,made FROM codes LIMIT 0")
            db.execute("SELECT id,secret,person_id,label,made,last_used FROM passes LIMIT 0")
            db.execute("SELECT id,person_id,video,title,artist,song_id,shift,added FROM entries LIMIT 0")
            db.execute("SELECT video,song_id,shift FROM known LIMIT 0")
            db.execute("SELECT person_id,song_id,at FROM plays LIMIT 0")
            db.execute("SELECT song_id,video,title,artist,duration,beats FROM section_songs LIMIT 0")
            db.execute("SELECT id,song_id,model,version,raw,shown,rules,made,seconds,device,peak_mib FROM section_runs LIMIT 0")
            db.execute("SELECT song_id,model,version,task,last_seen,tries,not_before,reason FROM section_tries LIMIT 0")
            db.execute("SELECT person_id,song_id,base,list,checked,changed_at,saved FROM section_lists LIMIT 0")
            db.execute("SELECT id,person_id,song_id,base,op,before,after,at,saved FROM section_changes LIMIT 0")
            db.execute("SELECT id,person_id,song_id,base,say,bar_from,bar_to,data,at,saved,taken FROM sheet_marks LIMIT 0")
            db.execute("SELECT id,person_id,song_id,name,base,shown,rev,data,changed FROM sheet_own LIMIT 0")
            db.execute("SELECT own_id,rev,data,changed FROM sheet_own_old LIMIT 0")
            if db.execute(
                "SELECT j.id,p.completed FROM jobs j LEFT JOIN job_protocol p ON j.id=p.job "
                "WHERE j.active=1 AND COALESCE(p.protocol,?) NOT BETWEEN ? AND ? LIMIT 1",
                (LEGACY_PROTOCOL, OLDEST_PROTOCOL, PROTOCOL)
            ).fetchone():
                raise RuntimeError("Unsupported active worker protocol")

    def expand(self) -> None:
        with self.use() as db:
            version = db.execute("PRAGMA user_version").fetchone()[0]
            if SCHEMA <= version <= NEWEST_SCHEMA:
                return
            if version > NEWEST_SCHEMA:
                raise RuntimeError("Unsupported database schema")
            steps = ([] if version else [_TABLES]) + [_STEPS[n] for n in range(max(version, 1) + 1, SCHEMA + 1)]
            # executescript would commit before executing the DDL.
            for statement in "".join(steps).split(";"):
                if statement.strip():
                    db.execute(statement)
            db.execute(f"PRAGMA user_version={SCHEMA}")
            self.validate()

    @contextmanager
    def read(self) -> Iterator[sqlite3.Connection]:
        """For looking only, which works even when the disk is full."""
        with self._lock:
            yield self._connection

    @contextmanager
    def use(self) -> Iterator[sqlite3.Connection]:
        """Everything inside happens completely or not at all."""
        with self._lock:
            if self._connection.in_transaction:
                yield self._connection
                return
            self._connection.execute("BEGIN IMMEDIATE")
            try:
                yield self._connection
                self._connection.execute("COMMIT")
            except BaseException:
                # Some errors, such as a full disk, have already undone everything.
                if self._connection.in_transaction:
                    self._connection.execute("ROLLBACK")
                raise

    def get(self, key: str) -> str | None:
        with self.read() as db:
            row = db.execute("SELECT value FROM meta WHERE key = ?", (key,)).fetchone()
        return row["value"] if row else None

    def set(self, key: str, value: str) -> None:
        with self.use() as db:
            db.execute("INSERT OR REPLACE INTO meta VALUES (?, ?)", (key, value))

    def back_up(self, name: str | None = None) -> Path:
        """Writes a copy that is safe to pick up at any moment, unlike the live file."""
        target = self._path.parent / "backup" / (name or self._path.name)
        target.parent.mkdir(exist_ok=True)
        fresh = target.with_suffix(".new")
        fresh.unlink(missing_ok=True)
        copy = sqlite3.connect(fresh)
        try:
            with self._lock:
                self._connection.backup(copy)
        finally:
            copy.close()
        fresh.replace(target)
        return target

    def close(self) -> None:
        with self._lock:
            self._connection.close()
