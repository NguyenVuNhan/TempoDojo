# STEM stage 2: codes, private lists and usage

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. Tasks marked **Gemini** go through the `gemini-execution` skill; the planner does the others and reviews all of them.

**Goal:** The NAS service answers an app API that people reach with an activation code, keeps a private song list for each of them, splits each recording once, and shows the owner who uses what.

**Architecture:** A second FastAPI app with only `/app/v1` listens on its own port in the same process. People, codes, device passes, list entries and plays live in new tables; splits stay as song folders. The worker reports how far a recognised recording is shifted, so an entry can point to someone else's split and still line up with its own video.

**Tech Stack:** Python 3.12, FastAPI, uvicorn 0.58, SQLite, React 19, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-25-stem-youtube-songs-design.md`

## Global Constraints

- All paths below are inside `stem/`. TempoDojo itself, Cloudflare, nginx and the tunnel are not touched; those are stages 3 and 4.
- Codes: at least 80 random bits, shown once, stored only as a hash. One person, up to **5** devices.
- At most **5** songs waiting per person. A play within **30 minutes** of the last one of the same song doesn't count.
- App API answers never contain another person's name or title, a shared song id, or "same recording".
- A song that isn't on the caller's list answers exactly like one that doesn't exist: 404 "This song isn't on your list."
- Never log a code, pass or key.
- Removing a song from a list never deletes the split.
- Table changes take two releases (`docs/deployment.md`): Task 1 ships in an earlier release than the rest.
- The NAS service must run without the worker's packages.

## Review Focus

1. Two people add the same new video at the same moment: one split, two entries. (Task 4)
2. The PC finds "same recording" while two people wait for that video: both entries move to the existing split with the right shift. (Task 5)
3. A person is switched off in the middle of a song: the next piece is refused. (Task 6)
4. The owner deletes a split others still have: their entries go, and adding the link again splits it again. (Task 4)
5. A code typed in lower case, with spaces, or with O for 0 works. (Task 3)

## Files

| File | Responsibility |
|---|---|
| `server/stemapp/nas/passes.py` (new) | Codes, device passes, switching people off |
| `server/stemapp/nas/entries.py` (new) | Lists, known videos, plays, usage numbers |
| `server/stemapp/nas/routes_app.py` (new) | The app API and its guard |
| `server/stemapp/nas/routes_people.py`, `routes_songs.py` | Admin side of the above |
| `server/stemapp/worker/fingerprint.py`, `loop.py`, `client.py`, `youtube.py`, `youtube_cli.py` | The shift, and downloading sound only |
| `web/src/screens/People.tsx`, `Person.tsx` (new), `Splits.tsx` (new) | Admin pages |

---

### Task 1: Let the current version live with the next tables (done in pull request #14)

`NEWEST_SCHEMA = 2` is in the first release from this repository.

### Task 2: The tables (planner)

**Files:** Modify `server/stemapp/nas/db.py`; create `deploy/tests/fixtures/schema-2.sql`. Test: `deploy/tests/test_overlap.py`.

**Produces:** schema 2:

```sql
ALTER TABLE people ADD COLUMN off INTEGER NOT NULL DEFAULT 0;
CREATE TABLE codes   (person_id INTEGER PRIMARY KEY REFERENCES people(id) ON DELETE CASCADE, secret TEXT NOT NULL UNIQUE, made REAL NOT NULL);
CREATE TABLE passes  (id INTEGER PRIMARY KEY AUTOINCREMENT, secret TEXT NOT NULL UNIQUE, person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE, label TEXT NOT NULL, made REAL NOT NULL, last_used REAL NOT NULL);
CREATE TABLE entries (id TEXT PRIMARY KEY, person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE, video TEXT NOT NULL, title TEXT NOT NULL, artist TEXT NOT NULL, song_id TEXT NOT NULL, shift REAL NOT NULL DEFAULT 0, added REAL NOT NULL, UNIQUE (person_id, video));
CREATE TABLE known   (video TEXT PRIMARY KEY, song_id TEXT NOT NULL, shift REAL NOT NULL);
CREATE TABLE plays   (person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE, song_id TEXT NOT NULL, at REAL NOT NULL);
CREATE INDEX plays_by_person ON plays (person_id, at);
```

- [ ] **Step 1:** Write `schema-2.sql`: schema 1 plus the above, ending with `PRAGMA user_version=2`. Set `SCHEMA = 2` and run `test_overlap.py`. Expected: `test_every_table_change_raises_the_schema` fails on the missing tables.
- [ ] **Step 2:** Add a test that a schema 1 database with a person, a session and settings keeps them after `expand`, and that a failure halfway leaves `user_version` at 1.
- [ ] **Step 3:** Teach `expand` the step from 1 to 2, in one transaction, and list the new columns in `validate`. A schema 1 database is backed up first, like a schema 0 one is today. New databases get the same columns in the same order.
- [ ] **Step 4:** Update tests that name schema 1 literally. Run `deploy/tests/test_overlap.py` and `server/tests/nas`. Expected: pass.
- [ ] **Step 5:** Commit `feat: tables for codes, lists and plays`.

### Task 3: Codes and device passes (planner: security)

**Files:** Create `server/stemapp/nas/passes.py`, `server/tests/nas/test_passes.py`.

**Consumes:** `Person`, `Refused`, `Throttled`, `_Guesses`, `fingerprint` from `people.py`.

**Produces:**

```python
MOST_DEVICES = 5
class Passes:
    def __init__(self, database: Database, now: Callable[[], float] = time.time) -> None
    def new_code(self, person_id: int) -> str                 # "7K3M-9QXA-4TBN-R2WD"; ends the old code and all devices
    def activate(self, code: str, label: str, address: str) -> tuple[Person, str]   # the pass; raises Refused
    def who(self, device_pass: str) -> Person | None          # None when unknown, badly signed or switched off
    def deactivate(self, device_pass: str) -> None
    def switch(self, person_id: int, off: bool) -> None
    def devices(self, person_id: int) -> list[dict]           # id, label, made, last_used
    def remove_device(self, person_id: int, device_id: int) -> None  # KeyError when it isn't theirs
    def signing_key(self) -> str                              # kept in meta as "pass_key", made on first use
