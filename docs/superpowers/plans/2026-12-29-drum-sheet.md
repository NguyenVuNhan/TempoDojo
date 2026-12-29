# STEM writes a draft of the drum sheet: building plan

Design: `../specs/2026-12-29-drum-sheet-design.md`. **Step 1 decides whether the rest is built.** Pictures: `C:/Users/NvN/AppData/Local/Temp/sec/pictures-sheet`.

## Rules for every step

- One worker session, own worktree, own branch from `feat/drum-sheet`. If something is missing or contradicts the code, stop and report.
- **Only `find_hits.py`, its entry in `FINDERS` and the licence texts may contain the word ADTOF.** Everything else says `hits`.
- No model file, sound or reference sheet in the repository, the image or a test. Tests use made-up hits.
- Nothing here changes a song's `status`, `progress` or `error`, or writes to `Song.sections` or `Song.found`.
- Times on the way and in STEM are times in the split. The video's time is that plus `shift`; only the screen converts.
- Gemini writes new tests and changes no old ones. It lists old tests that fail on purpose; step 13 changes them. The coordinator reads the diff and runs what stands under "Done when".
- App: `npx nx test <project>`, `npx nx run-many -t lint typecheck`. STEM, in `stem/`: `uv run pytest <file>`.

## Order

| Step | Branch | Who | Waits for |
|---|---|---|---|
| 1 Measurement | `test/sheet-rules` | Codex Astra, medium | the owner's yes |
| 2 Room for the new table, **released first** | `chore/schema-4-room` | Codex Astra, medium | 1 passed |
| 3 Gateway's two lines | `feat/sheet-gateway` | Gemini Helium, high | 1 |
| 4 PC: hearing the drums | `feat/sheet-hits` | Gemini Neon, high | 1 |
| 5 NAS: drafts | `feat/sheet-drafts` | Gemini Neon, high | 1 |
| 6 NAS: corrections | `feat/sheet-marks` | Gemini Neon, high | 2, 5 |
| 7 Rules in the app: bars, corrections, sheet | `feat/sheet-core` | Gemini Neon, high | 1 |
| 8 The sheet on the screen | `feat/sheet-view` | Gemini Neon, high | 7 |
| 9 Sound without the picture | `feat/sheet-sound` | Gemini Neon, high | – |
| 10 Fetching, storing, sending | `feat/sheet-storage` | Gemini Neon, high | 7 |
| 11 Button and sheet on the video page | `feat/sheet-page` | Gemini Neon, high | 8, 9, 10 |
| 12 Correcting | `feat/sheet-correcting` | Gemini Neon, high | 11 |
| 13 Old tests, whole check, pictures | `test/sheet-old-tests` | Codex Astra, medium | 3–12 |
| 14 Licences and documents | `docs/sheet-licences` | Codex Luna, low | 4 |
| Final review | – | Claude Opus, medium | 13, 14 |
| 15 Release | – | coordinator, owner | review |

Each step leaves the app working: 3 to 10 add things nobody sees, 11 shows the sheet, 12 corrects it. If one stops after 11, the owner already has a sheet to play from.

## Shared interfaces

### The program and the PC

Called like the other finders: `python <program> <parts folder> <out.json> <models folder> <cuda|cpu> <limit in MiB>`. Exit code 0 done, 3 out of memory, anything else broken. `out.json` is `{"raw", "seconds", "peakMiB"}`:

```jsonc
// raw of every model whose name starts with "hits."
{ "format": 1,
  "hits": [[63.42, "snare", 0.71, 0.93]],   // t, kind, strength, sure. Rising t. t 3 digits, the rest 2
  "doubt": null,                              // or "soft", "few"
  "heard": {} }                               // the model's own answer, at most 600 kB
```

`kind` is `family` or `family.detail`, small letters. Families: `kick`, `snare`, `tom`, `hihat`, `cymbal`. Details known so far: `tom.high|mid|low`, `hihat.closed|open|pedal`, `cymbal.crash|ride`. Unknown details are allowed; other families too, and
aren't drawn. At most 20,000 hits.

### NAS and app

