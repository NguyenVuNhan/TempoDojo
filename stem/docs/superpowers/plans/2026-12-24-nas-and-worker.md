# NAS Service and PC Worker Implementation Plan

> **For agentic workers:** Execute with superpowers:subagent-driven-development, with the owner's `gemini-execution` skill replacing the implementer step. **[Gemini]** tasks go to `gemini-helium-high`, one Orca worktree each (Codex Sol if its quota runs out). **[Planner]** tasks involve packaging, security, audio judgment or real devices. **[Owner]** steps need the owner. Gemini writes tests but never runs them; the planner runs every test, reviews every diff and makes every commit. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Songs, sign-in and playing move to the always-on NAS, while the PC only splits songs and finds beats, for the owner, a few invited people on iPhone, iPad, Android and PC.

**Architecture:** One Python package with two entry points. `stemapp.nas` (FastAPI, SQLite and song folders, no AI packages) runs in a container on a Synology NAS. `stemapp.worker` runs on the PC, asks the NAS for jobs over https, and uploads results as checksummed 5-second pieces that go live in one step. The browser player is unchanged at its core, and gains a smaller AAC copy of each piece, a cache on the device, and Safari support.

**Tech Stack:** Python 3.12, FastAPI, SQLite (stdlib), scrypt (stdlib), httpx, the existing torch stack on the PC only; React, Vite, Web Audio, Cache Storage; Docker; pytest, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-24-nas-and-worker-design.md`, on top of `2026-12-23-stem-practice-player-design.md`.

## Evidence behind the choices

Throwaway test on 2026-12-24 with Test song pieces, decoded by Chrome's `decodeAudioData`:
- AAC in `.m4a` from ffmpeg's `aac` at 128 kbit/s, each piece encoded with 4,096 extra real frames on both sides: no offset, no sample drift, no gap at joins. 0.61 Mbit/s for all six parts, about 22 ms to decode a piece.
- MP3 worked too, at 0.81 Mbit/s. AAC is smaller, so use AAC.
- **Not proven: Safari.** Tasks 1–3 settle it, and Task 3 is a gate.

## Global Constraints

- Python 3.12. The NAS service installs and runs on Linux x64 without torch, numpy, soundfile, audio-separator or beat-this, and without AVX.
- Existing pins in `pyproject.toml` stay exactly as they are, but move to the worker's dependencies.
- Parts, in this order everywhere: `vocals, drums, bass, guitar, piano, other`. Audio is 44,100 Hz stereo. A piece is 220,500 frames.
- Small copy: AAC 128 kbit/s in `.m4a`, `SMALL_PAD = 4096` frames on both sides (silence at the song's own ends).
- Queue numbers: ask for work every 5 s; report at least every 15 s; job lost after 5 min of silence; failed after 3 lost jobs; step limit 20 min; "Waiting for the PC" after 60 s of silence.
- Accounts: password at least 10 characters; link valid once and for 7 days; sign-in lasts 90 days after last use. Upload limit 300 MB. Device cache about 1 GB.
- Passwords, links, sessions and the worker's key are stored only as hashes and never logged.
- Targets: Chrome on Windows and Android, Safari on iOS and iPadOS 17 or newer. Touch targets at least 44 px.
- Every request needs a signed-in person or the worker's key, except static files and the sign-in, set-up and join routes.
- Nothing is published, uploaded to a public address, or changed on the NAS or router without the owner's OK at that moment. Test pages use generated audio, never the owner's songs.
- Tests never use the owner's library, models or NAS, except steps marked **manual**.
- Existing tests keep passing, or are moved with their behaviour. Commit after every task.

## Review Focus

1. Two people change the same song's settings at once: neither sees the other's. (Task 6)
2. A sign-in expires in the middle of a song: loaded music keeps playing, and unsaved changes are saved after signing in again. (Task 11)
3. A song with silence, or shorter than one piece: the small copy plays from start to end at the right length. (Task 1)
4. The iPhone refuses or clears its storage, or is in private browsing: the song still plays. (Task 12)
5. The PC restarts by itself during a split: the song is picked up again without the owner doing anything. (Task 8)

## File Structure

```
server/stemapp/
  shared.py          PARTS, piece sizes, PROTOCOL, expected_files()
  beat_repair.py     unchanged; used by the NAS when a song is read
  nas/
    config.py        settings from the environment
    db.py            opens app.db, creates tables, daily backup copy
    people.py        accounts, links, sessions, throttling
    library.py       song folders (moved; settings leave it)
    settings.py      one person's settings for one song
    queue.py         jobs, expiry, staging and finishing results
    imports.py       takes in songs from the old library
    app.py           create_app: guards, static files, wiring
    routes_people.py, routes_songs.py, routes_worker.py
    __main__.py
  worker/
    config.py, audio.py, split_cli.py, beats_cli.py, fetch_models.py   (moved)
    small.py         makes the small copy
    process.py       source file -> result folder (from jobs.py)
    client.py        talks to the NAS
    loop.py          ask, process, upload, resume
    export.py        packs the old library for the NAS
    __main__.py
