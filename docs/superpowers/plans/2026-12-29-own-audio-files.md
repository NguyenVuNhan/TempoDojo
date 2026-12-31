# Own audio files implementation plan

**Goal** — practise offline first, then add private processing for activated players. Read the [agreed design](../specs/2026-12-29-own-audio-files-design.md). Step 1 decided to build on this decoder. A has no dependency on B.

**Architecture and tools** — React and TypeScript, Dexie, worker-based WebAssembly decoding, the existing AudioWorklet and a streaming ZIP64 backup. B uses the Pages function, Worker gateway, NAS FastAPI/SQLite and existing PC processing. A separate file library keeps uploaded recordings out of shared matching.

## Rules for every step

- One deliverable per session, its own Orca worktree and branch off the integrated predecessors. Use `superpowers:executing-plans` one step at a time. No competing writers. When steps touch the same file, merge one before rebasing the next. Stop and report a contract conflict. Coordinator handles approved commits, integration, preview pushes and releases. No production data, copyrighted fixtures or credentials.
- [ ] Write the named tests first and establish the failure. Gemini adds new tests only. Astra handles test execution, changes to existing tests, migrations, real devices and whole checks. [ ] Implement the stated interface and rules. [ ] Coordinator reads the diff, checks scope and runs the named tests green before accepting the change. Use a different author for final review.
- From root use `npx nx test <project>` for `core-songlab`, `stem-player`, `storage`, `studio-web` or `stem-gateway` as touched. In `stem/` use `uv run pytest <test path>`. Whole web check = `npx nx run-many -t lint typecheck`, `npx nx run-many -t test`, `npx nx build studio-web`. Test generated tones and fake processing only.
- File prefixes below are **C** `libs/core/songlab/src/`, **P** `libs/adapters/stem-player/src/`, **D** `libs/adapters/storage/src/`, **W** `apps/studio-web/src/`, **N** `stem/server/stemapp/nas/`, **PC** `stem/server/stemapp/worker/`, **NT** `stem/server/tests/nas/`. A plus marks a new file. Each test name below is a new case unless explicitly called existing.

**Renaming a song** exists on branch `feat/rename-song` (**W** `songs/SongName.tsx`, `SongLibrary.rename`; `update` always keeps the stored title). The audio page uses `SongName`; step 6 builds no title editing of its own.

**Trial result, 31 Dec 2026** — step 1 passed on the owner's Android phone and iPhone (`test/audio-phone-trial`). The iPhone crackled once in the full test with `split: false`. In the comparison, `split: true` with `latencyHint: 'playback'` was played into the 75% part and was clean. The two ways with `interactive` were stopped before that part, so they prove nothing about it. Therefore, for audio songs only:

- The stretcher runs with `split: true`; the 30 ms longer latency is compensated. Remote STEM playback keeps its present settings (the owner hears no crackle there).
- The `AudioContext` uses `latencyHint: 'playback'` and is made or resumed inside the tap, before anything is awaited. Safari refuses it later.
- Step 10 listens again on the iPhone at 100, 75 and 50% with loop and click on.

**Base** — `feat/own-audio-files`, from `master` at `ace83ca`, which has the drum sheets and the rename. Every step branches off it and is merged back into it. Nothing reaches `master` before the owner says yes.

**From step 3** — `save` rejects with `DuplicateAudioError` (`songId`) when another song has the same content, also when that song's file is missing here. Saving with a song's own ID reconnects it. Step 8a holds the lock `tempodojo:<db name>:audio:<session>` while it stages, and reads originals through `audio.open`, because blocks can lie under another key (`blockId`). Step 10 also checks on the iPhone that stored files still play after closing Safari and after a restart, and what happens when space runs out.

**From step 4** — an MP3 shorter than its header says is refused as damaged, and so are changes of sample rate or channels within a file. Step 10 tries this with at least 20 real MP3s of different origin (on the PC, never in Git), because other players do play such files; if a normal one is refused, relax the rule. `openDecoder(source, index)` returns `read(piece, signal)` and `close()`.

## Order

### Release A · Practice on this device

| Step | Branch | Who | Waits for |
|---|---|---|---|
| 1 Real-phone trial | `test/audio-phone-trial` | Codex Astra, medium | — |
| 2 File and beat rules | `feat/audio-song-rules` | Gemini Helium, high | 1 passes |
| 3 Local storage | `feat/audio-device-store` | Codex Astra, medium | 2 |
| 4 Decoder and tags | `feat/audio-decoder` | Gemini Neon, high | 2 |
| 5 One-track player | `feat/audio-transport` | Gemini Neon, high | 4 |
| 6 File intake | `feat/audio-intake` | Gemini Neon, high | 3, 4 |
| 7 Practice page | `feat/audio-practice` | Gemini Neon, high | 5, 6 |
| 8a Streaming backup and restore | `feat/audio-archive` | Gemini Neon, high | 3, 4 |
| 8b Save and share on phones | `feat/audio-backup-screen` | Gemini Neon, high | 6, 8a |
| 8c Multi-GB proof | `test/audio-backup-devices` | Codex Astra, medium | 8b |
| 9 Last feature, copy practice | `feat/audio-copy-practice` | Gemini Neon, high | 7 |
| 10 A checks | `test/audio-practice-check` | Codex Astra, medium | 7, 8c, 9 |
| A review | `docs/audio-practice-review` | Claude Opus, medium | 10 |

Steps 7 and 9 can run and be tried independently while step 8 proceeds. An independent practice preview can go out first with a clear “Music is not included yet. Keep your originals.” warning. Keep full export in trials until 8c passes. Both backup modes belong to A. A never waits for B.

### Release B · Private STEM