```ts
// libs/core/drumsheet/src/types.ts (step 7). STEM uses the same names.
export type Hit = [t: number, kind: string, strength: number, sure: number];
/** `sheet` in the answer about a song. */
export interface SheetNews { state: 'waiting' | 'ready' | 'none'; run: string | null; marksAt: number }
/** GET songs/{id}/sheet */
export interface SheetAnswer { state: SheetNews['state']; run: string | null; hits: Hit[]; doubt: 'soft' | 'few' | null; marks: SheetMark[]; marksAt: number }

interface MarkBase { id: string; at: number; /** The run it was made on. */ base: string; /** The bar's beginning and end, then. */ bar: [from: number, to: number] }
export type SheetMark = MarkBase & (
  | { say: 'is'; t: number; kind: string }
  | { say: 'not'; t: number; kind: string }
  /** The bar holds exactly these notes. */
  | { say: 'right'; notes: [t: number, kind: string][] }
  /** Forget everything said before about the times in `bar`; for the whole song, bar is [0, duration]. */
  | { say: 'draft' }
  /** Takes one mark back. */
  | { say: 'undo'; of: string });
```

`PUT songs/{id}/sheet` takes `{marks: SheetMark[]}`, at most 50 and under 15,000 bytes, and answers `{kept: string[], marksAt}`. `at` and `marksAt` are milliseconds; `marksAt` is when the NAS last stored a mark of this person for this song, 0 if never.

### Sheet and view

```ts
// libs/core/drumsheet/src/types.ts
export interface SheetNote { t: number; kind: string; sure: boolean }
export interface SheetPlace { notes: SheetNote[] }
/** One beat with its places: 1, 2, 3, 4, 6 or 8. */
export interface SheetBeat { t: number; places: SheetPlace[] }
export interface SheetBar { number: number; from: number; to: number; steady: boolean; beats: SheetBeat[] }
export interface DrumSheet { unit: 4 | 8; bars: SheetBar[] }
```

`DrumSheet` knows nothing of STEM, songs or alphaTab. An exercise or an own sheet can be one later.

## 1. Measurement

**Needs from the owner first:** a yes, and five songs from STEM: three with an ordinary drum kit in different styles, two with brushes, hand drums or no drums. Allowed: the processor only, two threads, while nothing else runs on the PC. About 15 minutes of computing.

Files: new `stem/server/stemapp/worker/find_hits.py`, new `stem/docs/experiments/2026-12-29-drum-sheet/rules.md`, scripts beside it. Data stays in a new folder `E:/sheet-rules`. `E:/drum-sheet-trial` is read only.

- Write `find_hits.py` for real use from `transcribe.py` on `test/drum-sheet`: both hearings one after the other, windows of 30 s with 1 s before and after, the maker's thresholds, and **the strength at each peak**, which the trial threw away. `strength` is the
  rank among the same kind in the song. Loudness per kind is the median of the 70 ms after the hits in the drums track.
- **Combining:** five ways: drums track; full song; everything from either; only what both have; drums track plus hi-hats of the full song. Measured per kind on every song with a reference.
- **Bars:** the steps of the design, in Python, checked against `reference/*.json` with **one** offset for the whole song. Count bars of odd length, and check that bars *begin* where the reference's do. Try the prices 2, 3 and 4 for an odd bar; take what holds for all songs.
- **Sureness:** the table by kind, third of strength and "in both / in one", with fewer than 20 notes in a cell taken from the row above it. Always measured on a song that wasn't used for the table. Compare with strength alone and agreement alone. The simplest that passes wins.
- **Doubt:** loudness per kind and the other numbers of the design for the trial's songs and the owner's five.
- Seconds and highest memory per song in the real worker image with two threads.