server/tests/nas/, server/tests/worker/
web/src/
  session.ts         who is signed in; reacts to 401
  audio/pieces.ts    piece addresses, unpacking, trimming, quality choice
  audio/keep.ts      the audio kept on the device
  screens/SignIn.tsx, Join.tsx, People.tsx, Menu.tsx
deploy/
  Dockerfile, compose.yaml, install-worker.ps1, probe/, nginx/, dsm/, windows/
docs/setup-nas.md
```

---

# Part A: settle the unknowns

### Task 1: Small copy of a part [Planner]

**Files:** Create `server/stemapp/small.py` (Task 4 moves it), `server/tests/test_small.py`.

**Interfaces:** Produces
```python
SMALL_PAD = 4096
def write_small_pieces(part_dir: Path, out_dir: Path, frames: int) -> None  # NNNN.flac -> NNNN.m4a
def write_calibration(path: Path) -> None  # 0.5 s of silence, one full-scale sample at frame SMALL_PAD
```

- [ ] **Step 1: Write failing tests.** Decode results with ffmpeg to PCM, find the offset from the calibration file, trim, and assert:
  - `test_pieces_line_up`: noise bursts at frames 1,000, 220,400 and 220,600 of a 3-piece part come back within 1 frame.
  - `test_no_gap_at_joins`: a 440 Hz sine across 3 pieces; around both joins the signal-to-error ratio over 600 frames is within 3 dB of the ratio elsewhere.
  - `test_short_song`: a 10,000-frame part gives one file; the trimmed length is at least 10,000 frames.
  - `test_silence`: a silent part gives files that decode to silence.
- [ ] **Step 2: Run** `uv run pytest -q server/tests/test_small.py`. Expected: import error.
- [ ] **Step 3: Implement**, holding at most three pieces in memory. ffmpeg arguments: `-f s16le -ar 44100 -ac 2 -i - -c:a aac -b:a 128k -movflags +faststart`.
- [ ] **Step 4: Run again.** Expected: 4 passed. Commit `feat: make a small copy of each part`.

### Task 2: The browser plays either size [Planner]

**Files:** Create `web/src/audio/pieces.ts`, `pieces.test.ts`, `web/public/check.flac` (0.2 s tone), `web/public/check.m4a` (from `write_calibration`). Modify `web/src/audio/loader.ts`, `engine.ts`, `web/src/api.ts` and their tests.

**Interfaces:** Produces
```ts
export type Quality = 'full' | 'small';
export type PieceUrl = (part: Part, index: number, quality: Quality) => string;  // .flac or .m4a
/** Frames of delay this browser adds to our .m4a files; null if it can't unpack them. */
export function smallOffset(context: BaseAudioContext, file: ArrayBuffer): Promise<number | null>;
export function canUnpack(context: BaseAudioContext, file: ArrayBuffer): Promise<boolean>;
export function trimSmall(left: Float32Array, right: Float32Array, offset: number, frames: number): Int16Array;
export function chooseQuality(near: boolean, full: boolean, small: boolean): Quality;
```
`EngineOptions` gains `near: boolean`. The engine runs both checks before the loader starts.

- [ ] **Step 1: Write failing tests:** `smallOffset` finds the loudest sample at `4096 + 0`, `+ 1024` and `+ 2112` and returns 0, 1024, 2112; rejects return null. `trimSmall` returns interleaved audio starting at `offset + 4096`, zero-filled if the file is short. `chooseQuality`: near and full gives `full`; near without full gives `small`; far with small gives `small`; far without small but with full gives `full`; neither throws `This browser can't play this song.` The loader asks for the chosen size, and still passes all its existing tests.
- [ ] **Step 2: Run** `npx vitest run src/audio`. Expected: new tests fail.
- [ ] **Step 3: Implement**, then run Vitest and `npx tsc --noEmit`. Expected: all pass.
- [ ] **Step 4: Commit** `feat: play full or small pieces`.