| Step | Branch | Who | Waits for |
|---|---|---|---|
| B1 Schema compatibility | `chore/private-schema-room` | Codex Astra, medium | A |
| B2 Private records | `feat/private-recordings` | Codex Astra, medium | B1 |
| B3 Upload gateway | `feat/private-upload-gateway` | Gemini Neon, high | A |
| B4 Resumable intake | `feat/private-upload-store` | Gemini Neon, high | B2 |
| B5 Processing isolation | `feat/private-processing` | Gemini Neon, high | B4 |
| B6 Results and erasure | `feat/private-results` | Gemini Neon, high | B5 |
| B7 Browser client | `feat/private-upload-client` | Gemini Neon, high | B3, B4 |
| B8 Send and manage | `feat/private-upload-controls` | Gemini Neon, high | B6, B7 |
| B9 Play, sections and sheet | `feat/private-audio-player` | Gemini Neon, high | B8 |
| B10 Isolation and release checks | `test/private-audio-check` | Codex Astra, medium | B1–B9 |
| B review | `docs/private-audio-review` | Claude Opus, medium | B10 |

**Overlap with `docs/drum-sheet-editor` at `37994fc`**, plan `docs/superpowers/plans/2026-12-29-drum-sheet-editor.md`. Merge serially where listed. Rebase on its accepted changes and rerun both suites. No dependency on its grid.

| Our steps | Editor steps and files |
|---|---|
| 3, 8a, 10 | E9 may touch **D** storage checks and specs. Keep the whole versioned sheet answer, including optional own sheets and signs. |
| 9, 10 | E9 **W** `songs/YoutubePlayerScreen.tsx` and its tests. Keep Song options and the editor's view choice. |
| B4, B6 | E3 **N** `routes_app.py`, `routes_songs.py` and `sheets.py`. E10's Guitar Pro route beside the sheet must also exclude private IDs. |
| B7, B9, B10 | E9 **P** `contract.ts`, `api.ts`, **W** `stem/useDrumSheet.ts`, `songs/SheetStage.tsx` and associated tests. Preserve `My sheet`. |
| B10 | E1, E10 `stem/LICENCES.md` and E11 shared test updates. |

## Shared interfaces

These are proposed additions. Existing names used below refer to the base. Export new public names from the corresponding `index.ts`. Domain types have no DOM dependency.

```ts
// C/types.ts. Extend SongKind and Song as in the design, including AudioInfo.
type AudioSong = Song & { kind: 'audio', audio: AudioInfo, fileId: string, youtubeId: null }
// C/audio.ts
type GridBeat = { t: number, down: boolean }
declare function audioBeats(song: AudioSong): GridBeat[]

// D/audio-repository.ts owns AudioSource. P/local-decoder.ts accepts the same
// shape structurally. Keep File, Blob and AbortSignal out of core.
type AudioSource = {
  size: number
  read(offset: number, length: number, signal: AbortSignal): Promise<Uint8Array>
}

// P/local-decoder.ts and D/audio-repository.ts use the same structural types.
// Put this data-only index in C/types.ts. Entries are decoder checkpoints.
type AudioIndex = { version: 1, rate: number, delay: number, padding: number,
  points: [byte: number, frame: number, discardMp3Frames: number, discardPcmFrames: number][] }
type ProbedAudio = { info: AudioInfo, index: AudioIndex, title: string, cover?: Blob }
declare function inspectAudio(file: File, signal: AbortSignal): Promise<ProbedAudio>
type Reindex = (source: AudioSource, format: AudioInfo['format'], signal: AbortSignal) => Promise<AudioIndex>
declare const reindexAudio: Reindex
interface AudioRepository {
  save(song: AudioSong, file: File, index: AudioIndex, cover: Blob | undefined,
       signal: AbortSignal): Promise<void>
  open(fileId: string): Promise<{ source: AudioSource, index: AudioIndex } | undefined>
  cover(fileId: string): Promise<Blob | undefined>
  find(sha256: string): Promise<AudioSong | undefined>
}

// P/local-player.ts. VideoPlayer supplies seconds, rates as ratios and playback events.
interface AudioPlayer extends VideoPlayer {
  setLoop(range: { a: number, b: number } | null): void
  onLoopPass(cb: () => void): () => void
  setGrid(beats: GridBeat[], bpm: number | null, countIn: boolean): void
  setClick(level: number): void
  onCount(cb: (digit: number | null) => void): () => void
}
declare function openLocal(song: AudioSong, source: AudioSource, index: AudioIndex): AudioPlayer
```

```ts
// D/archive.ts. W/app/app.tsx injects this port into Settings.
type BackupMode = 'with-songs' | 'without-songs'
type Job = { signal: AbortSignal, progress: (done: number, total: number) => void }
type Restore = { exportedAt: number, missing: number, apply(): Promise<void>, discard(): Promise<void> }
interface ArchivePort {
  estimate(mode: BackupMode): Promise<number>
  write(mode: BackupMode, sink: WritableStream<Uint8Array>, job: Job): Promise<void>
  stage(parts: File[], job: Job): Promise<Restore>
}
declare function createArchive(repos: Repositories, reindex: Reindex): ArchivePort
```

```ts
// B7, P/contract.ts. Add optional uploads to StemApi and optional scope to
// activate/me responses. Use a server-issued stable opaque person key.
type UploadStart = Pick<AudioInfo, 'sha256' | 'size' | 'format' | 'frames'> & { title: string }
type Ticket = { id: string, state: 'receiving' | 'verifying' | 'queued' | 'failed',
                next: number, expiresAt: number | null }
interface UploadApi {
  list(): Promise<{ id: string, title: string, state: Ticket['state'] }[]>
  start(input: UploadStart): Promise<Ticket>
  status(id: string): Promise<Ticket>
  put(id: string, index: number, bytes: Uint8Array, signal: AbortSignal): Promise<Ticket>
  finish(id: string): Promise<Ticket>
  cancel(id: string): Promise<void>
}
// StemSong.video becomes string | null. Keep StemSong.shift = fileSec - splitSec.
// SongStem adds optional ownerScope and beatSource: 'mine' | 'stem'.
```