| Must hold | Pass |
|---|---|
| Combining | The Fate of Ophelia: hi-hats at least 80 % found and 90 % right, and snares no less right than from the drums track. C.h.a.o.s.m.y.t.h.: kick and snare lose at most 1 point |
| Bars | C.h.a.o.s.m.y.t.h. at least 85 % over the whole song and 80 % after bar 80, with bars beginning in the right place. Black Parade at least 55 % after its slow beginning. No song gets worse |
| Sureness | white notes at least 90 % right, grey ones at most 60 %, at most 25 % of all notes grey |
| Doubt | Snowman and the owner's two are doubtful; the owner's three, Ophelia, C.h.a.o.s.m.y.t.h. and Black Parade aren't |
| Effort | under 2 minutes and 1.5 GB per song |

| Result | Then |
|---|---|
| All hold | build; `rules.md` names the final numbers and this plan's and the design's numbers are corrected |
| Only combining fails | build with the drums track alone |
| Sureness or doubt fails | stop and ask the owner: more songs, another rule, or a sheet without grey |
| Bars fail | **stop.** A sheet with wrong bars is of no use |

**Done when:** `rules.md` has the tables, the result of each row and how to repeat it, and a run of `find_hits.py` prints `raw` as above for all songs.

**Step 1 outcome (2026-12-29):** ADTOF (`hits.adtof`) won clearly over Dettato (`kit.onnx`). Combining, Bars (`price = 3`, Chaos 86.5% whole / 84.8% >bar 80, Parade 71.8% ≥66 with bar starts confirmed), and Effort (10.5–22.3 s, 306–362 MiB on 2 CPU threads) all pass. Sureness passes with the simpler score+source rule (`both` +0.15, `mix` hi-hat +0.20, `drums`-only −0.15; 90.5% white / 51.3% grey / 17.2% grey share), whereas the original lookup table failed; Doubt gets 9/10 (loud hand drums *Allada* need `tom > snare` for 10/10). Final constants from `rules.md`: odd-bar price `3`, sureness cut `0.70`, grid cut `45 ms`, merge window `50 ms`, `adtof.onnx` size `2171762` B, SHA-256 `189ca3c2bc7339a5f0fdc0bb11069d4bcc4fafabd142e945228c368c379b6227`. Confirm Sureness rule and hand-drum Doubt option with the owner before starting step 2.

## 2. Room for the new table

Files: `stem/server/stemapp/nas/db.py` (`NEWEST_SCHEMA = 4`, nothing else), `stem/deploy/tests/test_overlap.py`.

It must run on the NAS before step 6 is released. It may travel with any earlier release.

**Done when:** `uv run pytest deploy/tests/test_overlap.py server/tests/nas` passes.

## 3. Gateway's two lines

Files: `apps/stem-gateway/src/gateway.ts`, new `apps/stem-gateway/src/gateway.sheet.spec.ts`.

`GET` and `PUT` for `/^songs\/[0-9a-f]{16}\/sheet$/`. Tests like `gateway.sections.spec.ts`: with body and pass, not from another site, not over 16,000 bytes, a large answer (200 kB) arrives whole, other methods get 404.

**Done when:** all tests of `stem-gateway` pass.

## 4. PC: hearing the drums

Files: `find_hits.py` (from step 1, with the table of sureness), `section_envs.py`, `sections.py` in `stem/server/stemapp/worker/`, new `stem/server/tests/worker/test_find_hits.py`, new `test_hits_task.py`.

- `Finder` for `hits.adtof`, version `<first 7 of the file's commit>-1`; the last number rises with our own rules. One file (`adtof.onnx`, 2,171,762 B, SHA-256 `189ca3c2bc7339a5f0fdc0bb11069d4bcc4fafabd142e945228c368c379b6227`, `CC BY-NC-SA 4.0`). `project=""` means the worker's own Python, which has `onnxruntime`: no environment is
  installed, and the 20 GB check doesn't apply.
- `Finder` gets `device: "cuda" | "cpu"` and `parts: tuple[str, ...]`. Processor finders are offered without looking for room on the card, like `drums`. They get a limit of 1536 MiB and 10 minutes.
- The licence sentence stands above the entry.

Tests: stand-in model file and session; combining, the table, both doubts, silence, a song shorter than a window, a hit on a window's edge counted once, wrong SHA-256, no room on the card and hits still offered, stopping within 6 s for a song, all
existing worker tests unchanged.