```

- Code: 16 characters from `0123456789ABCDEFGHJKMNPQRSTVWXYZ` with `secrets.choice`. Before hashing: upper case, drop everything that isn't a letter or digit, O becomes 0, I and L become 1.
- Pass: `v1.<token_urlsafe(32)>.<hex HMAC-SHA256 of "v1.<token>" with the signing key>`. The table keeps `fingerprint` of the whole pass. The signature is for Cloudflare in stage 3.
- `label`: at most 60 printable characters, "Device" when empty.
- `last_used` is written at most once an hour, and a failure to write never refuses the pass (as in `People.who`).

- [ ] **Step 1: Write the tests.** One test each for:
  - `new_code` matches `^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){3}$`, and neither the code nor the pass appears in the database file's bytes.
  - lower case, spaces, no dashes, and O/I/L for 0/1 all activate.
  - five devices activate; the sixth raises `Refused("This code is already used on 5 devices. Ask for one to be removed.")`; after `remove_device` it works.
  - a wrong code raises `Refused("That code isn't right, or it was switched off.")`, and so does the code of someone switched off. The sixth wrong try from one address raises `Throttled`; another address still gets in.
  - `who` returns `None` for a pass with one character changed in the token or in the signature, after `deactivate`, after `switch(…, True)`, after a new code, and after the person is removed. Switching back on makes the old pass work again.
  - `remove_device` with another person's device raises `KeyError` and removes nothing.
- [ ] **Step 2:** Run `uv run pytest -q server/tests/nas/test_passes.py`. Expected: fails on the missing module.
- [ ] **Step 3:** Write `passes.py`. Count devices and insert the pass in one transaction, so two activations at once can't make six.
- [ ] **Step 4:** Run the tests. Expected: pass.
- [ ] **Step 5:** Commit `feat: activation codes and device passes`.

### Task 4: Lists, known videos and plays (Gemini)

**Files:** Create `server/stemapp/nas/entries.py`, `server/tests/nas/test_entries.py`.

**Consumes:** `Library.find_video`, `Library.add_video`, `Queue.already_there`, `Queue.retry`. The planner first adds `sound_only: bool = False` to `Library.add_video` (stored as `soundOnly`, with `hasVideo` false) and `adding: threading.Lock` to `Queue`, which `routes_songs.py` then uses instead of its own lock.

**Produces:**

```python
MOST_WAITING = 5
PLAY_AGAIN_AFTER = 1800
class Entries:
    def __init__(self, database: Database, library: Library, queue: Queue, now: Callable[[], float] = time.time) -> None
    def add(self, person_id: int, video: str, name: tuple[str, str] | None) -> dict   # the entry; raises TooMany
    def get(self, person_id: int, entry_id: str) -> tuple[dict, dict]                 # entry, song; raises KeyError
    def remove(self, person_id: int, entry_id: str) -> None                           # KeyError when it isn't theirs
    def played(self, person_id: int, entry_id: str) -> None
    def moved(self, old: str, new: str, shift: float) -> None      # called when `old` turned out to be `new`
    def named(self, song_id: str, title: str, artist: str) -> None # fills in entries still called "YouTube video"
    def forget_song(self, song_id: str) -> None                    # entries and known videos, not plays
    def listeners(self) -> dict[str, list[str]]                    # song id -> names, alphabetical
    def usage(self) -> dict[int, dict]                             # person id -> songs, plays7, plays30, last_used
    def of(self, person_id: int) -> list[dict]                     # their songs, newest first, with plays and last_played