### Task 3: Device check, and the gate [Planner + Owner]

**Files:** Create `web/check.html`, `web/src/check.ts`, `server/tests/make_check_song.py` (5 min of generated drums, chords and tones in six parts, both sizes, with a known 120 to 90 BPM change). All removed after the gate.

- [ ] **Step 1: Build a page** that uses the real `PlayerEngine` and shows, large enough to read aloud: browser version; can unpack full; can unpack small and its offset; storage allowed; then buttons for each size and for 100, 70 and 50%, a loop button, dropout count, "loading" count and time played. Dropouts are counted in the page from late position reports.
- [ ] **Step 2: Check on PC Chrome and with Playwright's WebKit** as a rehearsal. Neither replaces a real device.
- [ ] **Step 3: Ask the owner how to give the device an https address:** a temporary Cloudflare test address (public while it runs, generated audio only), or Tailscale on the device. Do nothing until they choose.
- [ ] **Step 4: [Owner, manual]** On a real iPhone and iPad: 5 minutes at 100%, 1 minute each at 70% and 50%, a loop, silent switch on, lock and unlock, switch apps. Repeat on the owner's Android phone.
- [ ] **Step 5: Gate.** Record results in the ledger.
  - Small plays cleanly on all: continue.
  - Full fails on Safari: continue; `chooseQuality` already covers it.
  - Dropouts: try `split: true`; if it helps, use it on those devices.
  - Small can't be unpacked, or dropouts remain: stop and bring the owner options before any further task.
- [ ] **Step 6: Stop the temporary address, remove the check page, commit** `chore: record device check`.

### Task 4: Network check on the NAS [Planner + Owner]

Independent of Tasks 5–12, which can go ahead meanwhile.

**Files:** Create `deploy/probe/probe.py` (standard library only), `deploy/probe/compose.yaml`, `docs/setup-nas.md` (first part: Synology address, certificate, reverse proxy, router).

- [ ] **Step 1: Build a probe** behind a random path: a page with buttons to upload 300 MB of zeros (counted, thrown away), download 50 MB with the speed shown, and list the request headers received.
- [ ] **Step 2: Write the owner's steps**, checked against Synology's current documentation: a free `synology.me` name and wildcard certificate, a reverse proxy rule to `127.0.0.1:8420`, headers `X-Real-IP $remote_addr` and `Host`, one router port to the rule, and how to undo it all.
- [ ] **Step 3: [Owner, manual]** Follow them. From mobile data: open the page, upload, download, and open the bare public address, which must not show the NAS's own pages. From the studio Wi-Fi: open the same address.
- [ ] **Step 4: Decide with the results.** Shared public address: stop and discuss Cloudflare. Upload fails: Task 7 adds 20 MB parts. Not reachable from inside: add the local name step to `setup-nas.md`. Upload speed under 3 Mbit/s: tell the owner what to expect.
- [ ] **Step 5: Remove the probe from the NAS. Commit** `docs: NAS address set-up`.

---

# Part B: the NAS service

### Task 5: Two packages in one project [Planner]

**Files:** Modify `pyproject.toml`, `uv.lock`; move files as in File Structure; create `server/stemapp/shared.py`, `server/tests/test_shared.py`. Delete nothing until its replacement passes; `jobs.py`, `api.py` and `__main__.py` stay until Tasks 7–8 replace them.

**Interfaces:** Produces
```python
PARTS: tuple[str, ...]; SAMPLE_RATE = 44100; PIECE_FRAMES = 220500; PROTOCOL = 1
def expected_files(frames: int) -> set[str]
# "beats.json", "peaks.json", "parts/<part>/NNNN.flac", "small/<part>/NNNN.m4a"
```