**Done when:** the new tests and `server/tests/worker` pass.

## 5. NAS: drafts

Files: `sections.py`, `section_scores.py`, `routes_app.py` in `stem/server/stemapp/nas/`, new `sheets.py` there, new `stem/server/tests/nas/test_sheet_drafts.py`.

- `_pick`: after `drums` and `songformer`, before `allinone`, every offered model whose name starts with `hits.`.
- `_validate_raw` for `hits.…`: the format above, with finite rising times within the song (equal times allowed), `sure` and `strength` from 0 to 1, kinds of at most 40 characters `[a-z.]`. `shown` and `rules` stay empty. The comparison leaves out `hits.%`.
- `sheets.py`: `news(person, song)` for the answer about a song, `answer(person, song)` for `GET songs/{id}/sheet`. The newest run of any `hits.…` counts. `none` after the last try of every known version, as in `Sections.answer`. `marks` is `[]` and `marksAt` 0 until step 6. `heard` never leaves the NAS.

Tests: order in the queue, a new version and a new model while the old draft still shows, all states, limits, the comparison unchanged, an older worker, a song that isn't on the person's list, no change to `song.json`.

**Done when:** the new tests and `server/tests/nas` pass.

## 6. NAS: corrections

Files: `db.py`, `sheets.py`, `routes_app.py`, new `stem/deploy/tests/fixtures/schema-4.sql`, new `stem/server/tests/nas/test_sheet_marks.py`.

```sql
CREATE TABLE sheet_marks (id TEXT PRIMARY KEY, person_id INTEGER REFERENCES people(id) ON DELETE SET NULL, song_id TEXT NOT NULL, base TEXT NOT NULL,
    say TEXT NOT NULL, bar_from REAL NOT NULL, bar_to REAL NOT NULL, data TEXT NOT NULL, at REAL NOT NULL, saved REAL NOT NULL);
CREATE INDEX sheet_marks_by_song ON sheet_marks (song_id, person_id);
```

- The drum sheet editor (a later project, branch `docs/drum-sheet-editor`) needs room in schema 4 too: `sheet_marks` also gets the column `taken TEXT`, and the tables `sheet_own` and `sheet_own_old` with their index are created exactly as in section 4 of its design. They stay empty and nothing here reads them.

- `SCHEMA = 4`. Marks are only ever added. The same id twice is stored once and is in `kept`. The id of somebody else's mark isn't in `kept`.
- 422 with a plain sentence for anything that doesn't fit the interface; `notes` at most 200. `at` more than a day ahead becomes now. At most 20,000 marks per person and song.
- If the song wasn't in `section_songs` yet, it is added, so that marks make sense after it is deleted. Deleting a song keeps marks; a removed person's marks stay without a name.

Tests: sending twice, two phones, two people, limits, order, a deleted song, a removed person, upgrade from schema 3 and the older version running on schema 4.

**Done when:** the new tests, `server/tests/nas` and `deploy/tests/test_overlap.py` pass.

## 7. Rules in the app

Files: new library `libs/core/drumsheet` (same set-up as `libs/core/songlab`, tag `scope:core`), with `types.ts`, `bars.ts`, `marks.ts`, `sheet.ts`, `index.ts` and a spec for each; `felt-beats.ts` moves from `libs/adapters/stem-player` to `libs/core/songlab`, and
`stem-player` passes its exports on, so no other import changes.

```ts
export interface Bars { unit: 4 | 8; list: { from: number; to: number; steady: boolean; beats: number[] }[] }
/** From felt beats. Null without a usable beat. */
export function steadyBars(felt: [t: number, down: 0 | 1][], duration: number): Bars | null;
/** Share of the song's time in bars that aren't steady. Above 0.2 the sheet is doubtful. */
export function unsteadyShare(bars: Bars): number;
/** Lays what the person said over the hits. Doesn't change its arguments. */
export function withMarks(hits: Hit[], marks: SheetMark[]): { t: number; kind: string; sure: number; said: boolean }[];
export function buildSheet(notes: ReturnType<typeof withMarks>, bars: Bars): DrumSheet;
export function familyOf(kind: string): string;
/** What Undo would take back: the newest mark that nobody took back yet. */
export function lastMark(marks: SheetMark[]): SheetMark | null;
```