| Below `/api/stem/` and `/app/v1/` | Request and response |
|---|---|
| `GET uploads`, `POST uploads` | Own list, or UploadStart → Ticket. Same owner and verified digest return the same ID. |
| `GET uploads/{id}`, `PUT uploads/{id}/blocks/{n}` | Ticket. Zero-based sequential blocks, `next` is the first missing number. Raw octet-stream, 1 MiB except the exact tail. |
| `POST uploads/{id}/finish`, `DELETE uploads/{id}` | Start verification or poll the same result. Cancel unfinished upload → 204. |
| Existing `songs/{id}` routes | Use a private ID `u` plus 16 lowercase hex digits throughout. GET returns StemSong, DELETE purges, `used`, `sections`, `sheet` and AAC piece suffixes keep today's methods. Legacy 16-hex entries remain separate. |

## Release A

### 1. Trial before production work

**Files** (trial branch only) **W** `main.tsx`, +`trial/audio.ts`, +`trial/decoder.c`, +`trial/measure.ts`, `apps/studio-web/vite.config.mts`, **P** `audio/engine.ts`, +`docs/superpowers/trials/audio-phone.md`. Deliver the evidence and reproducible harness. Keep the trial route out of the release.

- [ ] At `/?audio-trial=1` add a local picker, Play, A/B, speed, click and a copyable result table. Compile pinned dr_mp3/dr_wav to WASM. Use the real worker, `wantedPieces`, mixer, stretcher and ClickTrack. Exercise the proposed `AudioSource` and a single stereo part. Record tool versions, build commands, test input hashes, device, OS and browser. No song or recording in Git.
- [ ] Generate deterministic tones with continuous carrier, numbered impulses and 120 BPM markers. Encode five-minute CBR and VBR MP3 (with and without a Xing table), mono/stereo PCM WAV at 44.1 and 48 kHz, and a near-300 MB WAV. Use a sequential decode of the same file for seek reference. Keep long inputs on the devices. Instrument allocations, queued bytes, output frames and missed blocks. Use actual audio capture for gap and pitch checks.
- [ ] Build as in `docs/deploy.md`. When authorised, coordinator pushes **only the trial branch** to GitHub and gives the owner the exact [Cloudflare Pages preview URL](https://developers.cloudflare.com/pages/configuration/preview-deployments/) and QR for that commit. Open it over HTTPS for [AudioWorklet](https://developer.mozilla.org/en-US/docs/Web/API/AudioWorklet) and [service workers](https://developer.mozilla.org/en-US/docs/Web/API/Service_Worker_API). Verify control by the worker after reload. Try iPhone Safari and Add to Home Screen separately, Android Chrome and PC Chrome. Launch again in airplane mode. Owner returns the on-page report for inaccessible hardware. Missing hardware or missing measurements mean pending.

| Named check on each target | Pass threshold |
|---|---|
| `boundedMemory` | Count live decoder WASM memory, encoded windows, transferred and queued PCM once each. Peak ≤48 MiB, ≤8 resident pieces, growth ≤4 MiB after 100 seeks and ten open/close cycles. Record process delta separately if available. No reload or audio suspension. |
| `firstSound` | Ten cold opens of an indexed song, Play to first non-silent output ≤1.5 s at p95. Report first import separately, ≤10 s for each five-minute file. |
| `vbrSeek` | 100 random seeks including last second and piece edges per format. First returned source frame within one 44.1 kHz frame of sequential reference, audible marker within 10 ms after latency correction. p95 seek to sound ≤500 ms. |
| `loopContinuity` | 100 wraps across pieces at 100%, 75% and 50%. Zero underruns, no extra silent span ≥3 ms on the carrier, source wrap at B → A within one frame. No audible pops. |
| `pitchAndClick` | 440 Hz stays within 1%, no missed/doubled click, click within 10 ms of the expected stretched beat at first and last wrap. |

**Done when** every row passes and the report includes the slowest run and instructions to repeat. On seek error rebuild the index with decoder pre-roll and absolute resampling phase. On stalls tune read-ahead within the cap. Rerun the failed cases and full matrix. If still failing, stop dependent work and trial sequential conversion to temporary disk-backed PCM blocks with explicit space checks. Require the same limits before changing the design. No hidden full-memory fallback.

### 2. File and beat rules

**Files** **C** `types.ts`, `index.ts`, +`audio.ts`, +`audio.spec.ts`. **W** `songs/SongsScreen.tsx` for the exhaustive kind label only.

- [ ] `gridAtHalfSpeed` turns 60 tapped BPM at half speed into 120. `beforeOne` covers an intro, `endsBeforeDuration` excludes the last frame boundary, `noAnchor` gives no click.
- [ ] Add the shared domain types, `audioBeats` and `originalBpm(tapped: number, rate: number): number`. Clamp to existing metronome BPM bounds. Keep decimals. Generate from One forward by integer multiples of 60/BPM, accent every fourth beat, leave the intro silent. Reject non-finite values.

**Done when** the rules work without DOM or STEM, existing kinds still typecheck and no UI offers audio yet.

### 3. Device store

**Files** **D** `db.ts`, `song-repository.ts`, `repositories.ts`, `index.ts`, +`audio-repository.ts`, +`audio-repository.spec.ts`.

- [ ] `upgradeFromFour` preserves all four old schemas' data. `abortAfterBlock`, `quotaOnCommit`, `renameAndRelink`, `readAcrossBlock` and `deleteWithSheet` check no dangling visible rows.
- [ ] Implement `AudioRepository` on `createDexieRepositories().audio`. Add Dexie 5 stores `audioFiles: 'fileId,sha256'`, `audioBlocks: '[fileId+index],fileId'` and `restoreRows: '[session+kind+id],session'`. Read only requested blocks. Store original slices under a fresh key while indexing. In one final transaction publish readiness and song, checking duplicate digest again. Read binary blocks on demand, with no raw data in the song list. On relink atomically update the file reference and retain song ID. Extend `SongRepository.remove` and `replaceAll`. Clean abandoned, unreferenced sessions on restart, excluding active tabs.

**Done when** a failed save never hides a previous copy and an audio file never enters `db.files` or `FileRepository.all`.

### 4. Decoder and metadata

**Files** **P** +`local-decoder.ts`, +`decode.worker.ts`, +`codec/decoder.c`, +`codec/build.mjs`, +`codec/decoder.wasm`, +`codec/NOTICE.md`, +`local-decoder.spec.ts`, `index.ts`, `libs/adapters/stem-player/package.json`, `package-lock.json`, `apps/studio-web/vite.config.mts`.

- [ ] `vbrWithoutIndex`, `mono48k`, `trimDelayOnce`, `badHeader`, `truncatedTail`, `hugeCover` and `abortSeek` use the trial's reference windows.
- [ ] Implement `inspectAudio`, `reindexAudio` and `openDecoder(source: AudioSource, index: AudioIndex): Promise<{ read(piece: number, signal: AbortSignal): Promise<Int16Array>, close(): void }>`. Pin the trial's sources and compiler, document a reproducible build and serve locally. Build sparse [dr_mp3 seek points](https://github.com/mackron/dr_libs/blob/master/dr_mp3.h) with reservoir pre-roll. Use the absolute source frame and both discard counts. Supply bounded read windows from the main thread to the worker and cancel stale requests by generation. Recover exact resampling phase on seek. Trim known padding once. Return 220,500 frames per piece except the tail. Duplicate mono. Validate actual frames, channels and limits.
- [ ] Hash incrementally with noble hashes. Read bounded tags with `music-metadata`, cap embedded art at 2 MiB and 4 megapixels before decoding, store at most 256 px. Fall back on absent, corrupt or excessive tags. Include licences. Add WASM to the existing Workbox glob and check its 6 MiB per-file ceiling.

**Done when** device-trial vectors agree, the worker terminates cleanly and the built precache contains all decoder assets.

### 5. One-track transport

**Files** **P** `audio/engine.ts`, `audio/core.ts`, `audio/clicks.ts`, `audio/worklet.ts`, `sound-engine.ts`, `index.ts`, +`local-loader.ts`, +`local-player.ts`, +`local-player.spec.ts`, +`audio/count-in.spec.ts`.

- [ ] `noNetworkProbe`, `dropOldSeek`, `tailWrap`, `countAtHalfSpeed`, `countOnRepeat`, `cancelOnPause` and `interruptionNeedsTap` cover the first and last audible frame.
- [ ] Add `PlayerEngine.createLocal` with the same arguments as `openLocal` returning `Promise<PlayerEngine>`. Inject a loader with `update(reading: number, loop: FrameLoop): void` and `dispose(): void` before the existing AAC probe. Reuse `audio/loader.ts` demand ordering and `audio/mixer.ts` with `parts: [pcm]` at gain one. Preserve six-part operation. Cancel stale loads and pin both loop edges.
- [ ] Implement `openLocal` and `AudioPlayer`. Map ratios to `setSpeed` percent, 25–200 in 1% steps. Add worklet messages for four-beat pre-roll and digit events. Prebuffer A, hold song time during counting, compensate stretcher latency, and emit exactly one pass per complete loop. Pause, seek and close cancel old counts. Resume context in the user gesture.

**Done when** the trial thresholds hold on the production engine and ordinary loops, counted repeats and remote playback all pass.

### 6. Single picker and recovery

**Files** **W** `songs/types.ts`, `songs/useSongs.ts`, `songs/AddSongSheet.tsx`, `songs/SongsScreen.tsx`, `songs/default-players.ts`, `app/app.tsx`, `settings/BackupSection.tsx`, +`songs/audio-import.spec.tsx`.

- [ ] `onePicker`, `firstSaveOffline`, `wrongOriginal`, `duplicateDigest`, `partialQuota` and `scoreStillOpens`. Verify cancelling selection or closing during inspection leaves the library unchanged.
- [ ] Add optional `audio: AudioRepository` to `AppDeps` and `SongRepos`, optional `inspectAudio` and `openLocal` factories to `PlayerFactories`, optional `relink(songId: string, file: File): Promise<void>` to `SongLibrary`. Keep `importFile(file: File): Promise<Song>`. Route MP3/WAV before `readBytes`. Check file size, `storageUsage` and header independently of MIME. Reuse the persistence request in **W** `main.tsx`. Add errors to `SongImportErrorCode` and `IMPORT_MESSAGES` using the design copy.
- [ ] Enable intake in trials with `import.meta.env.VITE_AUDIO_FILES === '1'`. When the archive port is absent, show the temporary warning in Settings, preserve the old GP/PDF export and relink missing music after restore. Do not label it a complete backup. Add duplicate/open, title editing, missing original and local-only removal. Never call `splits.forget` for audio. Keep `useSongs.update` protections for stem and found data.

**Done when** one Add button can import and reconnect without a service and the new row survives reload.

### 7. Practice page

**Files** **W** `app/app.tsx`, +`songs/AudioPlayerScreen.tsx`, +`songs/AudioBeatSheet.tsx`, +`songs/audio-player.css`, `songs/SongBar.tsx`, `songs/FillBar.tsx`, +`songs/AudioPlayerScreen.spec.tsx`.

- [ ] `tapThenOne`, `nudgeAndSave`, `practiceAfterReload`, `trainerWrapOnce`, `manualNowNext`, `noDrumControls` and `leaveDuringCount` cover local practice.
- [ ] Route audio before the PDF fallback. Use `Omit<YoutubePlayerScreenProps,'split'|'engine'>` plus `audio: AudioRepository` for the new page. Use `useTaps` for input, `AudioPlayer.time()` for One, `setGrid` for count and click. Reuse `LoopTrack`, `SectionStrip`, `SectionClean`, `SectionsSheet`, `useLoopTrainer` and `TrainerControls` without the YouTube rate filter. Use 1 s minimum loops and 10 ms fine adjustment. Show Click independently of Drums. Make both drum props optional in FillBar.
- [ ] Use `useFillScreen`, keyboard controls, wake lock and `onTransport` with `{ kind: 'song', songId }`. Apply the design at 320×568, 390×844 and 844×390. Release player, timers, cover URL and subscriptions on leave.

**Done when** the whole local practice flow works in airplane mode with STEM absent and no YouTube iframe.

### 8a. Streaming archive

**Files** **D** `backup.ts`, `index.ts`, +`archive.ts`, +`archive-restore.ts`, +`archive.spec.ts`, `libs/adapters/storage/package.json`, `package-lock.json`, +`docs/audio-licences.md`.

- [ ] `legacyOne` and `legacyTwoWithSheets` read real old shapes. `crossFourGiB` generates data lazily. `withoutMusic` retains practice and GP/PDF. `cancelAtLastBlock`, `badCrc`, `duplicatePath`, `oversizedEntry`, `wrongDigest` and `restoreInterrupted` keep the prior database.
- [ ] Implement `ArchivePort` using [zip.js](https://github.com/gildas-lormeau/zip.js) with ZIP64, sequential store-only writes, bounded chunks and backpressure. Estimate by summing sizes, encoded metadata and ZIP overhead in a read pass. Show estimates as “About”. Stream `tempodojo.json` with version 3, exportedAt, mode and counts, `records.ndjson` with typed settings, preset, progress, event, song, sheet and file metadata rows, `files/{id}` for scores/PDFs and `audio/{fileId}` for original bytes. Never export passes, upload jobs, thumbnails or seek indices. Pause conflicting writes or abort on library change.
- [ ] Use a seekable reader over selected Files, including ordered parts. Validate header and counts before allocating. Cap decompressed output at the declared entry sizes and the reserved available space. Stream-parse legacy arrays one record at a time. Stream each entry, checking actual lengths, CRC, names, IDs, references, versions and available space. Reject duplicates, traversal, missing parts and unexpected content. Parse old version 1/2 `tempodojo.json` with its existing defaults. Preserve existing byte helpers only for small legacy callers. Production never reads the archive via `readBytes`, `unzipSync` or `files.all()`.
- [ ] Stage rows in `restoreRows`, original blocks under fresh IDs and one legacy document at a time. Verify audio hash and rebuild the index using the decoder over staged blocks. Publish by cursor in one Dexie transaction with no external awaits. Retain matching local originals for omitted audio. Never clear unrelated kv keys. Recover or discard staging after cancellation or crash. Keep correction records, strip private access links and quarantine pending private edits until the same owner reconnects. Document third-party notices.

**Done when** both modes and both older versions round-trip with bounded buffers. Size growth never creates a whole-archive array, string or Blob in memory.

### 8b. Save, share and restore

**Files** **W** `app/app.tsx`, `settings/BackupSection.tsx`, `settings/backup.css`, +`platform/backup-save.ts`, +`platform/backup-disk.worker.ts`, +`settings/BackupFiles.spec.tsx`.

- [ ] `estimateBeforeTap`, `pickerNeedsGesture`, `shareRefusedZip`, `missingVolume`, `diskFull`, `cancelRestore` and `restoredGeneration`.
- [ ] Inject `archive?: ArchivePort` into AppDeps and BackupSection alongside the old BackupPort test seam. Until 8c passes expose With songs only in trial builds. App wiring passes a lazy `reindexAudio` callback to `createArchive` so storage has no dependency on the player. From step 10, production uses the streaming path exclusively; until then a build without `VITE_AUDIO_FILES=1` keeps today's screen, code and texts, and the new screen and streaming code load only in trial builds. Display both sizes and defaults. On click use the picker where supported. Otherwise write to a temporary origin-private file with a dedicated worker and sync access handle. Flush and close before `getFile()`. Offer a fresh Save or supported Share tap. Do not delete the file or revoke its URL until handoff finishes or the person confirms. Clean abandoned files on restart after offering recovery.
- [ ] For constrained handoff, allow one ZIP stream in ordered 64 MiB volumes. If temporary disk access is unavailable, save one ≤8 MiB part at a time via a bounded download Blob. Pause after each part for Save and confirmation. Use one random archive ID with zero-padded sequence numbers. Save a final manifest containing count, sizes and hashes. Label the files “Part [n]” and “Save the last file to finish your backup”. Restore with multi-selection, verify order, size and digest per part. Include only completed sets. No network relay. Handle quota, cancellation and unsupported APIs with the lighter choice. After successful import call `onImported` once, clear stale open songs and refresh the generation.

**Done when** an unsupported share target still permits file saving, and no temporary file is reported as an external backup.

### 8c. Real-device backup proof

**Files** +`docs/superpowers/trials/audio-backup.md`, +**W** `settings/backup-device.spec.ts`. Use a disposable trial build and fresh origins.

- [ ] `largeRoundTrip` saves and restores a generated >4 GiB library of distinct valid files ≤300 MB each. On both iPhone modes and Android Chrome record free space, path used, inspected destination sizes and post-restore hashes. Repeat offline. Exercise direct save, Safari Downloads, available Share targets, numbered volumes, cancellation, insufficient space and `practiceOnlyRelink`. Compare against 256 MiB input. Keep live archive buffers ≤32 MiB apart from one existing GP/PDF record. No reload, steadily growing heap or whole-file read. Inspect native memory where available.
- [ ] Verify v1/v2 imports and a missing final part on a real device. Require external Files/Downloads re-selection after clearing only the disposable test library. Never count an OPFS reread as export.

**Done when** every phone can independently save and restore the full set with bounded memory, and both lighter restore and cancelled restore behave as promised. Document which path passed. A simulator alone is pending.

### 9. Last feature in A — copy YouTube practice

**Files** **C** +`copy-practice.ts`, `index.ts`, +`copy-practice.spec.ts`. **W** `songs/AudioPlayerScreen.tsx`, `songs/YoutubePlayerScreen.tsx`, +`songs/CopyPractice.tsx`, +`songs/CopyPractice.spec.tsx`.

- [ ] `earlierIntro` maps 12→9 and 112→109. `lateDrift` rejects a 101 ms discrepancy. `correctedShiftOnce`, `clippedPreview`, `skipKeepsBoth` and `neverTwoPlayers` cover edits and isolation.
- [ ] Expose `copyPractice(from: Song, to: AudioSong, pairs: [number, number][], makeId: () => string): { preview: AudioSong, clipped: number, drift: boolean }`. Offer from audio options, with **Mark this beat** on a plain video and the file in turn. Stop each before opening the other. Require two ordered pairs, preview an ending and ask before replacing existing loop or speed. If drift exceeds 100 ms or anchors are missing, offer only speed. No auto-match by title.
- [ ] Add file minus video offset to time ranges. For checked `found.mine` use `shownList`, `sectionTitles` and `sectionEnd`, adding `found.shift` first. Clamp and show clipped or skipped ranges, drop loops under 1 s. Assign fresh IDs, avoid duplicate sections and preserve prior local sections. Copy `lastPercent`. No split IDs, unsent edits, draft, original bests or changes to the video.

**Done when** a confirmed copy plays at the checked points after reload and Cancel writes nothing.

### 10. A checks

**Files** **W** existing `app/App.spec.tsx`, `app/App.stem.spec.tsx`, `settings/BackupSection.spec.tsx`, `songs/AddSongSheet.spec.tsx`, `songs/useSongs.spec.tsx`, `songs/SongsScreen.spec.tsx`, **D** `backup.spec.ts` and `songs.spec.ts` only for intentional changes. **W** `app/app.tsx`, `songs/useSongs.ts`, `settings/BackupSection.tsx` to remove the temporary switches and warning. +`docs/superpowers/trials/audio-release-a.md`.

- [ ] A backup from a newer version must get its own message, never “damaged” or “not a backup”. Today’s screen calls a version 3 file damaged, so until this step trial backups are only opened in trial builds (review of 8b).
- [ ] Run the whole web check, all A cases and the step 1 matrix on the integrated preview. Exercise `freshOfflinePractice`, `videoTransferThenRestore` and `noStemRequests`. Capture the three layouts and fullscreen, keyboard, interruption and background return. Verify old video, sheet, GP and PDF flows. Check licence notices, offline cache and no trial assets.

**Done when** A passes with an unconfigured gateway and the owner can practise, copy, back up and restore on the phone. No B code needed.

## Release B

### B1. Room for the private tables

**Files** **N** `db.py`, `stem/deploy/tests/test_overlap.py`.

- [ ] Exercise existing `test_every_table_change_raises_the_schema` and `test_reject_newer_schema_before_writes`. Raise only `NEWEST_SCHEMA` from 4 to 5. Leave `SCHEMA` and tables at 4.

**Done when** the overlap suite passes. This compatibility version must be installed separately before the migration is released, following `stem/docs/deployment.md`. Building B2 can proceed on the integrated branch.

### B2. Private records and files

**Files** **N** `db.py`, +`private_library.py`, +**NT** `test_private_library.py`, `stem/deploy/tests/test_overlap.py`, +`stem/deploy/tests/fixtures/schema-5.sql`.

- [ ] `test_private_upgrade_from_four`, `test_two_devices_one_owner`, `test_equal_bytes_different_people`, `test_private_id_never_public` and overlap tests cover old and new slots.
- [ ] Set `SCHEMA = 5`. Add `_STEPS[5]` and `Database.validate` checks for `private_people(person_id, scope)`, `private_files(id, person_id, sha256, size, format, frames, title, song_id, state, next_block, touched)`, `private_blocks(id, n, sha256, size)` and `private_purge(song_id, path_key)`. Enforce unique public ID, internal song ID, (person, digest) and (id, n). Person removal must enqueue cleanup transactionally before cascade. Keep the purge key opaque and independent of name and digest.
- [ ] Implement `PrivateLibrary.find(person_id: int, entry_id: str) -> dict` and `reserve(person_id: int, fields: dict) -> dict`. Stable random scope per person, distinct from display name. Generate internal IDs `p` + 11 lowercase hex digits to fit worker length 12 but fail the public Library's 12-hex check. Store only below a sibling `private/` root. Never broaden the public validator. Prevent paths from request filenames. Use database uniqueness and existing shared locking across slots.

**Done when** public lists and direct public lookups cannot open private data and retries cannot reserve twice.

### B3. Gateway and proxy

**Files** `apps/stem-gateway/src/gateway.ts`, +`apps/stem-gateway/src/gateway.uploads.spec.ts`, `stem/deploy/nginx/nginx.conf`, +`stem/deploy/tests/test_upload_proxy.py`.

- [ ] `binaryAtLimit`, `chunkedOverLimit`, `wrongMethodOrOrigin`, `wrongPass`, `oldJsonLimit`, `scopeForwarded` and `test_proxy_only_block_path_accepts_mib` include body without Content-Length.
- [ ] Allow exactly the contract routes. Keep existing same-origin, pass, key, no-store and redirect rules. Verify the pass before reading binary. Only a block PUT may carry up to 1,048,576 bytes, octet-stream end to end. Count actual bytes and cancel excess. Ordinary requests stay JSON ≤16,000 bytes. Forward optional scope in activation replies and pass the `X-Stem-Scope` header for private routes, including audio fetches. Preserve the 20 s NAS deadline.
- [ ] Port 8422 currently has `client_max_body_size 16k`. Add a narrowly matched upload-block location with 1m, identical header stripping, slot and routing controls. Keep all other locations unchanged. The Pages function `functions/api/stem/[[path]].ts` already forwards the request body.

**Done when** gateway tests and the isolated proxy boundary test pass, including 1 MiB + 1 byte rejected. Coordinator records the separate proxy rollout requirement.

### B4. Resumable private intake

**Files** **N** `app.py`, `routes_app.py`, `__main__.py`, +`routes_uploads.py`, +`uploads.py`, +**NT** `test_uploads.py`.

- [ ] `test_interrupted_tail`, `test_retry_after_lost_reply`, `test_wrong_person_ticket`, `test_cancel_during_verify`, `test_disk_reserve`, `test_expired_restart` and `test_two_slots_finish_once`.
- [ ] Wire the private store in `build` and `create_app_api`. Extend `AppGuard` after key and live pass checks for just the same binary route. Return scope on activate/me. Use epoch milliseconds for expiry, null after queueing. Every private request must carry the verified session scope alongside the live pass. Compare it on the NAS, including on resume after another tab changes accounts. Reject mismatches before accepting body bytes. Never trust an owner ID from the client. Implement the UploadApi table. Check header, size ≤300,000,000, positive frames ≤476,280,000, allowed format, available disk including 2 GB reserve and the existing five waiting jobs per person (`entries.py`). Reject excessive bodies with 413, wrong block shape with 422, conflicts with 409 and full disk with 507.
- [ ] Persist each exact block under a temporary name, then rename and advance the receipt under lock. Identical repeats return current progress. Reject holes and different replays. Make finish short by persisting `verifying`. Publish with `anyway=true` and `hasVideo=false`. Failed or expired uploads must permit a fresh start by the same owner. The elected coordinator in `maintain` streams assembly, checks actual size, format and SHA-256, then publishes one private job. Recover after crash. Remove failed or stale temporary files, expire receiving tickets after 24 h and return a retryable failure. No call to `Library.add`, `Entries.add` or `same_file`.

**Done when** a new device of the same person can finish a transfer without resending confirmed blocks and neither route nor logs reveal another person's transfer.

### B5. Private split and analysis

**Files** **N** `private_library.py`, `app.py`, `queue.py`, `sections.py`, `section_scores.py`, `routes_worker.py`, **PC** `loop.py`, +**NT** `test_private_jobs.py`, +`stem/server/tests/worker/test_private_audio.py`.

- [ ] `test_private_never_queries_shared` and `test_shared_never_queries_private` exercise both arrival orders with identical tags, bytes and duration. `test_forged_same_source_and_print` targets `alike`, `source_of`, `save_print` and `same` directly. `test_private_skips_fingerprint` spies on the PC. `test_private_section_task` covers parts and result isolation.
- [ ] Supply a worker-only library facade to Queue and Sections for `list/get/folder/source/update/delete/cleanup`. Retain the public Library for public routes, Entries and imports. Resolve the internal prefix explicitly and include both queues in scheduling, recovery and lease checks. No private file in a public candidate list or public fingerprint table. Reject either private operand at every matching method, including callbacks. Filter private IDs from `section_scores.py` database queries as well as library scans.
- [ ] Issue source-file claims only with `anyway=true` and `video=false`. Existing `loop.py` bypasses `_look_for_same` on anyway. Reject private jobs if those flags disagree. Keep protocol 4 and section protocol 1 unchanged. Do not dispatch private work to older job protocols. Validate decoded duration through `process.py` and `audio.py`, retain original frame count for alignment. Clean PC scratch after delivery, cancellation and restart. Remove the NAS original after success, expire failed originals after 24 h, require resend thereafter.

**Done when** two people and a public song with identical audio generate three independent jobs with independent beats, tracks, section runs and hits, including after a retry.

### B6. Results, deletion and account removal

**Files** **N** `routes_app.py`, `routes_songs.py`, `sheets.py`, `sections.py`, `people.py`, `__main__.py`, `private_library.py`, +`private_delete.py`, +**NT** `test_private_results.py`.

- [ ] `test_other_owner_gets_missing_everywhere` covers metadata, audio, section edits, sheets, usage, cancellation and deletion. `test_admin_cannot_list_or_read`, `test_account_purge`, `test_delete_during_split` and `test_late_sheet_after_delete` include a coordinator restart.
- [ ] Branch the existing `find` in `create_app_api` on private ID. Resolve ownership before looking at status or paths. Return the same 404 as missing. Reuse `shown` with null video, selectors for the correct library, `Sections.answer/save`, `Sheets.news/answer/save` and existing AAC part validation. Keep private usage out of shared analytics and admin routes. Store split-relative edits. For the same source start at shift zero and verify timing in B9.
- [ ] On DELETE revoke the owner mapping and invalidate leases in a transaction, then drain the durable purge queue. Stop retries. Purge source, blocks, split, prints, plays, jobs, settings, temporary results, section tables, sheet marks and any editor rows. Override `Sections.forget_song` retention for private IDs. Apply the same cleanup on `People.remove`, even during slot handoff. Refresh the rolling database backup after purge, prevent older snapshots from resurrecting revoked rows and document snapshot retention before enabling B.

**Done when** repeated removal is safe, local originals survive, late PC results cannot republish anything and the coordinator verifies physical cleanup as well as access denial.

### B7. Typed browser client

**Files** **P** `api.ts`, `contract.ts`, `open-split.ts`, +`api.uploads.spec.ts`. **C** `types.ts`.

- [ ] `putIsBinary`, `parseBoundedTicket`, `oldGatewayNoScope`, `abortWhileSending` and `rejectNullPicture` verify both contract generations.
- [ ] Implement `UploadApi`, `SongStem` additions and checked parsing of scope, IDs, counts, frames and states. Bind all private requests to the verified scope using `X-Stem-Scope`. Expose `StemApi.privateFetch?: typeof fetch` bound to that scope for the `openSound` fetch override in B9, restricted to same-origin private piece URLs. Use an abortable binary path alongside `createStemApi` JSON requests. Keep existing `StemError` meanings and distinguish retryable transport errors from refused uploads. Require a valid non-null video ID before `openSplit` can create a picture. Existing `pieceUrl` continues to use the public-facing entry ID.

**Done when** mocked gateway traces match B3/B4 byte for byte, old links still play and an older server never advertises upload support.

### B8. Send and manage

**Files** **W** `stem/types.ts`, `stem/useStem.ts`, `stem/useSplits.ts`, `app/app.tsx`, `songs/SongsScreen.tsx`, +`stem/useUploads.ts`, +`stem/UploadsSheet.tsx`, +`stem/useUploads.spec.tsx`, **D** `archive.ts`, `song-repository.ts`.

- [ ] `noConsentNoDigest`, `resumeAfterReload`, `twoDevicesOneRecording`, `accountSwitchDuringPut`, `removeHereOnly`, `offlineDeletePending` and `restoreNeverPosts`.
- [ ] Show Send only on audio with a verified scope. Extend `StemAccess` on-state with optional `scope: string` populated from activate/me. A cached name alone never enables transfers. Check `me` after reload, keep the upload flow outside the YouTube-only `useSplits` loop. Persist ticket and intent under scope and file key in kv. Re-read status before resuming. Read one local block at a time. Retry online with bounded backoff and explicit Resume after suspension. Failed verification requires a fresh transfer. Cancel clears local progress only after acknowledgement.
- [ ] Use `StemLibrary.setStem` for accepted jobs. Add My uploads even without a local song. Queue explicit remote erasure by scope and entry, independent of device removal. Clear linked private caches on revocation, deletion or sign-out, guard against late writes and stop pending edits crossing accounts. Archive only personal practice and corrections for private jobs, tagged with non-secret scope and recording digest. Keep restored corrections dormant until same scope, recording and run are verified.

**Done when** losing internet, signing out or deleting the split always leaves A playable, with accurate progress and a recoverable pending action.

### B9. Audio with private results

**Files** **P** `local-player.ts`, `index.ts`, +`private-player.ts`, +`private-player.spec.ts`. **W** `songs/AudioPlayerScreen.tsx`, `songs/ViewButton.tsx`, `songs/SheetStage.tsx`, `stem/useDrumSheet.ts`, `stem/useFoundSections.ts`, +`stem/PrivateSongScreen.tsx`, `app/app.tsx`, +`stem/PrivateSongScreen.spec.tsx`.

- [ ] `readyDoesNotSwitch`, `delayCompensatedOnce`, `rejectDriftingPair`, `noPictureFactory`, `toggleBeatSource`, `sheetFollowsLoop` and `lostPartReturnsToFile`.
- [ ] Implement `openPrivate(song: StemSong, api: StemApi, onLost: (why: LostReason) => void): AudioPlayer & Pick<SplitPlayer,'setDrums'|'setLevels'>` with `openSound` using `{ ask: api.privateFetch }` and the A transport. Require the scoped fetch before making any private piece request. Check the local and recombined split at two separated, non-silent windows by transient alignment within ±250 ms. Use one local offset if estimates agree within 10 ms. Measure in a separate preparation call `alignPrivate(local: AudioSource, index: AudioIndex, remote: StemSong, api: StemApi): Promise<number | null>` before opening playback. Give the player a copy with that shift. Keep the offset local, including when `useFoundSections` refreshes. If ambiguous, require explicit two-point alignment as in A9. Reject drift. Apply file = split + shift once on display and inverse on seek, loop, beat and sheet operations.
- [ ] Follow `StemSongScreen.tsx` polling and lost-state behaviour, with local fallback instead of video or link re-add. Inject `useFoundSections(song, library, stem)` and `useDrumSheet(song, stem, loaded, double, sheets)` after owner verification. Use `SoundsSheet`, `SheetStage` and `ViewButton` with Song as the return label. Preserve local BPM, speed and sections. Pause before changing sources, hand over once, restore position and mix and never overlap sounds. Missing AAC support leaves local playback available.

**Done when** play, count-in, click, loop, sheet, corrections and drums work without a video object and all A tests pass.

### B10. Two-way isolation and release checks

**Files** +**NT** `test_private_end_to_end.py`, +`docs/superpowers/trials/audio-release-b.md`, `stem/LICENCES.md`. Existing tests only as needed in **NT** `test_app_api.py`, `test_same.py`, `test_queue.py`, `test_section_scores.py`, `stem/deploy/tests/test_proxy.py`, `apps/stem-gateway/src/gateway.spec.ts`, **P** `api.spec.ts` and **W** `stem/useStem.spec.tsx`, `stem/useSplits.spec.tsx`, `stem/StemSongScreen.spec.tsx`.

- [ ] `test_private_first_public_second` and `test_public_first_private_second` exercise identical bytes, retagged copies and equal-duration recordings through real HTTP handlers with fake worker results. Check admin detail, usage, lists, prints, direct worker requests and sheets. Repeat with two different owners and two devices for one owner. Verify no cross-person response reveals a hit. Test expired pass, interrupted PUT, late result, purge during analysis and restart.
- [ ] Whole web check. In `stem/` run `uv run pytest server/tests deploy/tests`, `npm --prefix web test`, `npm --prefix web run build` and `npm --prefix web run e2e` in an isolated test environment. Use the trial keys, disposable data and local bridge in `docs/deploy.md`. Pages previews have no STEM binding. Verify A on the preview, B on the isolated bridge and mobile B with an authorised HTTPS test endpoint. Keep real services out of tests.

**Done when** all suites and both isolation directions pass, schema/proxy/gateway order is documented and no claim of commercial clearance is made.

## Review focus and handoff

A and B each get an independent read-only review of the integrated diff, acceptance evidence and spec. **Files** are that release's trial reports and named changes above. **Interface** is a written verdict with file and line for each blocker. Recheck `vbrSeek` at EOF, `cancelAtLastBlock` with existing songs, `wrongOriginal` after retagging, `accountSwitchDuringPut` and `test_late_sheet_after_delete`. **Done when** each is covered and no blocking issue remains. Coordinator handles release only as authorised. For B install B1 first, then migration and private service, proxy, gateway and feature exposure last. A remains usable if B rolls back.