- [ ] **Step 1: Test** `expected_files(220501)` has 26 entries (2 + 6×2×2) and `expected_files(1)` has 14.
- [ ] **Step 2: Test** `test_nas_needs_no_ai_packages`: in a subprocess that blocks `torch, numpy, soundfile, audio_separator, beat_this` through `sys.meta_path`, `import stemapp.nas` and `stemapp.beat_repair` succeed.
- [ ] **Step 3: Split dependencies:** base is `fastapi, uvicorn, python-multipart, mutagen`; extra `worker` holds everything else plus `httpx`. Add `sys_platform == 'linux' and platform_machine == 'x86_64'` to `tool.uv.environments`.
- [ ] **Step 4: Run** `uv sync --extra worker` and the full suite. Expected: all existing tests pass from their new places. Commit `refactor: separate NAS and worker code`.

### Task 6: People, sign-in and personal settings [Planner: security]

**Files:** Create `nas/db.py`, `nas/people.py`, `nas/settings.py`, `nas/routes_people.py`; tests in `server/tests/nas/`.

**Interfaces:** Produces
```python
class Person(NamedTuple): id: int; name: str; owner: bool
class People:
    def setup_code(self) -> str | None            # None once an owner exists
    def create_owner(self, code: str, name: str, password: str) -> Person
    def add(self, name: str) -> tuple[Person, str]          # the link's secret
    def new_link(self, person_id: int) -> str               # signs out all their devices
    def check_link(self, secret: str) -> str | None         # the person's name
    def join(self, secret: str, password: str) -> Person
    def sign_in(self, name: str, password: str, address: str) -> str   # session secret; raises Throttled(seconds) or WrongSignIn
    def who(self, session: str) -> Person | None            # extends the 90 days, at most once an hour
    def sign_out(self, session: str) -> None
    def remove(self, person_id: int) -> None                # the owner can't be removed
class Settings:
    def get(self, person_id: int, song_id: str) -> dict     # defaults if none
    def change(self, person_id: int, song_id: str, changes: dict) -> None
    def forget_song(self, song_id: str) -> None
```
Routes: `POST /api/setup {code,name,password}`, `POST /api/sign-in {name,password}`, `POST /api/sign-out`, `GET /api/me -> {name, owner}`, `POST /api/join/check {secret}`, `POST /api/join {secret,password}`; owner only: `GET|POST /api/people`, `POST /api/people/{id}/link`, `DELETE /api/people/{id}`. Links look like `https://<address>/#/join/<secret>`, so the secret never reaches a log.

- [ ] **Step 1: Write failing tests** with a fake clock:
  - Passwords: 9 characters refused, 10 accepted; `app.db` contains no password, link, session or key in plain text.
  - Links: work once; fail after 7 days; a new link cancels the old one and every session.
  - Sessions: valid on day 89, invalid 90 days after last use; use on day 60 extends them.
  - Names: trimmed, compared without case, unique. Wrong name and wrong password give the same answer, `That name and password don't match.`, and both do the slow hash.
  - Throttling: after 5 failures from one address, waits of 1, 2, 4 … up to 900 s for that address. Failures spread over many addresses slow one account by at most 30 s per try.
  - Cookie: `__Host-session`, `HttpOnly; Secure; SameSite=Lax; Path=/`.
  - Sign-ins, failed sign-ins and account changes are logged with the name and address, and the log contains no password, link, session or key.
  - Members get 403 on all people routes; signed-out visitors get 401.
  - Settings: two people changing the same song at the same time from two threads each keep exactly their own values; changes merge; removing a person removes their settings only.
- [ ] **Step 2: Run them.** Expected: fail.
- [ ] **Step 3: Implement.** `hashlib.scrypt(n=2**15, r=8, p=1, maxmem=64 MiB)`, one hash at a time under a lock because memory is short. Secrets are `secrets.token_urlsafe(32)`, stored as SHA-256. SQLite with foreign keys on, one connection per thread. `db.py` copies the database to `backup/app.db` with SQLite's backup call at start and daily.
- [ ] **Step 4: Run.** Expected: pass. Commit `feat: accounts, sign-in and personal settings`.

### Task 7: Songs service with permissions [Gemini, after Task 6]

**Files:** Create `nas/config.py`, `nas/app.py`, `nas/routes_songs.py`, `nas/__main__.py`; modify `nas/library.py`; move `test_api.py` and `test_library.py` to `server/tests/nas/` and extend them.