- `withMarks`: marks in the order of `at`, then `id`. `undo` first removes what it names, also another `undo`. For one family within 50 ms the latest of `is` and `not` counts. `is` on a hit makes it sure and keeps the hit's detail if the mark has none; without a hit it
  adds a note. `right` replaces everything in the bar's time. `draft` forgets marks whose time, or for `right` whose bar's middle, lies in it.
- `buildSheet`: places as in `subdivision` of the trial's `sheet.py`; two hits of one family in one place become one, the nearer and surer. `sure` is `said || (sure >= 0.7 && distance <= 45 ms)`.
- The prices, 0.7, 45 ms and 50 ms are constants with the numbers of `rules.md`.

Tests: the beats of C.h.a.o.s.m.y.t.h. as a fixture (only times) give bars of 4 throughout, a real change to 3/4 for 8 bars survives, one odd bar, pickup, felt pairs become 4, 6/8, no beats; every kind of mark, undo of undo, two phones in both orders,
**the same marks on the hits of another model with finer kinds**, a mark whose note is gone, repaired bars under old marks; triplets, 32nds, a beat without notes.

**Done when:** the new tests and those of `core-songlab` and `stem-player` pass, and `studio-web` typechecks.

## 8. The sheet on the screen

Files: new `libs/adapters/notation/src/sheet-view.ts`, new `sheet-score.ts`, `index.ts`, their specs; shared parts of `alphatab-player.ts` (theme, styles, scrolling to a row) move to a file both use.

```ts
export interface SheetView {
  /** Draws, or redraws from the first bar that changed, and keeps its place. */
  show(sheet: DrumSheet): void;
  /** Seconds, at any speed. Called about 20 times a second while playing, and after every jump. */
  follow(t: number, playing: boolean): void;
  setLoop(range: { a: number; b: number } | null): void;
  onTap(cb: (t: number) => void): () => void;
  /** Correcting: only this bar, with one beat framed (0-based indexes into sheet.bars and beats). Null shows everything again. */
  setBar(at: { bar: number; beat: number } | null): void;
  setLayout(layout: ScoreLayout): void;
  destroy(): void;
}
export interface SheetColors {
  note: string;
  grey: string;
  staffLine: string;
  barLine: string;
  barNumber: string;
  cursor: string;
  playingBar: string;
  loop: string;
  frame: string;
}
export interface SheetViewOptions extends NotationOptions {
  fontDirectory: string;
  colors: SheetColors;
}
export function createSheetView(el: HTMLElement, opts: SheetViewOptions): SheetView;
```

- `sheet-score.ts` builds alphaTab's `Score` directly, not through a file: one percussion staff, a neutral clef, one voice, stems up, articulations as in the design (staff lines: kick 7, snare 3, toms 1, 2 and 5, hi-hat −1, cymbals −2; diamond U+E0DD). A note lasts until the next in its beat. Grey through `note.style`.
  Dashed bar lines and `Bars unsure` where `steady` is false. No dynamics, titles or tempo words.
- `PlayerMode.EnabledExternalMedia`, one sync point per bar from `from`. **Without a sound font: a test fails if one is requested.** alphaTab never starts or stops anything by itself; its handler's `play`, `pause` and `seekTo` do nothing, and a tap goes to `onTap`.
- Colours and the address of the music font come in as options of `createSheetView`; the two files never read a CSS variable themselves, because the STEM site will use them with other names. The app passes: notes `--fg`, grey `--fg-dim`, staff lines the new token `--staff-line: #5a5a5a` in `styles.css`. Loop and playing bar as in the Guitar Pro score.
- Every kind of drum gets an alphaTab name of its own, such as `Hihat open`, also where two share a line and head. Otherwise they become one kind when the score is written to a Guitar Pro file later.
- **First try it alone:** 125 bars, on a phone or with the processor slowed four times: first drawing under 2 s, redrawing after one correction under 300 ms, no visible stutter of the line. If alphaTab's outside mode can't do that, use `PlayerMode.Disabled` and an own line placed by `boundsLookup`; the interface stays.

