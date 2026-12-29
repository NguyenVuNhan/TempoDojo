CREATE TABLE devices (
    secret TEXT PRIMARY KEY,
    person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE
);
CREATE TABLE job_protocol (
    job TEXT PRIMARY KEY REFERENCES jobs(id) ON DELETE CASCADE,
    protocol INTEGER NOT NULL,
    completed INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE jobs (
    id TEXT PRIMARY KEY,
    song_id TEXT NOT NULL,
    active INTEGER NOT NULL,
    last_seen REAL NOT NULL,
    used INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE links (
    secret TEXT PRIMARY KEY,
    person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
    expires REAL NOT NULL
);
CREATE TABLE lost (song_id TEXT PRIMARY KEY, times INTEGER NOT NULL);
CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE opened (
    person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
    song_id TEXT NOT NULL,
    at REAL NOT NULL,
    PRIMARY KEY (person_id, song_id)
);
CREATE TABLE people (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    name_key TEXT NOT NULL UNIQUE,
    owner INTEGER NOT NULL DEFAULT 0,
    password TEXT,
    off INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE prints (song_id TEXT PRIMARY KEY, print TEXT NOT NULL);
CREATE TABLE received (
    song_id TEXT NOT NULL,
    path TEXT NOT NULL,
    sha256 TEXT NOT NULL,
    PRIMARY KEY (song_id, path)
);
CREATE TABLE sessions (
    secret TEXT PRIMARY KEY,
    person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
    last_used REAL NOT NULL
);
CREATE TABLE settings (
    person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
    song_id TEXT NOT NULL,
    data TEXT NOT NULL,
    PRIMARY KEY (person_id, song_id)
);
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
PRAGMA user_version=4;