**Interfaces:** Consumes Tasks 5–6. Produces
```python
class Config: data_dir: Path; address: str; proxy: str; port: int = 8420   # STEMAPP_DATA, STEMAPP_ADDRESS, STEMAPP_PROXY
def create_app(config: Config, library, people, settings, queue, web_dir: Path | None) -> FastAPI
def person(request) -> Person; def owner(request) -> Person               # FastAPI dependencies
```
`queue` needs only `add(song_id)`, `cancel(song_id)` and `worker_state()`; tests use a stand-in until Task 8 provides the real one.
- `GET /api/songs -> {songs: [...], worker: "ok" | "away" | "outdated"}`
- `GET /api/songs/{id} -> {song, beats, peaks, state, near: bool}`; `state` is the asker's own.
- `GET /api/songs/{id}/parts/{part}/{n}.flac` and `/small/{part}/{n}.m4a`, both `Cache-Control: no-store` (the app keeps its own copy).
- Existing add, rename, delete, retry and state routes; rename, delete and retry are for the owner.

- [ ] **Step 1: Write failing tests:**
  - A loop over every route in `app.routes`: signed out gives 401, except an exact allow-list of static files, `/api/setup`, `/api/sign-in`, `/api/join`, `/api/join/check`; `/worker/*` needs the worker's key, and a person's session is refused there.
  - Members get 403 for rename, delete and retry.
  - Hosts: only the configured address and `localhost`; a change from another origin gives 403.
  - `near` is true for private addresses and for the studio's own public address (looked up from the configured name, kept 10 min), otherwise false. `X-Real-IP` counts only when the connection comes from `config.proxy`.
  - 300 MB + 1 byte gives 413 `This file is too big. The limit is 300 MB.`, whether or not the length is announced, and leaves no folder behind.
  - Deleting while a piece is being read succeeds on Linux; the next piece gives 404 `This song was deleted.`; everyone's settings for it are gone.
- [ ] **Step 2: Implement; run** `uv run pytest -q server/tests/nas`. Expected: pass. Commit `feat: songs service with permissions`.

### Task 8: Queue and worker routes [Planner]

**Files:** Create `nas/queue.py`, `nas/routes_worker.py`, `server/tests/nas/test_queue.py`, `test_routes_worker.py`.

**Interfaces:** Produces (all need `Authorization: Bearer <key>`)

| Route | Body | Answers |
|---|---|---|
| `POST /worker/claim` | `{protocol, have: songId or null}` | 200 `{job, song, source, fresh}`; 204 nothing to do; 409 wrong version, which the worker logs before asking again every 60 s |
| `GET /worker/jobs/{job}/source` | | the file |
| `POST /worker/jobs/{job}/progress` | `{progress}` | 204; 410 `{reason: "deleted" or "lost"}` |
| `GET /worker/jobs/{job}/files` | | `{path: sha256}` already received |
| `PUT /worker/jobs/{job}/files/{path}` | bytes, `X-Sha256` | 204; 422 wrong checksum or a path outside `expected_files` |
| `POST /worker/jobs/{job}/finish` | `{frames, files: {path: sha256}}` | 204; 409 `{missing: [...]}` |
| `POST /worker/jobs/{job}/fail` | `{reason: "unreadable", "split", "beats", "disk" or "slow"}` | 204 |

`fresh` is false when pieces from an earlier upload of this same result are kept. The key is made with `python -m stemapp.nas new-worker-key`, which prints it once and replaces the old one.

- [ ] **Step 1: Write failing tests** with a fake clock:
  - Oldest waiting first; one job at a time; a lost job goes to the front.
  - 4 min 59 s of silence keeps the job; 5 min loses it. The third loss fails the song with `The PC stopped three times while working on this song.`
  - A claim while a job is active means the PC restarted: the old job is lost at once and counted.
  - `have` naming a waiting song returns that song first, keeps its received pieces, and resets the count. Otherwise old pieces are cleared.
  - Every call with an old job number gives 410 and changes nothing, including a `finish` after a newer job finished.
  - `finish` with a missing or damaged piece leaves the song not ready and names the piece. When complete, the folder goes live by rename, so a reader sees all of it or none. A crash between renames is completed or undone at the next start.
  - Paths with `..`, a drive letter, a backslash or an unknown part give 422 and write nothing.
  - Disk full during a piece gives 507 and leaves ready songs readable.
  - `worker` is `away` after 60 s, `outdated` after a 409, `ok` after a good claim.
