# Stem Practice Player Implementation Plan

> **For agentic workers:** Execute with superpowers:subagent-driven-development or superpowers:executing-plans, with the owner's `gemini-execution` skill replacing the implementer step. Tasks marked **[Gemini]** go to Gemini 3.8 Flash (High), one Orca worktree each. Tasks marked **[Planner]** involve dependencies, configuration or audio judgment, so the planner does them. Gemini writes tests but never runs them; the planner runs every test and does every commit. Steps use checkbox (`- [ ]`) syntax.

**Goal:** A self-hosted app that splits songs into six parts and lets the owner mute, loop, slow down and play along with a beat-following click, on PC and Android phone.

**Architecture:** A Python server on the PC keeps a folder-based library and processes one song at a time in subprocesses. Parts are stored as 5-second FLAC pieces. In the browser, one AudioWorklet mixes the six parts first and then slows only the stereo mix, so parts cannot drift apart and phone memory stays small. Clicks are added after the slow-down, timed from the same sample counter.

**Tech Stack:** Python 3.12, FastAPI, uvicorn, soundfile, mutagen, audio-separator, beat-this; TypeScript, React, Vite, signalsmith-stretch 1.3.2 (MIT); pytest, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-23-stem-practice-player-design.md`. Mockup: `.superpowers/brainstorm/7055-1798043719/content/player-v3.html`.

## Evidence behind the architecture

Measured on the owner's PC with the real song (`E:\stem-ai-spike\scripts\stretch_test.mjs`):
- Mix-then-slow used about 3% of one core. Ticks landed within 0.5 ms of where they should at 100%, 70% and 50%.
- Signalsmith's delay is 2646 input samples plus 2646 output samples at 44.1 kHz.
- FLAC pieces written by `soundfile` rejoin bit-for-bit. Six parts of this song take 98 MB. ffmpeg's segment writer produces broken headers, so do not use it.

Not yet proven: the phone. Task 6 is the gate.

## Global Constraints

- Python 3.12; `torch==2.7.1`, `torchaudio==2.7.1`, `torchvision==0.22.1` from `https://download.pytorch.org/whl/cu126`; `audio-separator==0.49.1`; `audioread`; `beat-this==1.1.0` from its GitHub archive, pinned to a commit.
- Splitting model: `BS-Roformer-SW.ckpt`. Beat model: `final0`, on the processor, `dbn=False`.
- Parts, in this order everywhere: `vocals, drums, bass, guitar, piano, other`.
- All stored audio is 44,100 Hz, stereo, 16-bit. A piece is 220,500 frames (5 s).
- Library folder defaults to `E:\stem-ai-library`; `STEMAPP_LIBRARY` overrides it.
- The server listens on `127.0.0.1:8420` only.
- Speed is 50–100% in steps of 5. Pitch never changes.
- Loop ranges and edit ranges include the start and exclude the end.
- Phone touch targets are at least 44 px high. Target browsers: Chrome on Windows and Chrome on Android.
- Processing one song at a time. The owner's original file is never modified.
- Tests never use the owner's songs or the real models, except the steps marked **manual**.

## Review Focus

1. A mono or 48 kHz file: plays at the right pitch and speed. (Task 2)
2. File names with accents, emoji, path characters, or no tags: added safely with a readable title. (Task 7)
3. The connection drops mid-song on the phone: playback pauses in place and carries on when it returns. (Task 5)
4. A loop that touches the end of the song, or is one beat long: repeats without a crash or a burst of noise. (Task 3)
5. A song with no detected beats: still plays and loops freely, with no click. (Tasks 5 and 11)

## File Structure

```
pyproject.toml, uv.lock, start.ps1, README.md, .gitignore
server/stemapp/
  config.py      settings
  audio.py       decode, FLAC pieces, waveform peaks
  library.py     song folders and their JSON files
  split_cli.py   subprocess: split one WAV
  beats_cli.py   subprocess: find beats in one WAV
  jobs.py        one-at-a-time queue
  api.py         HTTP routes
  __main__.py    start the server
server/tests/
web/src/
  types.ts, api.ts, beats.ts, useSong.ts, App.tsx, main.tsx, styles.css, Icon.tsx
  audio/mixer.ts, stretcher.ts, clicks.ts, worklet.ts, loader.ts, engine.ts
  audio/vendor/signalsmith-core.js
  screens/Library.tsx, PlayerPc.tsx, PlayerPhone.tsx, Waveform.tsx
web/proof.html, web/src/proof.ts    phone test page (removed in Task 17)
web/e2e/
```

Each song is one folder, `<library>/songs/<id>/`: `source.<ext>`, `song.json`, `beats.json` (detected, never edited), `peaks.json`, `state.json`, `parts/<part>/0000.flac`. No database.

---

### Task 1: Project setup [Planner]