**Done when:** new tests and all of `notation` pass, the numbers of the trial are in the report, and a small page outside the repository shows bars 25 to 32 like picture `3-sheet.png`.

## 9. Sound without the picture

Files: `contract.ts`, `split-player.ts` in `libs/adapters/stem-player/src`, `test-fakes.ts`, new `split-player.picture.spec.ts`.

`SplitPlayer.showPicture(on: boolean): void`, on at first.

- **Off:** the picture is paused and no longer followed; the sound goes on without a gap. Play starts at once and doesn't wait for the picture, also the first time. No message about the picture. YouTube reports its stop late: that must **not** stop the sound (`picStopTimer`).
- **On while playing:** seek to the sound, play, follow. **On while stopped:** only seek. If the picture failed meanwhile: `soundOnly`, as today.
- Loops, jumps, speeds, mute, `rates()` and hiding the page work the same in both.

Tests with the fakes: switching while playing, stopped, waiting for the picture, waiting for the sound, in a loop, at the end, twice quickly, with a late stop report, with a failing picture.

**Done when:** the new tests and all of `stem-player` pass.

## 10. Fetching, storing, sending

Files: `contract.ts`, `api.ts` in `stem-player` (`StemSong.sheet?: SheetNews`, `sheet(id)`, `saveMarks(id, marks)`), `libs/adapters/storage/src/db.ts` (version 4, table `sheets: 'songId'`), new `sheet-repository.ts`, `backup.ts`, new `apps/studio-web/src/stem/useDrumSheet.ts`, their specs.

```ts
export interface StoredSheet {
  songId: string;
  answer: SheetAnswer;
  /** Not in STEM yet, oldest first. */
  unsent: SheetMark[];
  beats: [t: number, down: 0 | 1][];
  duration: number;
}
export interface SheetTools {
  state: 'absent' | 'waiting' | 'none' | 'doubtful' | 'ready';
  doubt: 'soft' | 'few' | 'bars' | null;
  sheet: DrumSheet | null;
  grey: number;
  /** Each kind of mark without `id`, `at` and `base`, which the hook adds. */
  say(marks: NewMark[]): void;
  undo(): void; canUndo: boolean;
  /** Asks STEM again while waiting, at most every 30 s. */
  look(): void;
}
export function useDrumSheet(song: Song, stem: Stem, loaded: StemSong | null, double: boolean, sheets: SheetRepository): SheetTools;
```

- Reuse the loaded song. With no answer yet, draw from stored beats and duration and refresh when STEM is available. Each call to say is one undo step with one increasing timestamp shared by its marks.
- Sending as in `useFoundSections`: 2 s after the last change, on leaving, and when STEM answers again; what isn't in `kept` stays. Up to 20 steps can be undone, also after closing.
- The answer is fetched only if `run` or `marksAt` is new. An answer that doesn't fit the type counts as missing; fields the app doesn't know are ignored and don't make it unfit. A failed fetch keeps what is stored.
- The backup carries `sheets` as an optional field. An older app must still read it: test with today's `importBackup`. Removing a song removes its row.

**Done when:** the new tests, `stem-player`, `storage` and `studio-web` pass.

## 11. Button and sheet on the video page

Files: `YoutubePlayerScreen.tsx`, `FillBar.tsx`, `StemSongScreen.tsx`, `song-player.css`, `fill-screen.css`, new `SheetStage.tsx`, `sheet-stage.css`, `ViewButton.tsx` in `apps/studio-web/src`, `songs/types.ts` (`PlayerFactories.sheet`), `default-players.ts`, `apps/studio-web/DESIGN.md`, specs.