- [ ] **Step 2: Implement.** Received files go to `songs/<id>/.incoming/`; jobs are in `app.db`.
- [ ] **Step 3: Run.** Expected: pass. Commit `feat: job queue for the PC worker`.

### Task 9: The PC worker [Planner]

**Files:** Create `worker/process.py`, `client.py`, `loop.py`, `__main__.py`, tests in `server/tests/worker/`; then remove `jobs.py`, `api.py` and the old `__main__.py`, whose tests move to the part that replaced them.

**Interfaces:** Consumes the Task 8 table and `write_small_pieces`. Produces
```python
def make_result(source: Path, out_dir: Path, models_dir: Path, on_progress, stop: Event) -> int   # frames; raises Failed(reason)
class Nas: claim, download, progress, received, put, finish, fail   # one per route; retries 1, 2, 4 … 60 s on network errors
def run_once(nas: Nas, work_dir: Path, models_dir: Path) -> bool    # True if it did something
```
Settings: `STEMAPP_NAS` (must start with `https://`, except `http://localhost`), `STEMAPP_WORKER_KEY_FILE`, `STEMAPP_MODELS` (default `E:\stem-ai-library\models`), `STEMAPP_WORK`.

- [ ] **Step 1: Write failing tests** against the real NAS app on a local port, with fake split and beats:
  - A song goes from added to ready, and all expected files match.
  - Network down during the split: the split finishes, the result is uploaded later, and split ran once.
  - Network down after 10 uploaded pieces: only the rest are sent, and split ran once.
  - Same, but down for 6 minutes on the fake clock: still split once.
  - Deleted during the split: stops within 20 s and removes its folder.
  - Killed during the split and started again: the song still ends ready.
  - A step over the limit: its process is ended and `slow` is reported.
  - A result whose `result.json` marker is missing is never uploaded.
  - The key never appears in the log.
- [ ] **Step 2: Implement.** Reuse `_run_subprocess` and the four steps of `jobs.py`; add the small copy (progress 91–99). `result.json` is written last.
- [ ] **Step 3: Run the server suite. Manual:** process one of the owner's songs from a copy against a local NAS service and compare beats with the library. Expected: 14 beats in 102.6–107.03 s, longest gap 1.0 s. Commit `feat: PC worker`.

---

# Part C: the app

### Task 10: Sign-in and people screens [Gemini, after Task 6]

**Files:** Create `web/src/session.ts`, `screens/SignIn.tsx`, `Join.tsx`, `People.tsx`, `Menu.tsx` and tests; modify `App.tsx`, `api.ts`, `styles.css`. Split into two briefs: session with SignIn and Join; then People with Menu.

**Interfaces:** Produces `useSession(): { me: {name: string; owner: boolean} | null; loading: boolean; expired: boolean; signedIn(me): void; signOut(): Promise<void> }`. Any 401 sets `expired`.

- [ ] **Step 1: Write failing tests:** signed out shows sign-in; first run shows set-up with the code field; `#/join/<secret>` shows `Welcome, <name>. Choose a password.` and clears the secret from the address bar; a used link shows `This link has expired or was already used. Ask for a new one.`; People is absent for members; add shows a link with a Copy button; remove asks first and says their settings will be deleted; fields use `autocomplete` `username`, `current-password` and `new-password`.
- [ ] **Step 2: Implement; run Vitest and types.** Expected: pass. Commit `feat: sign-in and people screens`.

### Task 11: Library and player with the new service [Gemini]

**Files:** Modify `Library.tsx`, `useSong.ts`, `api.ts`, `loader.ts` and their tests.

- [ ] **Step 1: Write failing tests:**
  - `worker: "away"` shows `Waiting for the PC` on waiting songs; `"outdated"` shows `The PC needs updating`; `"ok"` shows `Waiting`.
  - Members see no rename, delete or retry.
  - The delete question says `This removes the song and everyone's settings for it.`
  - Unreachable text everywhere is `Can't reach the app. Check your connection.`
  - 401 on a piece or a save: the player keeps playing what it holds and sign-in opens over it. After the same person signs in, loading resumes and unsaved changes are saved. If a different person signs in, unsaved changes are dropped and the song reloads with their own settings.
  - 404 `This song was deleted.` stops the player and shows that text.
