# Audio Phone Trial Report (Step 1)

**Branch:** `test/audio-phone-trial` (based on `master`)  
**Date:** 2026-12-29  
**PC status:** All PC Chromium limits **PASS** (1× and 4× slowed CPU across all 10 valid formats plus broken/wrong-ending checks). Real iPhone Safari, iPhone Home Screen PWA, and Android Chrome runs are **PENDING** owner hardware testing.

---

## 1. What was built

- **Real WASM decoder (`apps/studio-web/src/trial/codec/`):**
  - Pinned `dr_mp3.h` and `dr_wav.h` from [`mackron/dr_libs`](https://github.com/mackron/dr_libs) commit `dfbebc36e7a17a0f9511798c1bd77d96f0e74413` (MIT-0 / Public Domain; `LICENSE` and `NOTICE.md` committed beside the source).
  - C wrapper `decoder.c` compiled to `decoder.wasm` (93,079 bytes, SHA-256 `7ae9ce07d7d27e67a71650918dcf057a683ea9752a54377245e6f231c7d50146`) using Zig `0.17.1` (`E:/audio-trial/tools/zig-x86_64-windows-0.17.1/zig.exe`, not installed system-wide) via `node apps/studio-web/src/trial/codec/build.mjs`.
  - Reads bounded 128 KiB slices through the proposed `AudioSource` shape (capped at 4 windows = 512 KiB; never reads or decodes whole files).
  - Single-pass MP3 frame scanner builds sparse seek points with 16-frame bit-reservoir pre-roll (`DRMP3_SEEK_LEADING_MP3_FRAMES = 16`), trims LAME/Xing delay & padding once, and classifies PCM / CBR / VBR (Xing) / VBR (no Xing).
  - Resamples non-44.1 kHz sources (e.g. 48 kHz) to 44.1 kHz stereo Int16 with a precomputed 512-phase, 16-tap Blackman-windowed sinc table keyed by exact rational output frame index `(n * srcRate) / 44100`, so random seeks match sequential decoding bit-for-bit.
- **Worker and piece loader (`apps/studio-web/src/trial/`):**
  - `decode.worker.ts`, `wasm-codec.ts`, `local-decoder.ts`, and `local-loader.ts` deliver 5-second stereo Int16 pieces (`220,500` frames = 882,000 bytes) using `stem-player`'s existing `wantedPieces` policy (≤ 8 resident pieces, stale-request cancellation on seek).
  - Additive `PlayerEngine.createLocal` in `libs/adapters/stem-player/src/audio/engine.ts` injects the local loader without changing `PlayerEngine.create` or split-song playback. All existing `stem-player` tests pass unchanged.
- **Lazy phone trial page (`/?audio-trial=1`):**
  - `apps/studio-web/src/main.tsx` checks `isAudioTrialSearch(window.location.search)` and dynamically imports `./trial/mount` only when `?audio-trial=1` is present. Normal `/` never loads or executes any trial chunk.
  - `apps/studio-web/vite.config.mts` adds `wasm` to Workbox `globPatterns` so `decoder.wasm` is precached for offline / airplane-mode launches (`dist/sw.js` precaches `decoder-Cy1ncHV1.wasm`, 93.07 kB).
  - Single-column HUD page (`TrialScreen.tsx`, `trial.css`, `measure.ts`, `probe-worklet.ts`, `synth.ts`) with song picker, manual listening (`Play`, scrub bar, `Loop`, `50%`/`75%`/`100%`, `Click`), one-tap automated `Run the test` (< 2 minutes), `localStorage` mid-test crash/reload detection, 3 listening questions, and `Copy the result`.
- **Worklet output inspection note:** Phones cannot record their own speaker output; `probe-worklet.ts` taps the exact `Float32Array` frames leaving the `stem-player` `AudioWorkletNode` in real time to measure first sound, seek-to-sound, silent spans ≥ 3 ms, 440 Hz pitch, and 120 BPM click alignment. Speaker recording is explicitly marked `Could not measure` in the UI and copied output.

---

## 2. How to repeat

### Tool versions used on this PC

- **OS / CPU:** Windows x64, 12 logical cores, 16 GB RAM
- **Node:** `v24.14.0`
- **Zig:** `0.17.1` (`E:/audio-trial/tools/zig-x86_64-windows-0.17.1/zig.exe`)
- **FFmpeg:** `N-131011-gd65878e7c9-20261228` (`E:/audio-trial/tools/ffmpeg/ffmpeg.exe`)
- **Playwright browsers (`C:/Users/NvN/AppData/Local/ms-playwright`):** `chromium-1248` (`HeadlessChrome/156.0.0.0`), `webkit-2413`

### Commands

```powershell
# 1. Rebuild decoder.wasm from pinned C sources
node apps/studio-web/src/trial/codec/build.mjs

# 2. Run new unit tests, existing stem-player suite, typecheck, lint and build
$env:NX_SOCKET_DIR = "$env:TEMP\nx-tmp"
npx vitest run apps/studio-web/src/trial/codec.spec.ts apps/studio-web/src/trial/trial-ui.spec.tsx --config apps/studio-web/vite.config.mts
npx nx test stem-player
npx nx run-many -t typecheck lint build -p studio-web stem-player

# 3. Serve the production build and run Playwright in Chromium / WebKit
npx vite preview --config apps/studio-web/vite.config.mts --port 4311 --host 127.0.0.1 --strictPort
# In another shell:
$env:PLAYWRIGHT_BROWSERS_PATH = 'C:\Users\NvN\AppData\Local\ms-playwright'
uv run --no-project --with playwright python <path-to-run_pc_trial.py>
```

### Generated test inputs (`E:/audio-trial/files`, not committed)

All valid inputs contain a deterministic continuous 440 Hz sine carrier, per-second frequency-coded tone tags, and 120 BPM beat markers (no music).

| File | Size (bytes) | SHA-256 |
|---|---:|---|
| `mp3-cbr-44k1.mp3` | 7,201,689 | `75e160cc312621c42059fe0201dd5d0a191b50ccfadbc108424f6b7cc5207ee3` |
| `mp3-vbr-xing.mp3` | 2,377,650 | `08484e6f4a13ac12712c1c6508cda87f5cda67c7fce0d2e9ee9058b897d0670c` |
| `mp3-vbr-noxing.mp3` | 2,377,442 | `607ab514c840e12e7561a5e7ba6c813bfd5d0206dbde6f5d7018a2fe5706b978` |
| `mp3-mono-44k1.mp3` | 1,530,678 | `6d8769e3652f9aeae8bd08a5e2a7e10725467d5c9377a9e7daa4be017d0aa4d5` |
| `mp3-48k-stereo.mp3` | 2,361,069 | `8f8bdb31d92b720f1decfe9cd11d9cf7d1ecf18c789919e55a00a4663cd4b2e0` |
| `wav-44k1-stereo.wav` | 52,920,044 | `5a8e393ac51b96b98f136a4a10441b3f6553467b683b3eaf8f3c2fdb30811747` |
| `wav-44k1-mono.wav` | 26,460,078 | `b1d0cf230ee084562a8b93704b60c1b38bb979f995b6a7b2134f213cf98d6190` |
| `wav-48k-stereo.wav` | 57,600,044 | `3f93817c54862e8e29f5d07be6835ceaa5aab5e3b2afd13e23e921c2184566df` |
| `wav-near-300mb.wav` | 291,060,078 | `446c60f9cfc242fdb3e90be54df4017f0d41df21758a30dfa4f34ab6f31381b6` |
| `wrong-ending.mp3` | 3,528,078 | `7214d2d8654ffe0f4596cbb95df2a96ff459c711d84c51a0434e043451c1c220` |
| `broken.mp3` | 65,536 | `cd73c5cd762f5b98438abe2344d473be9e4f44a692d0d4062aae5d1a4ebdd30b` |
| `wrong-ending-text.wav` | 30 | `e811cb380982c7bf6b4471605e8707309a99976f7407e4b0e5ee34928388f994` |

---

## 3. Tuning done during PC testing

The first full PC Playwright pass uncovered two real decoder issues that were fixed and re-verified across the full matrix:

1. **Short reads across 128 KiB host window boundaries (`io_on_read`):** Both `dr_mp3` and `dr_wav` treat any `onRead` return value shorter than `bytesToRead` as EOF. On the first pass, `mp3-vbr-noxing.mp3` had a 32-frame seek lag and 78-byte-header WAVs (`wav-near-300mb.wav`, `wrong-ending.mp3`) had a 1-frame seek lag when a read straddled a 128 KiB window boundary. Looping `env_io_read` inside `io_on_read` until `want` bytes or true EOF eliminated the error completely (`0` frame lag, `0` LSB sample diff across every format).
2. **48 kHz resampling speed (`decode_resampled`):** Evaluating `sin()`/`cos()` per tap per output sample made 48 kHz seek-to-sound p95 703–824 ms (above the 500 ms limit). Replacing inner-loop transcendentals with a precomputed 512-phase × 16-tap Blackman-windowed sinc table (32.8 KiB) cut 48 kHz seek-to-sound p95 to **165–244 ms** (and **230 ms** at 4× slowed CPU) while preserving `0` frame lag and `0` LSB diff.

---

## 4. PC results per file type

### Chromium (`chromium-1248`) — 1× CPU and 4× slowed CPU

| File | CPU | Detected type | Import | Counted peak (pieces, growth) | JS heap delta | First sound p95 | Seek lag / diff / p95 | 100× loops (100/75/50%) | Pitch (100/75/50% Hz) | Click max err | Run time | Verdict |
|---|---|---|---:|---|---:|---:|---|---|---|---|---:|---|
| `mp3-cbr-44k1.mp3` (5 min) | 1× | MP3 / CBR | 178 ms | 7.52 MiB (5p, +0.00) | +3.72 MiB | 235 ms | 0 fr / 0 LSB / 144 ms | 0 underruns, 0.00 ms gap | 440.00 / 440.00 / 440.00 | 0.00 ms (0/0) | 92.5 s | **PASS** |
| `mp3-vbr-xing.mp3` (5 min) | 1× | MP3 / VBR (Xing) | 81 ms | 7.52 MiB (5p, +0.00) | +3.52 MiB | 218 ms | 0 fr / 0 LSB / 145 ms | 0 underruns, 0.00 ms gap | 440.00 / 440.00 / 440.00 | 0.00 ms (0/0) | 92.3 s | **PASS** |
| `mp3-vbr-noxing.mp3` (5 min) | 1× | MP3 / VBR (no Xing) | 86 ms | 7.52 MiB (5p, +0.00) | +3.23 MiB | 235 ms | 0 fr / 0 LSB / 144 ms | 0 underruns, 0.00 ms gap | 440.00 / 440.00 / 440.00 | 0.00 ms (0/0) | 92.5 s | **PASS** |
| `mp3-mono-44k1.mp3` (5 min) | 1× | MP3 / mono 44.1k | 64 ms | 7.52 MiB (5p, +0.00) | +4.54 MiB | 240 ms | 0 fr / 0 LSB / 144 ms | 0 underruns, 0.00 ms gap | 440.00 / 440.00 / 440.00 | 0.00 ms (0/0) | 92.2 s | **PASS** |
| `mp3-48k-stereo.mp3` (5 min) | 1× | MP3 / 48 kHz | 106 ms | 7.52 MiB (5p, +0.00) | +3.91 MiB | 270 ms | 0 fr / 0 LSB / 165 ms | 0 underruns, 0.00 ms gap | 440.00 / 440.00 / 440.00 | 0.00 ms (0/0) | 93.4 s | **PASS** |
| `wav-44k1-stereo.wav` (5 min) | 1× | WAV / PCM 44.1k | 27 ms | 7.21 MiB (5p, +0.00) | +3.55 MiB | 213 ms | 0 fr / 0 LSB / 152 ms | 0 underruns, 0.00 ms gap | 440.00 / 440.00 / 440.00 | 0.00 ms (0/0) | 92.1 s | **PASS** |
| `wav-44k1-mono.wav` (5 min) | 1× | WAV / mono 44.1k | 16 ms | 7.21 MiB (5p, +0.00) | +3.44 MiB | 499 ms | 0 fr / 0 LSB / 163 ms | 0 underruns, 0.00 ms gap | 440.00 / 440.00 / 440.00 | 0.00 ms (0/0) | 92.8 s | **PASS** |
| `wav-48k-stereo.wav` (5 min) | 1× | WAV / PCM 48k | 17 ms | 7.21 MiB (5p, +0.00) | +3.35 MiB | 622 ms | 0 fr / 0 LSB / 244 ms | 0 underruns, 0.00 ms gap | 440.00 / 440.00 / 440.00 | 0.00 ms (0/0) | 94.1 s | **PASS** |
| `wav-near-300mb.wav` (291 MB) | 1× | WAV / PCM 44.1k | 19 ms | 7.21 MiB (5p, +0.00) | +4.08 MiB | 230 ms | 0 fr / 0 LSB / 172 ms | 0 underruns, 0.00 ms gap | 440.00 / 440.00 / 440.00 | 0.00 ms (0/0) | 92.4 s | **PASS** |
| `wrong-ending.mp3` (20 s WAV) | 1× | WAV (header-detected) | 38 ms | 6.36 MiB (4p, +0.00) | +3.22 MiB | 195 ms | 0 fr / 0 LSB / 134 ms | 0 underruns, 0.00 ms gap | 440.00 / 440.00 / 440.00 | 0.00 ms (0/0) | 91.7 s | **PASS** |
| `mp3-vbr-noxing.mp3` (5 min) | **4×** | MP3 / VBR (no Xing) | 204 ms | 7.52 MiB (5p, +0.00) | +4.06 MiB | 859 ms | 0 fr / 0 LSB / 195 ms | 0 underruns, 0.00 ms gap | 440.00 / 440.00 / 440.00 | 0.00 ms (0/0) | 98.1 s | **PASS** |
| `mp3-48k-stereo.mp3` (5 min) | **4×** | MP3 / 48 kHz | 90 ms | 7.52 MiB (5p, +0.00) | +3.78 MiB | 268 ms | 0 fr / 0 LSB / 230 ms | 0 underruns, 0.00 ms gap | 440.00 / 440.00 / 440.00 | 0.00 ms (0/0) | 95.4 s | **PASS** |
| `wav-near-300mb.wav` (291 MB) | **4×** | WAV / PCM 44.1k | 16 ms | 7.21 MiB (5p, +0.00) | +4.09 MiB | 222 ms | 0 fr / 0 LSB / 161 ms | 0 underruns, 0.00 ms gap | 440.00 / 440.00 / 440.00 | 0.00 ms (0/0) | 93.3 s | **PASS** |

*Slowest Chromium run:* `mp3-vbr-noxing.mp3` at 4× slowed CPU — first import 204 ms, first sound p95 859 ms (limit ≤ 1500 ms), seek p95 195 ms (limit ≤ 500 ms), total run 98.1 s (limit ≤ 120 s).

### Error handling, lazy loading, service worker, and WebKit checks

| Check | Browser | Result |
|---|---|---|
| `broken.mp3` (64 KiB corrupt bytes) | Chromium 1× | **PASS** — shows `"Could not read this file as MP3 or WAV. It may be broken or the wrong file type."` (0 console errors) |
| `wrong-ending-text.wav` (plain text named `.wav`) | Chromium 1× | **PASS** — shows `"Could not read this file as MP3 or WAV. It may be broken or the wrong file type."` (0 console errors) |
| Normal app (`/`) does not load trial | Chromium 1× | **PASS** — no trial DOM element, `0` requests for trial JS/WASM chunks |
| Service worker controls page after reload | Chromium 1× | **PASS** — `navigator.serviceWorker.controller` active after reload; `decoder-Cy1ncHV1.wasm` in `sw.js` precache |
| Reload mid-test shows interruption notice | Chromium 1× | **PASS** — reloading during `Testing cold start (9 / 10)...` showed the amber interruption banner on reopen |
| WebKit (`webkit-2413` on Windows) | WebKit 1× | **Partial (pending real iOS):** WASM worker opened & indexed `mp3-vbr-xing.mp3` (90 ms), `wav-48k-stereo.wav` (20 ms), and rejected `broken.mp3` cleanly. Playback stopped with `"This browser can't play this song."` because Windows Playwright WebKit does not implement `AudioWorkletNode`. |

---

## 5. Limits pass / fail / pending summary

| Limit | Threshold | PC Chromium (1× & 4×) | Real Phones (iPhone Safari, iPhone Home Screen, Android Chrome) |
|---|---|---|---|
| `boundedMemory` | Peak ≤ 48 MiB, ≤ 8 pieces, growth ≤ 4 MiB | **PASS** (peak 7.52 MiB, 5 pieces, 0.00 MiB growth) | **PENDING** (real phone OS memory pressure / tab kills) |
| `firstSound` | Cold open p95 ≤ 1.5 s; import ≤ 10 s | **PASS** (worst p95 859 ms at 4×; import ≤ 204 ms) | **PENDING** |
| `vbrSeek` | ≤ 1 frame lag vs sequential; p95 ≤ 500 ms | **PASS** (0 fr lag, 0 LSB diff; worst p95 244 ms) | **PENDING** |
| `loopContinuity` | 100 wraps at 100/75/50%, 0 underruns, no carrier gap ≥ 3 ms | **PASS** (0 underruns, 0.00 ms gap on worklet output) | **PENDING** (worklet output + human ear check) |
| `pitchAndClick` | 440 Hz ±1%, 0 missed/doubled clicks, ≤ 10 ms | **PASS** (440.00 Hz, 0 missed/extra, 0.00 ms on worklet output) | **PENDING** |
| Acoustic speaker recording | Actual microphone capture | **Could not measure** (checked worklet output frames instead) | **Could not measure** on phone; covered by worklet check + 3 listening questions |

---

## 6. What only the real phones can show

- **iOS WebKit `AudioWorkletNode` & `audioSession.type = 'playback'`:** Windows Playwright WebKit lacks `AudioWorkletNode`, and iOS autoplay/background-tab suspension behavior differs between Safari and an Add-to-Home-Screen standalone PWA.
- **iOS/Android memory ceiling & Jetsam/LMK stability:** Only real phones prove that 10 cold opens, 100 seeks, and 100-turn loops on a 5-minute MP3 or ~300 MB WAV never trigger an OS page reload or audio suspension.
- **Real phone hardware DAC / speaker / Bluetooth output:** Worklet frame checks prove zero software underruns, gaps, or clock drift, while only listening on real phones confirms no hardware buffer crackles, audible pops, or speaker-level loop gaps.
- **Real offline / airplane-mode launch:** Opening the HTTPS preview URL after install, reloading to confirm service worker control, switching to airplane mode, and completing the test offline.
- **Mobile file picker UX:** Picking MP3/WAV from iOS Files and Android storage (including large WAVs) without copying the full file into RAM.

---

## 7. Steps for the owner (5 lines)

1. Open the HTTPS preview link with `/?audio-trial=1` in **Android Chrome**, **iPhone Safari**, and **iPhone Home Screen** (Share → Add to Home Screen), then reload once so the offline cache takes over (also try once in airplane mode).
2. Tap **Choose a song** and pick an MP3 or WAV (try a normal ~5-minute song and, if handy, a large WAV).
3. Tap **Play**, try **Loop**, **50% / 75% / 100%**, and **Click**, and answer the three listening questions at the bottom.
4. Tap **Run the test**, keep the page open and the screen on for under 2 minutes, and wait for the results table.
5. Tap **Copy the result** and send the copied text back (if the page ever reloads mid-test, reopen it so the interruption notice is included).