class TooMany(Exception): ...
```

`add` works in this order, holding `queue.adding`: the person's own entry for this video; the `known` table, if that split still exists; `library.find_video`; a new sound-only song. A failed split is retried through `queue.already_there`. Entry ids are `secrets.token_hex(8)`.

- [ ] **Step 1: Write the tests**, using the `nas` fixture. One test each for:
  - two people adding one video get different entry ids and one song; the same person adding it twice gets the same entry.
  - ten threads adding the same new video for two people make one song and two entries.
  - `get` and `remove` with another person's entry id raise `KeyError`, exactly as with an unknown id.
  - the sixth waiting song raises `TooMany`; a video whose split is already ready is still accepted.
  - removing the entry of one person leaves the song and the other person's entry.
  - `forget_song` removes the entries; adding the link again makes a new song.
  - `moved("a", "b", 1.5)` sends every entry of `a` to `b` with shift 1.5, and a third person who adds that video later gets `b` with shift 1.5 at once.
  - plays at 0, 10 and 31 minutes count as two, and plays 8 and 31 days old fall outside `plays7` and `plays30`.
  - `named` renames only entries called "YouTube video".
- [ ] **Step 2:** Run `uv run pytest -q server/tests/nas/test_entries.py`. Expected: fails on the missing module.
- [ ] **Step 3:** Write `entries.py`.
- [ ] **Step 4:** Run `server/tests/nas`. Expected: pass.
- [ ] **Step 5:** Commit `feat: a private song list for each person`.

### Task 5: Reuse a split under another video (planner: protocol change)

**Files:** Modify `server/stemapp/shared.py`, `server/stemapp/nas/queue.py`, `server/stemapp/nas/routes_worker.py`, `server/stemapp/worker/{fingerprint,loop,process,client,youtube,youtube_cli}.py`. Test: `server/tests/worker/test_fingerprint.py`, `test_same_recording.py`, `test_downloader.py`, `server/tests/nas/test_same.py`.

**Produces:**
- `PROTOCOL = 4`, `OLDEST_PROTOCOL = 3`.
- `fingerprint.shift(one: str, other: str) -> float`: seconds to add to a time in `other` to get the same moment in `one`. Same search as `difference`, including the steps between two moments.
- `Same(song: str, shift: float)`; `Nas.same(job, song, shift)`; the message gets `shift: float | None = None`, limited to ±20.
- `RunFetch` gets `picture: bool`; `youtube_cli` takes `--sound-only`, with the formats `bestaudio[acodec=opus]/bestaudio[acodec^=mp4a.40]/bestaudio/best`.
- `Queue.on_same: Callable[[str, str, float], None]` and `Queue.on_named: Callable[[str, str, str], None]`, set to `Entries.moved` and `Entries.named` in `app.build`.

Rules for the NAS:
- `claim` answers `video: false` for a `soundOnly` song, also while downloading, and never sets its `hasVideo`.
- `same` on a `soundOnly` song with a shift: end the job, move the entries, delete the placeholder song. On any other song: as today, and entries move too.
- `same` on a `soundOnly` song **without** a shift, from an older worker: set `anyway` and put it back to waiting, so it is split on its own.

- [ ] **Step 1: Write the tests.**
  - `shift` of a recording against a copy with 1.5 s of silence in front is within 0.02 of 1.5, and the other way round of −1.5; two equal files give 0 within 0.01.
  - the worker reports that shift; the entry ends on the first song with it, the placeholder folder is gone, and there was one split.
  - two people waiting for the placeholder both end on the first song.
  - a claim for a sound-only song says `video: false`, the downloader is asked for sound only, and `finish` accepts a result without `video.mp4`.
  - a protocol 3 `same` without a shift leaves the song waiting with `anyway`.
  - a song added in the admin site behaves as before, with "This is the same recording as …" and "Split anyway".
- [ ] **Step 2:** Run those four files. Expected: the new tests fail.
- [ ] **Step 3:** Implement. Let `difference` and `shift` share one search.
- [ ] **Step 4:** Run all of `server/tests`. Expected: pass.
- [ ] **Step 5:** With a real link (planner): add a video in the trial version as sound only, and check that it is split and that no picture was downloaded.
- [ ] **Step 6:** Commit `feat: reuse a split for another video of the same recording`.

### Task 6: The app API (planner: security)

**Files:** Create `server/stemapp/nas/routes_app.py`, `server/tests/nas/test_app_api.py`. Modify `server/stemapp/nas/app.py`, `config.py`, `__main__.py`, `server/tests/run_nas.py`.

**Produces:** `create_app_api(database, library, queue, passes, entries) -> FastAPI`; `Config.app_port: int = 8422` from `STEMAPP_APP_PORT`; the command `python -m stemapp.nas new-app-key`, which prints the new app key and the signing key, each with a line saying where stage 3 needs it.

Every request needs `X-Stem-Key`, compared with the stored fingerprint of the app key. Without a key set, everything is refused. `X-Stem-Client` is the caller's address, for slowing down guesses. The pass comes as `Authorization: Bearer`. Bodies over 16 KB are refused.

| Request | Answer |
|---|---|
| `POST /app/v1/activate` `{code, label}` | `{name, pass}` |
| `GET /app/v1/me` | `{name}` |
| `POST /app/v1/deactivate` | 204 |
| `POST /app/v1/songs` `{link}` | the song |
| `GET /app/v1/songs/{id}` | the song |
| `DELETE /app/v1/songs/{id}` | 204 |
| `GET /app/v1/songs/{id}/{part}/{0000}.m4a` | the compact piece, `Cache-Control: no-store` |
| `POST /app/v1/songs/{id}/used` | 204 |

A song is `{id, video, title, artist, status, progress, error, worker, duration, frames, pieces, shift}`. `duration`, `frames` and `pieces` are 0 until it is ready. `worker` is `ok`, `away` or `outdated`.

Refusals: wrong key 401 "Wrong key."; bad pass 401 "This device is no longer active."; wrong code 403; sixth device 409; bad link 422 "This isn't a link to a YouTube video."; sixth waiting song 429 "5 songs are already waiting. Add more when one is done."; piece before ready 409; disk full 507.

- [ ] **Step 1: Write the tests.** One test each for:
  - every route in the table refuses a missing key, a wrong key, and (except `activate`) a missing, forged and switched-off pass. Build this list from `app.routes`, so a new route can't be forgotten.
  - the app port has no `/api`, `/worker`, `/deploy`, `/internal` or web page: 404 for each of the admin app's routes.
  - the admin port has no `/app/v1`.
  - person B gets the same 404 body for A's song id as for `ffffffffffffffff`, on all four song routes.
  - the whole flow: activate, add, wait, worker finishes, song ready, a piece downloads, used, deactivate.
  - after B adds what A already has, nothing in B's answers contains A's name, a title the owner gave it, or the split's id.
  - switched off between two pieces: the second is refused.
  - part and piece names such as `../x`, `drums/99999.m4a` and `parts` give 404.
  - `error` for `yt_broken` doesn't suggest adding a file.
- [ ] **Step 2:** Run the file. Expected: fails on the missing module.
- [ ] **Step 3:** Implement. `main` runs the app API as a second `uvicorn.Server` in a thread, with the same settings as the first, and stops it with `should_exit` before the database closes. If its port can't be opened, the whole service stops with an error, so that a half-working release is never kept.
- [ ] **Step 4:** Run `server/tests/nas` and `deploy/tests/test_overlap.py`. Expected: pass.
- [ ] **Step 5:** Commit `feat: an API for TempoDojo on its own port`.

### Task 7: The admin API (planner: removes sign-ins)

**Files:** Modify `server/stemapp/nas/people.py`, `routes_people.py`, `routes_songs.py`, `guard.py`, `server/tests/nas/conftest.py` and the tests that use `member`.

**Produces**, for the owner only:

| Request | Answer |
|---|---|
| `GET /api/people` | `[{id, name, owner, off, hasCode, devices, songs, plays7, plays30, lastUsed}]` |
| `POST /api/people` `{name}` | `{person, code}` |
| `POST /api/people/{id}/code` | `{code}` |
| `PATCH /api/people/{id}` `{off}` | the row; 422 for the owner |
| `GET /api/people/{id}` | `{person, devices: [{id, label, made, lastUsed}], songs: [{title, artist, added, status, plays, lastPlayed}]}` |
| `DELETE /api/people/{id}/devices/{device}` | 204 |
| `DELETE /api/people/{id}` | 204, as today |
| `GET /api/usage/songs` | `[{id, title, artist, status, people: [names], bytes}]` |

- Only the owner can sign in or keep a session. The join link stays for one use: `owner-link`, when the owner forgot the password. `POST /api/people/{id}/link` goes away.
- `GET /api/songs` gets `people` on each song. Deleting a song calls `entries.forget_song`.
- Folder sizes are kept in memory by song id once a song is ready, because a folder has hundreds of files.

- [ ] **Step 1:** Write tests for the table, for the 422 on the owner, for the numbers agreeing with `Entries.usage`, and for these: a person from before this change can't sign in and their old session is refused; `owner-link` still lets the owner choose a new password.
- [ ] **Step 2:** Replace `member` in `conftest.py` by `person(by, name) -> (person_id, code)`. Rewrite the tests that use `member` where the behaviour still exists, and remove those that only prove what a signed-in member may do. List each removed test in the commit message.
- [ ] **Step 3:** Run `server/tests/nas`. Expected: the new tests fail.
- [ ] **Step 4:** Implement, then run again. Expected: pass.
- [ ] **Step 5:** Commit `feat: people, codes and usage for the owner`.

### Task 8: The admin pages (Gemini, three small tasks)

**Files:**
- 8a: `web/src/accounts.ts`, `web/src/accounts.test.ts`: the calls and types of Task 7.
- 8b: `web/src/screens/People.tsx`, `Person.tsx`, `Person.test.tsx`
- 8c: `web/src/screens/Splits.tsx`, `Splits.test.tsx`; the planner adds the places `#/people/<id>` and `#/splits` to `App.tsx`, the entry in `Menu.tsx`, and updates `People.test.tsx`.