- StemSongScreen passes mode.song to useDrumSheet for a split, null otherwise, and the sheet repository from the app.
- `ViewButton` in the head line beside `Fill screen` and in the left strip, words and icon as in pictures 1 to 4. Only with `split` and `tools.state !== 'absent'`.
- The video box stays in the page, invisible and without touch, and `showPicture(false)` is called **before** it disappears. No second player is made, and turning the phone or changing to fullscreen keeps the view.
- `SheetStage`: `SheetView`, the line `Bar 26 · Chorus 1`, `Correct` (nothing behind it until step 12, so not shown), the large count-in, and the words for each state with `Back to the video` and `Show it anyway`. The latter lasts until one leaves the song.
- alphaTab is loaded when the button is first pressed, not with the page.
- Its position comes from the player's `time()` with `requestAnimationFrame`, not from the 250 ms clock. Tap: the page's own jump, as from the timeline.
- `DESIGN.md`: the button, the sheet, grey notes, the diamond.

Tests with fakes: every state, switching while playing and stopped, tap inside and outside the loop, fullscreen, normal video without the button, older STEM, focus after switching, `Space`.

**Done when:** the new tests and `studio-web` pass, with pictures at 320x568, 390x844 and 844x390 beside the design's.

## 12. Correcting

Files: new `SheetCorrect.tsx`, `sheet-correct.css`, `BeatGrid.tsx` in `apps/studio-web/src/songs`, `SheetStage.tsx`, `YoutubePlayerScreen.tsx`, specs.

- As in the design and pictures 5. While it is open, the timeline, the dock, the app's top bar and the status line make room. `Done` or Escape leads back, with the focus on `Correct`.
- A tap sends `is` or `not` with the time of the place. A drum's row stands for its family; removing a note with a detail sends `not` for the family.
- `Notes` only changes which places the grid offers. It is not stored; the sheet finds the division from the notes.
- `Hear bar` uses the page's loop without storing it in `Song.loop`, and puts back the old loop and whether it was on. The drums are audible meanwhile, also if they were off; afterwards as before.
- `Bar is right` sends `right` with the notes as shown, then opens the next bar with grey notes. If there is none: "No grey notes left."
- `Back to STEM's draft` in Song options, only if there are marks. It asks first.
- Fields are toggle buttons with names such as `Snare, 2 and, unsure`. Arrow keys move, Space presses.

Tests: every row of the design's table, undo of each, 3, 6 and 8 places, a bar without notes, the first and last bar, leaving during `Hear bar`, 48 px at the three sizes.

**Done when:** the new tests and `studio-web` pass, with pictures at the three sizes.

## 13. Old tests, whole check

Changes the reported old tests: changed on purpose → new expectation; app wrong → report. Then, one after the other: `npx nx run-many -t lint typecheck`, all tests, `npx nx build studio-web`, STEM's server, web and browser tests, and the image tests in `deploy/tests`.

- In the browser with the stand-in STEM (`docs/deploy.md`): each picture at each size, a loop of one bar, 50 % speed, switching ten times while playing, a song of 8 minutes.
- Old app with new STEM, new app with STEM's last image, offline in the middle of correcting.
- With a trial NAS and the real worker image: an old song gets its draft, a new song added meanwhile starts within 10 s. Then a stand-in model `hits.other` with finer kinds: the draft changes, the corrections stay.
- `git grep -i adtof` finds only the places allowed above. The image has no `.onnx` of ours.

## 14. Licences and documents

Files: `stem/LICENCES.md`, `stem/README.md`, `docs/deploy.md`.

ADTOF with its makers, address and `CC BY-NC-SA 4.0`. A list `Before a sale`: replace the model, put its entry out of `FINDERS`, delete `section_runs` whose model is `hits.adtof`, and have looked into what corrections based on them may be used for. How to add another model: program, entry, new table of sureness, step 1's check again.

**Done when:** every file in `FINDERS` is covered.

## 15. Release

Each part after the owner's yes:

1. **Step 2 alone**, and check that the NAS really runs it (Watchtower didn't fetch a version by itself before).
2. Everything else on the NAS, then the gateway by hand, then the PC. The app is published with the pull request; until the rest is new it shows no button.
3. The PC works through the old songs, newest first, about half a minute each.
4. The owner opens a song at the drum kit: switch, play from the sheet, loop four bars, correct one bar, switch back.

Going back: the older version on both machines. Drafts and corrections stay.