**Files:** Create `pyproject.toml`, `.gitignore`, `web/package.json`, `web/vite.config.ts`, `web/tsconfig.json`, `web/index.html`, `web/src/main.tsx`, `web/src/styles.css` (the mockup's colours and base styles), `web/src/types.ts`, `web/src/audio/vendor/signalsmith-core.js`, `web/src/audio/vendor/LICENSE`, `server/stemapp/__init__.py`, `server/stemapp/config.py`, `server/tests/test_config.py`

**Produces:**
- `config.Settings(library_dir: Path, models_dir: Path, host="127.0.0.1", port=8420)`; `config.load_settings() -> Settings`. `models_dir` is `<library_dir>/models`.
- `types.ts`:

```ts
export const PARTS = ['vocals','drums','bass','guitar','piano','other'] as const;
export type Part = (typeof PARTS)[number];
export const SAMPLE_RATE = 44100, PIECE_FRAMES = 220500, PEAKS_PER_SECOND = 50;
export type Beat = { t: number; down: boolean };            // seconds
export type Range = { a: number; b: number };               // seconds
export type SongStatus = 'waiting' | 'splitting' | 'ready' | 'failed';
export type Song = { id: string; title: string; artist: string; duration: number; frames: number;
  status: SongStatus; progress: number; error: string | null; addedAt: string };
export type SongState = { speed: number; click: boolean; clickVolume: number;
  loop: (Range & { on: boolean }) | null; parts: Record<Part, { volume: number; mute: boolean }>;
  beats: Beat[] | null };                                    // null = use detected beats
export type SongDetail = { song: Song; beats: Beat[]; peaks: Record<Part, number[]>; state: SongState };
```

- `signalsmith-core.js`: default export is the Emscripten factory `() => Promise<Module>`.

- [ ] **Step 1:** Create the uv project with the pinned dependencies above plus `fastapi`, `uvicorn`, `python-multipart`, `mutagen`, `imageio-ffmpeg`; dev: `pytest`, `httpx`. Route only the torch packages to the CUDA index. Commit the lockfile.
- [ ] **Step 2:** Create the web project: `react`, `react-dom`; dev: `vite`, `@vitejs/plugin-react`, `typescript`, `vitest`, `jsdom`, `@testing-library/react`, `@playwright/test`. Set `worker.format: 'es'`, proxy `/api` to `127.0.0.1:8420`, and `preview.allowedHosts: ['.ts.net']`.
- [ ] **Step 3:** Make the vendored core: take `SignalsmithStretch.mjs` 1.3.2 up to `function registerWorkletProcessor`, then append `export default SignalsmithStretch;`. Include the MIT licence text and a header naming source and version.
- [ ] **Step 4:** Write `test_config.py`: default library is `Path(r"E:\stem-ai-library")`; `STEMAPP_LIBRARY` overrides it; host is `127.0.0.1`. Implement `config.py`.
- [ ] **Step 5:** Run `uv run pytest`, `npm run build` and `uv run python -c "import torch; print(torch.cuda.is_available())"`. Expected: pass, builds, `True`.
- [ ] **Step 6:** Commit.

### Task 2: Audio files [Gemini]

**Files:** Create `server/stemapp/audio.py`, `server/tests/test_audio.py`

**Produces:**
- `class UnreadableAudio(Exception)`
- `decode_to_wav(src: Path, dst: Path) -> int`: frames written; uses the `imageio_ffmpeg` binary; raises `UnreadableAudio` if ffmpeg fails or yields no audio.
- `write_pieces(wav: Path, out_dir: Path, frames: int) -> None`: writes `0000.flac`, `0001.flac`… of 220,500 frames with `soundfile`; pads with silence or trims to exactly `frames`.
- `compute_peaks(wavs: dict[str, Path]) -> dict[str, list[int]]`: 50 values per second per part, 0–99, square-root scaled, against the loudest value across all parts.

- [ ] **Step 1:** Write tests with generated sine WAVs:

```python
def test_mono_48k_becomes_stereo_44k(tmp_path):      # 2.0 s, 440 Hz, mono, 48 kHz
    frames = decode_to_wav(src, dst)
    assert abs(frames - 88200) <= 2
    data, sr = sf.read(dst, always_2d=True); assert sr == 44100 and data.shape[1] == 2
    assert abs(dominant_hz(data[:, 0], sr) - 440) < 2

def test_text_file_is_unreadable(tmp_path):           # b"not audio" named x.mp3
    with pytest.raises(UnreadableAudio): decode_to_wav(src, dst)

def test_pieces_rejoin_exactly(tmp_path):             # 12 s of seeded int16 noise
    write_pieces(wav, out, frames=529200)
    assert [p.name for p in sorted(out.iterdir())] == ["0000.flac", "0001.flac", "0002.flac"]
    assert np.array_equal(np.concatenate([read(p) for p in sorted(out.iterdir())]), original)

def test_pieces_pad_to_requested_length(tmp_path):    # 1 s input, frames=50000 -> total 50000, tail zeros
def test_peaks_length_and_scale(tmp_path):            # 2 s loud + 2 s silent -> 100 values each; max 99; silent all 0
```

- [ ] **Step 2:** Run `uv run pytest server/tests/test_audio.py`. Expected: import failure.
- [ ] **Step 3:** Implement the three functions. **Step 4:** Rerun; expected: all pass. **Step 5:** Commit.

### Task 3: Part mixer [Gemini]

**Files:** Create `web/src/audio/mixer.ts`, `web/src/audio/mixer.test.ts`

**Consumes:** `types.ts`.

**Produces:** a pure class, with no Web Audio, usable inside a worklet:

```ts
export type ReadResult = { frames: number; wrapped: boolean };
export class PartMixer {
  constructor(totalFrames: number, pieceFrames?: number);
  position: number;                                     // next song frame to read
  addPiece(index: number, parts: Int16Array[]): void;   // six interleaved stereo arrays, PARTS order
  dropPiece(index: number): void;
  hasPiece(index: number): boolean;
  setGains(gains: number[]): void;                      // six linear gains
  setLoop(loop: { a: number; b: number } | null): void; // frames
  seek(frame: number): void;
  read(n: number, left: Float32Array, right: Float32Array): ReadResult | null; // null = a needed piece is missing; nothing advances
}
```

Rules: gain changes ramp linearly over 441 frames. On reaching `b`, continue from `a` and crossfade 220 frames of the audio after `b` into the audio from `a`; frames past the song's end count as silence. If a piece needed only for the crossfade tail is missing, treat the tail as silence. A loop shorter than 440 frames skips the crossfade. At the song's end with no loop, `read` returns fewer frames, then `{ frames: 0, wrapped: false }`. Setting a loop never moves the position; a position at or past `b` plays on without looping.

- [ ] **Step 1:** Write tests using `pieceFrames = 1000` and constant-value parts:
  - `sums parts with gains`: values 0.1 and 0.2, others 0, gains 1 and 0.5, gives 0.2 (±0.001) after the ramp.
  - `mute ramps without a jump`: the largest step between neighbouring samples is < 0.001 for a 0.2 signal going to gain 0.
  - `read across pieces is continuous`: a ramp signal over two pieces has no gap at the join.
  - `returns null and holds position when a piece is missing`, then succeeds after `addPiece`.
  - `wraps`: loop 500–900, position 850, read 100: `wrapped` is true and position is 550.
  - `loop to the song's end` and `loop of 50 frames read in 128s`: all samples finite and within ±1.
  - `end of song returns a short read, then 0`.
- [ ] **Step 2:** `npx vitest run src/audio/mixer.test.ts` fails. **Step 3:** Implement without allocating inside `read`. **Step 4:** Passes. **Step 5:** Commit.

### Task 4: Slow-down, click and worklet [Planner]

**Files:** Create `web/src/audio/stretcher.ts`, `web/src/audio/clicks.ts`, `web/src/audio/worklet.ts`, `web/src/audio/stretcher.test.ts`, `web/src/audio/clicks.test.ts`

**Consumes:** `PartMixer`, the vendored core.

**Produces:**
- `Stretcher.create(sampleRate: number, split?: boolean): Promise<Stretcher>` with `inputLatency`, `outputLatency` (frames), `reset()`, `process(inL, inR, nIn, outL, outR, nOut)`. `split` selects `_configure(2, 5292, 1323, true)`; the default is `_presetDefault`.
- `ClickTrack` with `setBeats(frames: Int32Array, downs: Uint8Array)`, `setVolume(v)`, `reset()`, `onRead(fromFrame, count, fedBefore)`, `render(outL, outR, fedBefore, fedAfter)`.
- Worklet processor `stem-player`, with these messages:

```ts
type ToWorklet =
  | { type: 'init'; totalFrames: number; split: boolean } | { type: 'piece'; index: number; parts: Int16Array[] }
  | { type: 'drop'; index: number } | { type: 'play' } | { type: 'pause' } | { type: 'seek'; frame: number }
  | { type: 'speed'; value: number } | { type: 'gains'; values: number[] }
  | { type: 'loop'; loop: { a: number; b: number } | null }
  | { type: 'beats'; frames: Int32Array; downs: Uint8Array } | { type: 'click'; volume: number }; // 0 = off
type FromWorklet =
  | { type: 'ready' } | { type: 'ended' } | { type: 'buffering'; index: number }
  | { type: 'position'; heard: number; reading: number; contextTime: number; wraps: number }; // about every 20 ms
```

**Timing rule:** count every input frame fed to the stretcher (`fed`). A beat read when the count was `f` is heard once `fed` reaches `f + inputLatency`, then `outputLatency` output frames later. The `heard` position uses the same rule through a short history of (`fed`, song frame). This stays correct across loops and speed changes. A beat exactly at `a` clicks on every pass; one exactly at `b` does not.

Clicks: 40 ms decaying sine, 1760 Hz on bar starts and 1100 Hz otherwise. Output is mix × 0.8 plus clicks, clamped to ±1.

- [ ] **Step 1:** Write `stretcher.test.ts` in Vitest's node environment: noise ticks every 22,050 frames, at speeds 1, 0.7 and 0.5. Each output tick is centred within 1 ms of `(frame + inputLatency) / speed + outputLatency`.
- [ ] **Step 2:** Write `clicks.test.ts`: at 0.7, click starts fall within 1 ms of the ticks above; looping a range whose `a` is a beat gives one click per pass at the seam; a speed change between two beats keeps the 1 ms limit; volume 0 is silent.
- [ ] **Step 3:** Run; both fail. Implement. Pull `floor(carry + n × speed)` input frames per block and keep the fraction. If the mixer returns `null`, output silence, hold everything and send `buffering`. `seek` resets the stretcher and clicks. Allocate nothing per block.
- [ ] **Step 4:** Tests pass. Commit.

### Task 5: Loader and engine [Planner]

**Files:** Create `web/src/audio/loader.ts`, `web/src/audio/engine.ts`, `web/src/audio/loader.test.ts`, `web/src/audio/engine.test.ts`

**Produces:**

```ts
export type PieceUrl = (part: Part, index: number) => string;
export function wantedPieces(reading: number, loop: {a:number;b:number}|null, totalFrames: number): number[]; // most urgent first, at most 8
export class PlayerEngine extends EventTarget {        // events: 'change', 'ended', 'wrapped', 'error'
  static create(opts: { frames: number; pieceUrl: PieceUrl; split?: boolean }): Promise<PlayerEngine>;
  readonly playing: boolean; readonly buffering: boolean;
  play(): Promise<void>; pause(): void; seek(seconds: number): void; position(): number; // seconds, as heard now
  setSpeed(percent: number): void; setGains(g: Record<Part, number>): void;
  setLoop(r: Range | null): void; setBeats(b: Beat[]): void; setClick(volume: number): void;
  dispose(): void;
}
```

- `wantedPieces`: the current piece, the next three in playing order (following a loop back to its start), the loop's first two, then the one behind. Duplicates removed.
- Decode with `decodeAudioData` in a 44,100 Hz `AudioContext`, convert to Int16, transfer to the worklet, and drop pieces no longer wanted. At most 8 pieces are held, about 42 MB.
- `position()` extrapolates from the last report and subtracts `outputLatency`.

- [ ] **Step 1:** Test `wantedPieces`: mid-song; near the end; a loop inside one piece; a loop spanning pieces 2–9 while reading 9, which wants 9, 2, 3, 4 first; never more than 8.
- [ ] **Step 2:** Test the loader with a fake `fetch`: a failed piece is retried after 0.5, 1, 2, then every 4 s until it works, and `buffering` clears without a seek; a 404 raises `error` and stops retrying.
- [ ] **Step 3:** Test the engine with a fake worklet port: an empty beat list sends an empty array and still plays; when the audio context is suspended by the phone, `playing` becomes false and `change` fires.
- [ ] **Step 4:** Run; fail. Implement, loading the worklet with `import url from './worklet.ts?worker&url'`. Run; pass. Commit.

### Task 6: Phone proof, the gate [Planner + owner]

**Files:** Create `web/proof.html`, `web/src/proof.ts`, `server/tools/export_proof.py`

- [ ] **Step 1:** `export_proof.py` writes FLAC pieces and beats from `E:\stem-ai-spike\out` into the git-ignored `web/public/proof-data/`.
- [ ] **Step 2:** The proof page has play/pause, speed, per-part mute, click, and a "loop 1:46–1:59" button. It shows buffering count, the worst gap between position reports, and a `split` switch.
- [ ] **Step 3:** On the PC, a Playwright check plays 20 s of the loop at 70% and 50% in Chrome. Expect no buffering after the start, no console errors, and an `AnalyserNode` that never reads silence.
- [ ] **Step 4 (owner):** Tailscale is not signed in yet. The owner updates it from tailscale.com, signs in on the PC and phone, and enables HTTPS certificates in the admin console. Then `tailscale serve --bg 8420` shares the address inside their private network. Never use `tailscale funnel`.
- [ ] **Step 5 (owner):** With `vite preview --host 127.0.0.1 --port 8420` running, open the address on the phone. Play the loop at 100%, 70% and 50% for five minutes. Check: no crash, no dropouts, instant mute, click on the beat, acceptable sound.
- [ ] **Step 6:** Record the result here. **If it fails:** first try `split: true`. If the phone still can't keep up, stop and revise Tasks 4, 5 and 9 to prepare slowed parts on the PC, the spec's fallback. Do not start the player screens until this passes. Tasks 7–12 don't depend on it.

### Task 7: Library [Gemini]

**Files:** Create `server/stemapp/library.py`, `server/tests/test_library.py`

**Consumes:** `Settings`.

**Produces:** `Library(root: Path)`, thread-safe, writing JSON through a temporary file and `os.replace`. JSON uses the camelCase names in `types.ts`.
- `add(file: BinaryIO, filename: str) -> dict`, `list() -> list[dict]` (newest first), `get(id) -> dict` (raises `KeyError`), `update(id, **fields) -> dict`, `delete(id) -> None`
- `detail(id) -> dict` (a `SongDetail`), `save_state(id, state: dict) -> None`, `folder(id) -> Path`, `requeue_unfinished() -> list[str]`
- `default_state() -> dict`: speed 100, click true, clickVolume 0.7, loop null, every part volume 1 and unmuted, beats null.

- [ ] **Step 1:** Write tests: ids are 12 hex characters and the same file added twice gives two songs; title and artist come from tags; with no tags, `"My Chemical Romance - Black Parade.mp3"` gives that artist and title, and `"song.mp3"` gives title `song` and artist `""`; names `"../../evil.mp3"`, `"Beyoncé 🎵.mp3"` and `"CON.mp3"` stay inside the library as `source.mp3`; ids that aren't 12 hex characters raise `KeyError`; state survives a new `Library` on the same folder; `requeue_unfinished` turns `splitting` into `waiting`, keeps `waiting`, and leaves `ready` and `failed`; deleting removes the folder and nothing else; one corrupt `song.json` doesn't stop `list()`.
- [ ] **Step 2:** Run; fail. **Step 3:** Implement. **Step 4:** Run; pass. **Step 5:** Commit.

### Task 8: Split and beat subprocesses [Planner]

**Files:** Create `server/stemapp/split_cli.py`, `server/stemapp/beats_cli.py`, `server/tests/test_beats_cli.py`

**Produces:**
- `python -m stemapp.split_cli <wav> <out_dir> <models_dir>` writes `<part>.wav` six times. Output uses `normalization_threshold=1.0`. The library's own progress bar on stderr is the progress source.
- `python -m stemapp.beats_cli <wav> <out_json> <models_dir>` writes a `Beat[]`. A beat is a bar start if a downbeat lies within 0.03 s. `TORCH_HOME` is `<models_dir>/torch`.
- `beats_cli.to_beats(beats, downs) -> list[dict]`

- [ ] **Step 1:** Test `to_beats`: `[0.5, 1.0, 1.5]` with downs `[1.01]` marks only 1.0; empty input gives `[]`. Run; fail. Implement both. Run; pass.
- [ ] **Step 2 (manual):** Run both on `E:\stem-ai-spike\out\song.wav`. Expect six files matching the test's length, 718 beats, and about the same times as the spec's table.
- [ ] **Step 3:** Commit.

### Task 9: Processing queue [Gemini]

**Files:** Create `server/stemapp/jobs.py`, `server/tests/test_jobs.py`

**Consumes:** `Library`, `audio.*`, the two commands.

**Produces:**
- `parse_progress(text: str) -> int | None`: the last `NN%|` in the text.
- `Worker(library, settings, run_split=..., run_beats=...)` with `start()`, `stop()`, `enqueue(id)`, `cancel(id)`; the two callables are injectable: `run_split(wav, out_dir, on_progress, stop_event)`, `run_beats(wav, out_json, stop_event)`.

Order: decode, set duration and frames, split (progress 0–80), beats (80–90), pieces and peaks (90–100), ready. Work happens in a temporary folder inside the song's folder and is removed afterwards, success or not.

Failure messages, exactly: `"This file couldn't be read as audio."`, `"Splitting failed. Try again, or check the log."`, `"Beat detection failed. Try again, or check the log."`, `"Not enough disk space."`. Full details go to the log.

- [ ] **Step 1:** Write tests with fakes: two songs never overlap; statuses run waiting → splitting → ready and progress never goes down; a failing split marks that song failed and the next one still runs; unreadable audio gives the exact message; `OSError(ENOSPC)` gives the disk message; deleting a song mid-split stops it and leaves no folder; `start()` picks up unfinished songs; `parse_progress(" 57%|█████▋    | 38/67")` is 57.
- [ ] **Step 2:** Run; fail. **Step 3:** Implement with one daemon thread; stopping kills the child process. **Step 4:** Run; pass. **Step 5:** Commit.

### Task 10: Server [Gemini, then Planner for start.ps1]

**Files:** Create `server/stemapp/api.py`, `server/stemapp/__main__.py`, `server/tests/test_api.py`, `start.ps1`

**Produces:** `create_app(library, worker, web_dir: Path | None) -> FastAPI`:

| Route | Result |
|---|---|
| `GET /api/songs` | `Song[]` |
| `POST /api/songs` (multipart `file`) | 201 `Song`, queued. Extensions `.mp3 .wav .flac .m4a .ogg`, else 415 `"Use an MP3, WAV, FLAC, M4A or OGG file."` |
| `GET /api/songs/{id}` | `SongDetail`; 409 if not ready |
| `PATCH /api/songs/{id}` `{title?, artist?}` | `Song`; blank title is 422 |
| `DELETE /api/songs/{id}` | 204 |
| `POST /api/songs/{id}/retry` | `Song`; 409 unless failed |
| `PUT /api/songs/{id}/state` | 204; 422 for speed outside 50–100, volume outside 0–1, or loop `b <= a` |
| `GET /api/songs/{id}/parts/{part}/{index}.flac` | FLAC with `Cache-Control: private, max-age=31536000, immutable` |

Unknown songs, parts and pieces give 404. Hosts other than `localhost`, `127.0.0.1` and `*.ts.net` are refused, and so are changes whose `Origin` doesn't match the host, because there is no login. Other paths serve the built web app.

- [ ] **Step 1:** Write a `TestClient` test per row and refusal above, including `Host: evil.com` → 400, `Origin: https://evil.com` on POST → 403, and part name `..%2F..` → 404.
- [ ] **Step 2:** Run; fail. **Step 3:** Implement. **Step 4:** Run; pass.
- [ ] **Step 5 [Planner]:** `start.ps1` builds the web app if missing, starts the server and opens the browser. Add one four-minute song by hand (**manual**) and see it reach ready.
- [ ] **Step 6:** Commit.

### Task 11: Beat edits [Gemini]

**Files:** Create `web/src/beats.ts`, `web/src/beats.test.ts`

**Produces** (pure; results sorted; inputs unchanged; beats outside the range untouched):

```ts
export function half(b: Beat[], r: Range): Beat[];
export function double(b: Beat[], r: Range): Beat[];
export function shift(b: Beat[], r: Range, seconds: number): { beats: Beat[]; range: Range };
export function replaceWithTaps(b: Beat[], r: Range, taps: number[]): Beat[]; // fewer than 2 taps: unchanged
export function snap(b: Beat[], t: number): number;                 // nearest beat; t itself if there are none
export function snapRange(b: Beat[], r: Range, duration: number): Range | null; // null if empty after snapping
```

- [ ] **Step 1:** Write tests on beats at 0, 1, 2 … 9 with bar starts at 0, 4, 8:
  - `half` on 3–9 keeps 4, 6, 8, starting from the first bar start, and drops 3, 5, 7. With no bar start in range, it keeps the first beat.
  - `double` on 2–4 adds 2.5 and 3.5 as ordinary beats.
  - `shift` by −0.02 twice, passing the returned range, moves the same beats by −0.04 and keeps bar starts.
  - `replaceWithTaps` gives beats with `down: false`; taps outside the range are dropped.
  - `snap([], 3.3)` is 3.3; `snapRange([], {a:1,b:2}, 10)` is unchanged; a drag inside one beat gap is `null`.
- [ ] **Step 2:** Run; fail. **Step 3:** Implement with 0.01 s tolerance at range edges. **Step 4:** Run; pass. **Step 5:** Commit.

### Task 12: Web data layer [Gemini]

**Files:** Create `web/src/api.ts`, `web/src/useSong.ts`, `web/src/useSong.test.tsx`

**Produces:**
- `api`: `listSongs()`, `addSong(file, onProgress)`, `getSong(id)`, `rename(id, {title, artist})`, `remove(id)`, `retry(id)`, `saveState(id, state)`, `pieceUrl(id): PieceUrl`. Errors are `Error` with the server's message.
- `useSong(id, createEngine = PlayerEngine.create)` returns `{ detail, state, engine, solo, error, beats, update(patch), toggleSolo(part), edit(fn: (b: Beat[], r: Range) => { beats: Beat[]; range?: Range }), undo(), reset(), canUndo }`.

- [ ] **Step 1:** Write tests with a fake engine and API: changes reach the engine at once and are saved once, 500 ms after the last change; leaving the page saves immediately; solo is never in saved state; with `drums` soloed only drums has gain above 0; muting keeps the volume; `undo` steps back one edit; `reset` saves `beats: null` and can itself be undone; click volume sent to the engine is 0 when click is off.
- [ ] **Step 2:** Run; fail. **Step 3:** Implement. Use `fetch` with `keepalive` when the page is hidden. **Step 4:** Run; pass. **Step 5:** Commit.

### Task 13: Waveform [Planner]

**Files:** Create `web/src/screens/Waveform.tsx`, `web/src/screens/view.ts`, `web/src/screens/view.test.ts`

**Produces:**
- `view.ts`: `type View = Range`; `zoom(v, factor, centre, duration)`, `pan(v, centre, duration)`, `fit(r, duration)` (1.4 × the loop), `follow(v, t, duration)`. The narrowest view is 6 s.
- `<Waveform peaks view duration dim onSeek(t) onSelect(r) onView(v) pinch? />`, `<LoopOverlay view loop position />`, `<Overview peaks view duration loop onView />`, `<BeatRow beats view on />`.

Behaviour follows the mockup: drag over 5 px selects, a click seeks, two fingers zoom and never select. The playhead moves through an animation frame and a CSS transform, not React state.

- [ ] **Step 1:** Test `view.ts`: views stay inside 0–duration, 6 s minimum, `follow` changes nothing while the playhead is visible.
- [ ] **Step 2:** Run; fail. Implement. Run; pass. Commit.

### Task 14: Library screen [Gemini]

**Files:** Create `web/src/screens/Library.tsx`, `web/src/screens/Library.test.tsx`, `web/src/Icon.tsx`

**Produces:** `<Library onOpen(id) />`; `<Icon name />` with the mockup's shapes plus `delete` and `edit`; `<IconButton icon label … />`, which sets both the tooltip and the `aria-label`.

- [ ] **Step 1:** Write tests: each status shows as `Waiting`, `Splitting, 40%`, `Ready`, or the error with **Try again**; only ready songs open; dropping two files uploads both; delete asks `Delete "Title"? This removes the song and its parts from the library. Your original file isn't touched.` in an in-page dialog with **Delete** and **Cancel**; rename saves on Enter and cancels on Escape; an empty library reads `Add a song to get started.`; refreshing happens every 2 s only while something is waiting or splitting.
- [ ] **Step 2:** Run; fail. **Step 3:** Implement. **Step 4:** Run; pass. **Step 5:** Commit.

### Task 15: PC player [Gemini, planner reviews against the mockup]

**Files:** Create `web/src/screens/PlayerPc.tsx`, `web/src/screens/PlayerPc.test.tsx`; modify `web/src/styles.css`

**Consumes:** `useSong`, `Waveform` parts, `beats.ts`, `IconButton`.

- [ ] **Step 1:** Write tests: six part rows in order plus Click; icon buttons are found by these labels: `Back to library`, `Zoom in`, `Zoom out`, `Mute vocals`, `Solo vocals`, `Loop`, `Metronome click`, `Back 5 seconds`, `Play or pause`, `Undo last fix`; `Whole song`, `Half`, `Double`, `Earlier`, `Later`, `Tap along` and `Reset` are words; Space plays except in a text field; a drag selects a snapped loop, turns it on and jumps to its start; clicking outside the loop turns it off; **Back 5 s** inside a loop stops at its start; fix buttons are disabled with no loop range; **Tap along** plays from the range start, reads **Tap each beat**, records `engine.position()` per press or per `T` key, and applies on `wrapped`.
- [ ] **Step 2:** Run; fail. **Step 3:** Implement with the mockup's colours and sizes. **Step 4:** Run; pass; the planner compares a 1500 × 930 screenshot with the mockup. **Step 5:** Commit.

### Task 16: Phone player and app shell [Gemini, planner reviews against the mockup]

**Files:** Create `web/src/screens/PlayerPhone.tsx`, `web/src/screens/PlayerPhone.test.tsx`, `web/src/App.tsx`

**Produces:** `App` shows the library or player by URL hash (`#/song/<id>`) and uses the phone layout below 800 px.

- [ ] **Step 1:** Write tests: no solo and no click-fixing controls; volume and mute per part; `Zoom to loop` and `Whole song`; the waveform reflects only heard parts; the screen wake lock is requested on play, released on pause, and requested again when the page becomes visible while playing; a phone without wake lock support still plays; the browser's Back button returns to the library and stops playback.
- [ ] **Step 2:** Run; fail. **Step 3:** Implement. **Step 4:** Run; pass; a 360 × 800 screenshot shows no sideways scrolling and every button at least 44 px. **Step 5:** Commit.

### Task 17: Whole-app checks and handover [Planner + owner]

**Files:** Create `web/e2e/app.spec.ts`, `README.md`; delete `web/proof.html`, `web/src/proof.ts`, `server/tools/export_proof.py`

- [ ] **Step 1:** Playwright, with fake split and beat commands and a generated 20 s song: add it, see it become ready, mute drums, loop at 70%, fix a beat, restart the server, reopen at phone size, and find the same settings. Add a second song while the first plays, with no buffering or pause.
- [ ] **Step 2:** `README.md`: setup, starting, the phone address, where songs live, how to back up or move the library, and that `tailscale funnel` must not be used.
- [ ] **Step 3:** Run `uv run pytest`, `npx vitest run` and `npx playwright test`. Expected: all pass.
- [ ] **Step 4 (owner):** Go through the spec's "Done when" list on the PC and phone with the test song, including fixing 1:43–1:46 with **Tap along**.
- [ ] **Step 5:** Commit. Ask the owner whether `E:\stem-ai-spike` can be deleted.

## Order

Tasks 1 to 6 come first, in order, except that 2 and 3 can run together. While waiting for the phone test, 7, 8 and 11 can run together, then 9, 10 and 12. Tasks 13 to 17 wait for the gate and then run in order, except that 14 can run beside 13.

## Addendum 2026-12-24: steady clicks and live tempo

Cause: where the drums stop, the beat detector mixes the old and new tempo and stray guesses (Test song 1:43–1:46). Three additions: automatic repair, an "Even out" fix, and the tempo shown beside Click.

Shared rule, **grid fit**: a grid of `n` even beats over `[a, b)` puts beats at `a + k*(b-a)/n`, `k = 0..n-1`. Its score is the mean, over `k = 1..n-1`, of `exp(-0.5*(d/0.04)^2)`, where `d` is the distance in seconds from that grid beat to the nearest existing beat strictly between `a` and `b`. With `n = 1`, or no existing beats strictly inside, the score is 0.

Shared rule, **bar starts**: beats per bar is the most common number of beats from one `down` beat to the next over the whole song (4 if there are no two `down` beats; the smaller number on a tie). Let `d` be the number of beats at or after `b` that come before the first `down` beat at or after `b`. New beat `k` is `down` when `(n - k + d) % bar === 0`. If no `down` beat follows, no new beat gets one that way. Beat 0 is also `down` if the existing beat at `a` was.

### Task 18: Automatic repair (planner)

`server/stemapp/beat_repair.py`: `repair_beats(beats: list[dict]) -> list[dict]`. Applied when a song is read, so songs already in the library benefit and `beats.json` keeps the raw detection.

### Task 19: Beat calculations

Files: `web/src/beats.ts` (add only; change nothing that exists), `web/src/beats.even.test.ts` (new).

```ts
/** Replaces the beats in the range with `count` evenly spaced ones. */
export function evenOut(b: Beat[], r: Range, count: number): Beat[]
/** The most likely number of beats in the range, at least 1. */
export function evenCount(b: Beat[], r: Range): number
/** The song's tempo at `t` in beats per minute, or null where there is no steady beat. */
export function tempoAt(b: Beat[], t: number): number | null
```

- Reuse the existing `inRange`, `copySorted`, `median` and `EDGE_TOLERANCE`. "At or after `b`" means `t >= r.b - EDGE_TOLERANCE`; "strictly between" means more than `EDGE_TOLERANCE` from both ends. None of the functions changes its input.
- `evenOut`: keeps every beat outside the range, replaces those inside by the grid of `max(1, round(count))` beats starting exactly at `r.a`, with bar starts by the shared rule. Returns sorted beats. If `r.b <= r.a`, returns a sorted copy unchanged.
- `evenCount`: `before` is the median gap between consecutive beats among the last 9 beats at or before `r.a` (within `EDGE_TOLERANCE`); `after` the same among the first 9 beats at or after `r.b`. Each gives a candidate `max(1, round((r.b - r.a) / gap))`. No candidates (fewer than 2 beats on both sides): the number of existing beats in the range, at least 1. Otherwise return the candidate with the higher grid-fit score; on a tie, the one from `after`.
- `tempoAt`: fewer than 2 beats gives null. Take the gap containing `t` (from the last beat at or before `t` to the next one); before the first beat use the first gap, after the last beat the last gap. If that gap `g` is over 2 s, null. Widen it by up to 4 gaps on each side, stopping on a side at the first gap that differs by more than 18% from the average of the stretch so far. Return `60 * gaps / total seconds` over the widened stretch, unrounded.

Tests: evenOut spacing, beats outside untouched, input unchanged, bar starts counted back from the next `down` with the first beat's own `down` kept (14 beats before a `down`, 4 per bar: 0, 2, 6, 10), a next `down` that is 1 beat past the range, 3 beats per bar, no `down` anywhere; evenCount picking the new tempo when the messy beats fit it and the old tempo when they fit that, and the fallback; tempoAt with times rounded to 0.02 s at 194 BPM staying within 2 BPM of 194 at every beat, an abrupt 150 to 194 change giving about 150 just before and about 194 just after, before first / after last, a 3 s gap, 0 and 1 beats.

### Task 20: Tempo label and Even out control

Files: `web/src/screens/Tempo.tsx`, `web/src/screens/Tempo.test.tsx`, `web/src/screens/EvenOut.tsx`, `web/src/screens/EvenOut.test.tsx` (all new). Import `tempoAt` and `evenCount` from `../beats`; Task 19 adds them in parallel, so they are missing from your copy. That is expected.

```tsx
export function Tempo(props: { beats: Beat[]; speed: number; position: () => number }): JSX.Element
export function EvenOut(props: { beats: Beat[]; range: Range | null; onApply: (count: number) => void }): JSX.Element
```

- `Tempo` renders `<span className="tempo" title="...">`. Text: the tempo being heard, `Math.round(tempoAt(beats, position()) * speed / 100)` then ` BPM`; when `tempoAt` is null, `– BPM` (en dash). `speed` is a percentage. Title: at speed 100, `Tempo now`; slower, `Song tempo NNN BPM at full speed` with the rounded unslowed tempo; when null, `No steady beat here`. It checks `position()` every 100 ms with one `setInterval`, cleared on unmount and not restarted when `position` changes identity (keep the latest props in a ref), and re-renders only when the rounded unslowed tempo changes. New `beats` or `speed` props show at once. No `aria-live`.
- `EvenOut` renders `<div className="even-out" role="group" aria-label="Even out the click">` containing, in order: button `−` (U+2212, `aria-label="Fewer beats"`), `<span className="even-count">` with `14 beats` (`1 beat` for one), button `+` (`aria-label="More beats"`), button `Even out`. All are `type="button"`. The number starts at `evenCount(beats, range)`; − and + change it by 1 between 1 and 999, and the choice lasts until `range.a` or `range.b` changes, then it goes back to the suggestion. `Even out` calls `onApply(count)`. With `range` null every button is disabled and the text is `0 beats`. Compute the suggestion with `useMemo`.

Tests (Vitest, Testing Library, same style as `web/src/screens/Waveform.test.tsx`; mock `../beats` with `vi.mock` so the tests do not depend on Task 19): every rule above, including fake timers for the 100 ms check and that unmounting clears the interval.