They follow the look and the dialogs of today's `People.tsx`.

- **People:** a row shows the name, "Off" or "No device yet", songs, plays in 7 and 30 days, and last used. The name opens the person. After adding someone or making a new code: "Send this code to Max. It works on up to 5 devices. You can't see it again." with the code and **Copy**.
- **Person:** devices with **Remove**; songs with date added, state, times played and last played; **New code**, **Switch off** or **Switch on**, **Remove person**. New code asks: "Make a new code for Max? This signs out all their devices."
- **Splits:** title, artist, who has it, size; sortable by size. Deleting a song from the library now says who still has it: "Max and Ana still have this song on their list."
- Empty states: "Nobody has a code yet.", "No songs yet.", "No devices yet."

- [ ] **Step 1:** Each task starts with tests for the texts above, the calls made by each button, a failed call showing its message, and Escape closing a dialog.
- [ ] **Step 2:** Run `npm --prefix web test`. Expected: the new tests fail.
- [ ] **Step 3:** Implement, run again, and run `npm --prefix web run build`. Expected: pass.
- [ ] **Step 4:** The planner looks at the pages at 390 and 1280 px wide.
- [ ] **Step 5:** Commit each task on its own.

### Task 9: Whole flow and guides (planner)

**Files:** Modify `web/e2e/app.spec.ts`, `README.md`, `docs/setup-nas.md`, `docs/deployment.md`, `start.ps1`.

- [ ] **Step 1:** Replace `friend` in the browser tests, which signs in a second person, by an owner on a second device. Add one test: the owner makes a code; the test activates it on the app port, adds a link and lets the stand-in worker finish; the pages then show one device, one song and one play.
- [ ] **Step 2:** `start.ps1` sets `STEMAPP_APP_PORT` to `$Port + 1`.
- [ ] **Step 3:** Guides: letting people in is now done with codes; the app port must never be forwarded on the router; `new-app-key` is needed only from stage 3 on.
- [ ] **Step 4:** Run all tests of stage 1's Tasks 1 and 3 again, including Docker and the browser. Expected: pass.
- [ ] **Step 5:** Commit `docs: people get in with codes`, then the whole-branch review.
