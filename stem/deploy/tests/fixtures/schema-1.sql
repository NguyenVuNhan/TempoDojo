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
    password TEXT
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
PRAGMA user_version=1;