- [ ] **Step 2: Implement; run.** Expected: pass. Commit `feat: library and player use the NAS service`.

### Task 12: Audio kept on the device [Gemini]

**Files:** Create `web/src/audio/keep.ts`, `keep.test.ts`; modify `loader.ts`, `session.ts`, `useSong.ts`.

**Interfaces:** Produces
```ts
export const KEEP_BYTES = 1_000_000_000;
export class KeptAudio {
  get(url: string, load: () => Promise<Response>): Promise<Response>;
  played(songId: string): void;
  onlyThese(songIds: string[]): Promise<void>;   // clears deleted songs
  clear(): Promise<void>;
}
```
- [ ] **Step 1: Write failing tests** with a fake Cache Storage: the second `get` doesn't call `load`; only 200 answers are kept; over the limit, whole songs go, least recently played first, never the current one; `clear` on sign-out and on `expired`-then-different-person; if storage is missing, full, or throws on any call, `get` still returns the loaded audio.
- [ ] **Step 2: Implement** with one cache named `audio-1` and sizes in `localStorage`. **Run.** Expected: pass. Commit `feat: keep played audio on the device`.

### Task 13: iPhone and iPad behaviour [Planner]

**Files:** Modify `engine.ts`, `usePlayer.ts`, `App.tsx`, `PlayerPc.tsx`, `Waveform.tsx`, `styles.css` and tests; `web/index.html` (viewport `viewport-fit=cover`).

- [ ] **Step 1: Write failing tests:** `navigator.audioSession.type` becomes `'playback'` where it exists, before the first play; the context leaving `running` while playing (including Safari's `interrupted`) shows paused at the heard position, and one tap plays from there; returning to a visible page after a stop doesn't start by itself; an iPad (coarse pointer, 1,024 wide) gets the PC layout and an iPhone sideways the phone layout; with a coarse pointer on the PC layout every button and slider is at least 44 px high, and one finger selects, a tap seeks and two fingers zoom.
- [ ] **Step 2: Implement; run Vitest, then Playwright in Chrome and WebKit** at 390×844, 1,024×768 and 1,500×930: no sideways overflow, no control under 44 px on touch. Commit `feat: iPhone and iPad support`.

---

# Part D: put it in place

### Task 14: Container, worker install and guides [Planner]

- [ ] Follow [Docker deployment tasks 1–9](2026-12-24-docker-deployment.md) for packaging, automatic updates, worker installation and guides. This replaces the manual image import.
- [ ] Run deployment task 10 alongside task 16 after the import tools in task 15 are ready. Rehearse on disposable data before migrating the owner's library.

### Task 15: Move the songs over [Planner]

**Files:** Create `worker/export.py`, `nas/imports.py` and tests.

- [ ] **Step 1: Write failing tests:** `python -m stemapp.worker.export <library> <out>` writes `<id>/` with every expected file including small copies, `song.json`, the source, the settings and a checksum list written last; the original library is unchanged (compare hashes before and after). On start, the NAS takes in complete folders from `/data/import`, gives the settings to the owner, skips songs already present, and leaves incomplete ones with a logged reason. Running either twice changes nothing.
- [ ] **Step 2: Implement; run; commit** `feat: move songs from the old library`.

### Task 16: Whole-system checks [Planner + Owner]

- [ ] **Step 1: Playwright** with real NAS and worker processes and fake AI, in Chrome and WebKit: set-up, add a person, join, both play one song with different speeds and loops, member limits, a song added with the worker off, worker started, ready, second opening asks for no audio.
- [ ] **Step 2: Independent review** of the whole branch, with a separate security pass over sign-in, permissions, uploads and paths. Fix what matters.
- [ ] **Step 3: [Owner]** Install on the NAS and PC, export and import the two songs.
- [ ] **Step 4: [Owner, manual]** Go through the spec's "Done when" list, including the network unplugged during splitting and during upload, the invited people on their own devices, and access from outside without signing in.
- [ ] **Step 5:** Record results, update the guides, and use superpowers:finishing-a-development-branch.

## Order

1 → 2 → 3 (gate). Then 5 → 6 → 7 and 8 → 9; 10 can start after 6, and 11 → 12 → 13 after 7 and 10. Then 14 → 15 → 16. Task 4 can happen any time the owner is free, but before 14.
