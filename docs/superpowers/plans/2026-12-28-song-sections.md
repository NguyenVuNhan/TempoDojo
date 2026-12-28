# STEM finds the sections of a song

**Step 1 passed on 28 December and step 2 is released.** The trial (`stem/docs/experiments/2026-12-28-sections/trial.md`): C fits the card, but not the processor, where it ran out of memory. So there is no processor way: every model runs on the card, and a song that fails three times gets no sections from that version. All choices are made. Design: `../specs/2026-12-28-song-sections-design.md`. Picture: `../specs/assets/2026-12-28-song-sections.png`.

| The owner asked | What we build | Step |
|---|---|---|
| C finds the sections, without disturbing splitting | A trial first, then a task for when no song waits | 1, 3–5 |
| A runs too, only to compare | Second task, after C has done every song | 3–5, 14 |
| Drum changes, and fills before a new part | Drum marks | 6, 9, 12 |
| Everything behind the existing `Sections` button | The button says what is behind it, in Song options and All settings | 12 |
| Correcting while listening | The Sections sheet, docked under or beside the video | 10–12 |
| Corrections kept as data | Tables in STEM, sent by the app | 2, 4, 7, 8, 10 |
| Songs already in STEM | Same task list, one by one | 4, 5 |

## Decided

- C is shown, A is only compared. LinkSeg, SCALE, comparison B and A+C are not built, nor is fine-tuning.
- **`Song.sections` belongs to the person.** Nothing in this plan writes to it except the sheet's own buttons of today.
- **Sections never touch splitting.** No sections code sets a song's `status`, `progress` or `error`, or runs while a song waits.
- **Untouched doesn't mean correct.** Only `checked` songs are compared.
- **One way in:** the `Sections` button of today, in Song options and in All settings. No new button on the page, in the bar or in the fullscreen strips.
- **Nothing lies on YouTube's player.** The Sections sheet is docked on video pages.
- A corrected song is seen only by the person who corrected it.
- Everybody's checked songs are compared, and each song weighs the same. The owner sees numbers only, never who corrected what.
- Deleting a song keeps its lists and corrections, without the sound.
- `PROTOCOL` stays 4. Sections have `SECTIONS_PROTOCOL = 1`.
- All times in STEM and in stored data are times in the split. Only what draws or seeks on the page adds `shift`.
- Model files are never put into the image or the repository: MuQ's weights are CC BY-NC 4.0.

## For every builder

- Do only your step and write only the files it lists. No design choices: if something is missing or contradicts the code, stop and report it.
- Write the tests first, in the new files named. Never change an existing test. If one fails because of this plan, report its name.
- TypeScript is strict: no `any`, no unused names. Python as in the files around, with types. A comment only says what the code can't.
- English only. Use the texts exactly as given, with `'` and `…`.
- Every control is at least 48 px in both directions. State never rests on colour alone. No animation unless a step says so.
- Tests never load a model, use the graphics card or reach the internet, except step 1 and 3's own check.
- Never log or store a code or key. Never deploy, push, or use real STEM keys. `E:/practice-player-preview`, `E:/stem-ai-library` and `E:/section-test` are read only.
- App tests, one run at a time: `npx vitest run --config apps/studio-web/vite.config.mts <name>`, for libraries `--config libs/<path>/vitest.config.mts`. Types: `npx nx typecheck <project>`.
  STEM, in `stem/`: `uv run pytest <file>`. Its web app: `npm --prefix web test -- <name>`.
- The test's code is on branch `test/section-finding`: `git show test/section-finding:stem/docs/experiments/2026-12-28-sections/<file>`.

## Order

| Step | Branch | Who | Waits for |
|---|---|---|---|
| 1 Trial of C and A on the PC | `test/section-trial` | Codex Astra, medium | the owner's yes |
| 2 Room for new tables, **released first** | `chore/schema-3-room` | Codex Astra, medium | – |
| 3 Environments and model files | `feat/section-environments` | Codex Astra, medium | 1 passed |
| 4 NAS: tables and task list | `feat/section-tasks` | Gemini Neon, high | 2 |
| 5 Worker: tasks when idle | `feat/section-worker` | Gemini Neon, high | 3, 4 |
| 6 Drum marks | `feat/drum-marks` | Gemini Helium, high | – |
| 7 NAS: shown sections, answer, corrections | `feat/section-answer` | Gemini Neon, high | 4 |
| 8 Gateway's new line | `feat/section-gateway` | Gemini Helium, high | – |
| 9 Types, rules and call in the app | `feat/section-core` | Gemini Neon, high | – |
| 10 Storing and sending corrections | `feat/section-storage` | Gemini Neon, high | 9 |
| 11 Docked sheet and correcting | `feat/section-editing` | Gemini Neon, high | 9 |
| 12 Sections button and video page | `feat/section-page` | Gemini Neon, high | 10, 11 |
| 13 Fullscreen words | `feat/section-fullscreen` | Gemini Helium, high | 12 |
| 14 Comparison for the owner | `feat/section-scores` | Gemini Neon, high | 7 |
| 15 Licences | `docs/section-licences` | Codex Luna, low | 3 |
| 16 Old tests, whole check, pictures | `test/section-old-tests` | Codex Astra, medium | 5–15 |
| Final review of everything | – | Claude Opus, medium | 16 |
| 17 Release | – | coordinator, owner | review |

These are the first choices in `~/.agents/DELEGATION.md` of 28 December. If one is out of quota or failed twice, take the next column there. The coordinator reads every diff and runs the
tests named under "Done when" for Gemini's steps: Gemini writes new tests but doesn't run whole suites. At most two Codex workers at once.

Steps 6, 8 and 9 don't depend on the trial. Still, start them only after it has passed: without C there is nothing to show.

## Shared interfaces

### Worker and NAS

Under `/worker/sections`, with the worker's key. Step 4 makes the NAS side, step 5 the worker's.

| Call | Body | Answer |
|---|---|---|
| `POST /claim` | `{protocol: 1, models: {"drums": "1", "songformer": "…"}}` | 204, or `{task, song, model, version, pieces, frames, beats: [{t, down}]}` |
| `GET /{task}/parts/{part}/{index}` | | one FLAC piece |
| `POST /{task}/alive` | | `{stop: boolean}` |
| `POST /{task}/done` | `{raw, seconds, device: "cuda" or "cpu", peakMiB}` | 204 |
| `POST /{task}/stopped` | | 204, not counted as a try |
| `POST /{task}/failed` | `{reason: "memory" or "slow" or "broken"}` | 204 |

An unknown or ended task gets 410, like jobs. `raw` for the two models: `{"segments": [{"start", "end", "label"}]}`, unchanged. For drums: `{"changes": [t], "fills": [[from, to]]}` in
seconds, with every possible fill.

### Programs the worker starts

`python <program> <parts folder> <out.json> <models folder> <cuda|cpu> <limit in MiB>`. The folder holds `vocals/0000.flac` and so on. Exit code 0 is done, 3 is out of memory, anything
else is broken. `out.json` is `{"raw", "seconds", "peakMiB"}`. `find_songformer.py` and `find_allinone.py` run in their own environments and import nothing from `stemapp`.

### NAS and app

```ts
// libs/core/songlab/src/found.ts (step 9). STEM uses the same names.
export type SectionKind =
  | 'intro' | 'verse' | 'prechorus' | 'chorus' | 'bridge' | 'solo' | 'inst' | 'break' | 'outro' | 'other';
/** Ends where the next one starts, the last one with the song. The first starts at 0. */
export interface FoundSection { id: string; start: number; kind: SectionKind; name?: string }
export interface DrumMarks { changes: number[]; fills: [from: number, to: number][] }
export type ChangeKind = 'move' | 'rename' | 'split' | 'merge' | 'delete' | 'undo' | 'right';
/** Applied, it takes `before` out of the list and puts `after` in. */
export interface SectionChange {
  id: string; at: number; base: string; op: ChangeKind; before: FoundSection[]; after: FoundSection[];
}
export interface MySections { base: string; list: FoundSection[]; checked: boolean; changedAt: number }

/** `sections` in the answer about a song. */
export interface SectionsAnswer {
  state: 'waiting' | 'ready' | 'none';
  /** The run the list came from. Null until ready. */
  run: string | null;
  list: FoundSection[];
  drums: DrumMarks;
  mine: MySections | null;
}
/** What the phone keeps, as `found` in Song. Times in the split. */
export interface FoundSections extends SectionsAnswer {
  shift: number; duration: number; beats: [t: number, down: 0 | 1][];
  /** Not in STEM yet, oldest first. */
  unsent: SectionChange[];
  /** What Undo takes back, newest last, at most 20. */
  undo: SectionChange[];
}

// libs/adapters/stem-player/src/contract.ts (step 9)
export interface StemSong { /* …as today, plus: */ sections?: SectionsAnswer }
export interface StemApi {
  // …as today, plus:
  saveSections(id: string, body: MySections & { changes: SectionChange[] }): Promise<{ mine: MySections; kept: string[] }>;
}
```

`PUT /app/v1/songs/{id}/sections` takes `MySections` plus at most 10 `changes`, under 15,000 bytes in all, and answers `{mine, kept}`. `kept` holds the ids STEM now has. `at` and `changedAt` are
milliseconds. Limits: 60 parts, a name of 40 characters and 80 bytes, starts rising by at least 0.25 s.

## 1. Trial of C and A on the PC

**Needs the owner's word first:** it downloads about 10 GB and uses the graphics card for one to two hours.

Files: new `stem/sections/songformer/pyproject.toml` and `uv.lock`, the same in `stem/sections/allinone/`, new `stem/server/stemapp/worker/find_songformer.py` and `find_allinone.py`, new
`stem/docs/experiments/2026-12-28-sections/trial.md`.

- Write both programs for real use, from `round2/run.py` and `model.py`. C: MuQ, then MusicFM, each half precision, 10 layers, attention blocks of 128, then taken off the card. SongFormer's own part in full
  precision. Windows of 420 s as in `app.py`. **Don't copy its endless loop** when at most 1024 samples remain: end there. Set the limit with `set_per_process_memory_fraction`, also for A.
- Package versions as in `setup.ps1` and the test's `.venv`, for Linux. `torch==2.7.1` from cu126 in both. A without its own separator if it runs without.
- Run in containers from the worker's image, `--gpus all`, with a volume of their own, the four songs from `E:/practice-player-preview` read only, and one song of over 8 minutes joined from two. The real worker stays as it is;
  begin only when it has nothing to do, and stop if a song comes in.
- Write down for each song: peak memory reserved and on the card as a whole, normal memory, seconds, starts beside those in `E:/section-test/*C.json` and `*-ai.json`. Then the same on the processor for the shortest and the
  longest song.
- Split one song alone, and again straight after stopping C halfway. Compare the time, and how fast the memory came back.
- Check that `nvidia-smi` and `/proc/meminfo` in the container give the free memory and the load.

**Done when:** `trial.md` has the table and names one of the three outcomes in the design. If C needs the processor or fails, **stop here** and report; steps 3 and 5 then change or fall away.

## 2. Room for new tables

Files: `stem/server/stemapp/nas/db.py`, `stem/deploy/tests/test_overlap.py`.

- `NEWEST_SCHEMA = 3`, nothing else. The test's `assert NEWEST_SCHEMA == 2` changes with it, on purpose.
- This must run on the NAS **before** step 4 is released (`stem/docs/deployment.md`, "For whoever changes the app"). It can travel with the video-practice release.

**Done when:** `uv run pytest deploy/tests/test_overlap.py server/tests/nas` passes.

## 3. Environments and model files

Files: new `stem/server/stemapp/worker/section_envs.py`, `stem/deploy/Dockerfile`, `stem/.dockerignore` (it lets nothing in that isn't listed), new `stem/server/tests/worker/test_section_envs.py`.

```python
@dataclass(frozen=True)
class ModelFile: url: str; path: str; size: int; sha256: str; licence: str
@dataclass(frozen=True)
class Finder: model: str; version: str; program: str; project: str; files: tuple[ModelFile, ...]
FINDERS: tuple[Finder, ...]          # songformer, allinone
def ready(home: Path) -> dict[str, str]                       # model: version, only what can run now
def install(home: Path, stop: threading.Event) -> None        # one missing thing after the other
def command(home: Path, model: str) -> list[str]              # interpreter and program
```

- `home` is `<work>/sections`. Environments go to `envs/<model>-<first 12 of the lock's SHA-256>`, files to `models/<model>-<version>/`. SongFormer's and MusicFM's source files are model files too, at a fixed commit. No address with
  `main` in it.
- Installing: `uv sync --frozen --no-dev` with `UV_PROJECT_ENVIRONMENT`, `UV_CACHE_DIR=<home>/cache`, `UV_LINK_MODE=hardlink`, `UV_NO_CACHE=0`. The image sets the last two otherwise. Then import the packages once as a check, and only then write
  `ready.json`. Afterwards delete older environments and versions.
- Files are downloaded beside their place, checked for size and SHA-256, then moved. `stop` ends everything within 5 seconds. It needs 20 GB of free space, otherwise it logs one line and tries again the next day. After an error: again after an hour.
- `Dockerfile`: the worker's stage gets `COPY sections /app/sections`. Without that folder (the Windows bundle), `ready` returns `{}` and `install` does nothing.
- Look up and note the licence of every file, above all of A's weights.

Tests, with a stand-in for `uv` and the downloads: fresh, half finished, wrong SHA-256, new lock file while the old one goes on, full disk, stopping, no folder.

**Done when:** the tests and `server/tests/worker` pass, and in a container built on this PC a real install into an empty volume lets both programs answer for one song.

## 4. NAS: tables and task list

Files: `stem/server/stemapp/nas/db.py`, new `stem/server/stemapp/nas/sections.py`, new `stem/server/stemapp/nas/routes_sections.py`, `app.py`, `queue.py` (two small methods), `routes_songs.py` (deleting), `stem/server/stemapp/shared.py`, new
`stem/deploy/tests/fixtures/schema-3.sql`, new `stem/server/tests/nas/test_section_tasks.py`.

- `SCHEMA = 3` with the tables of the design:

  ```sql
  CREATE TABLE section_songs (song_id TEXT PRIMARY KEY, video TEXT, title TEXT NOT NULL, artist TEXT NOT NULL, duration REAL NOT NULL, beats TEXT NOT NULL);
  CREATE TABLE section_runs (id TEXT PRIMARY KEY, song_id TEXT NOT NULL, model TEXT NOT NULL, version TEXT NOT NULL, raw TEXT NOT NULL, shown TEXT,
      rules INTEGER, made REAL NOT NULL, seconds REAL NOT NULL, device TEXT NOT NULL, peak_mib INTEGER NOT NULL, UNIQUE (song_id, model, version));
  CREATE TABLE section_tries (song_id TEXT NOT NULL, model TEXT NOT NULL, version TEXT NOT NULL, task TEXT UNIQUE, last_seen REAL NOT NULL,
      tries INTEGER NOT NULL DEFAULT 0, not_before REAL NOT NULL DEFAULT 0, reason TEXT, PRIMARY KEY (song_id, model, version));
  CREATE TABLE section_lists (person_id INTEGER REFERENCES people(id) ON DELETE SET NULL, song_id TEXT NOT NULL, base TEXT NOT NULL, list TEXT NOT NULL,
      checked REAL, changed_at REAL NOT NULL, saved REAL NOT NULL, UNIQUE (person_id, song_id));
  CREATE TABLE section_changes (id TEXT PRIMARY KEY, person_id INTEGER REFERENCES people(id) ON DELETE SET NULL, song_id TEXT NOT NULL, base TEXT NOT NULL,
      op TEXT NOT NULL, before TEXT NOT NULL, after TEXT NOT NULL, at REAL NOT NULL, saved REAL NOT NULL);
  ```

- `Sections.claim`: 204 while a song is `waiting`, `downloading` or `splitting`. Otherwise the first ready song, newest first, without a run of `drums` or `songformer` in the version offered; when none is left, `allinone`. Skip what isn't due, and what has
  failed three times. A claim ends the task before it: there is one worker. A task not heard of for 300 s has ended and counts as a try.
- A third failure of any kind is final for that version. `memory` and `slow` wait an hour, `broken` 10 minutes. There is no processor way.
- `alive` answers `stop: true` when a song waits. It and `claim` tell the queue that the worker was heard (`Queue.heard()`), or STEM shows "away" after a minute.
- `done` writes the run and, once per song, `section_songs`, in one step. `shown` stays empty until step 7. `raw` may be at most 1 MB and is checked: finite rising times within the song, labels under 40 characters.
- Deleting a song ends its task and removes its rows in `section_tries`. All other rows stay: `section_songs`, runs, lists and corrections.

Tests: order, newest first, a song arriving meanwhile, versions, every kind of failure, a lost task, a deleted song, an old worker that never asks, no change to `song.json` by any of it, `worker_state` during a long task.

**Done when:** the new tests, `server/tests/nas` and `deploy/tests/test_overlap.py` pass, apart from tests to report.

## 5. Worker: tasks when idle

Files: new `stem/server/stemapp/worker/sections.py`, `loop.py`, `client.py`, `process.py` (a time limit and the exit code for `_run_subprocess`), `__main__.py`, `stem/server/tests/run_worker.py` (a stand-in), new
`stem/server/tests/worker/test_sections.py`.

- `Worker` gets `sections: SectionWork | None = None`. When `run_once` finds no song and nothing is being drained, it calls `sections.run_once(stop)`, which claims and finishes **one** task.
- Before a claim for a model it checks room as in the design (5.75 GB on the card, 4.5 GB of memory, under 30 % in two looks 10 s apart). If there isn't any, it offers only `drums`, and looks again after 10 minutes.
- The pieces go to `<work>/sections/audio/<song>`; only the last song's are kept. The program runs with `OMP_NUM_THREADS=2`, priority 19, the limit of 5120 MiB, and 30 minutes. The models always get `cuda`, the drum marks `cpu`; `done` says which.
- `alive` is asked every 5 s from a second thread, from the claim until the end, so also while the pieces are fetched. On `stop`, a drain or closing: kill the program, wait until it's gone, say `stopped`. If the NAS can't be reached, the program goes on, and the
  result is delivered later as long as the task counts.
- Exit code 3 is `memory`, too long is `slow`, everything else is `broken`. The end of the program's messages goes to the log.
- 404 from the NAS on `claim` means an older STEM: ask again after an hour. No error from here may end or slow down the loop for songs.
- `install` runs in a background thread of its own from the start of the worker, at priority 19 and without the graphics card. Songs are split beside it. Closing or draining stops it.

Tests with stand-in programs: all exit codes, stopping within 6 s for a song, order against songs, no room, an older NAS, a lost connection, a restart halfway, a song while installing, and the existing worker tests unchanged.

**Done when:** the new tests and all of `server/tests/worker` pass.

## 6. Drum marks

Files: new `stem/server/stemapp/worker/find_drums.py`, new `stem/server/tests/worker/test_find_drums.py`.

- `drums()` and its helpers from `compare.py`, with `numpy` and `scipy` from the worker's own environment. Beats are read from `<parts folder>/beats.json` and repaired with `stemapp.beat_repair`. Same call and exit codes as the other programs; `cuda` or `cpu` makes no
  difference.
- Answer in seconds: `changes` are bar beginnings, `fills` the beginning and end of each possible fill, **without** the test's later filter.
- Under 8 beats or 9 whole bars: both lists are empty.

Tests with made-up drums: one change after 8 bars, one fill, neither, silence, 3/4, no beats.

**Done when:** the new tests pass.

## 7. NAS: shown sections, answer, corrections

Files: new `stem/server/stemapp/nas/section_rules.py`, `sections.py`, `routes_app.py`, new `stem/server/tests/nas/test_section_rules.py`, new `test_app_sections.py`, new `fixtures/sections.json`.

- `section_rules.py`, without numpy, `RULES = 1`: `shown(raw, beats, duration) -> list[FoundSection]` as in the design, from `snap` in `compare.py`. Kinds: `pre-chorus` is `prechorus`, `silence`, `start` and `end` join their neighbour, unknown
  names are `other` with the name. Ids are `s1`, `s2`…
- `done` now fills `shown` and `rules` for both models. Runs from step 4 without them are filled when first needed.
- The answer about a song gets `sections`, from the newest `songformer` run and the newest `drums` run. `state` is `waiting` while a try is still to come, `none` after the last one. Songs that aren't ready: `waiting`, empty.
- `PUT` checks everything in the interface (422 with a plain sentence), stores new changes, and stores the list if `changedAt` is later than the stored one. A time more than a day ahead becomes now. `checked` becomes the time it was
  saved. It answers with the list that counts.
- `mine` is only ever the list of the person asking. `list` and `run` always come from the model, never from somebody's corrections. Nothing in the answer says that others have the song.

The fixture: raw segments of C and A, bar starts, length and `shown` for the four songs, taken from `E:/section-test/result2/sections.json`. Starts must be equal except for the first part and silence.

Tests: rules, without beats, all states, sending twice, two phones in both orders, a wrong list, two people, a person removed, a new version with and without `mine`, a request of 15,000 bytes.

**Done when:** new tests, `test_app_api.py` and `test_app_beats.py` pass.

## 8. Gateway's new line

Files: `apps/stem-gateway/src/gateway.ts`, new `apps/stem-gateway/src/gateway.sections.spec.ts`.

`['PUT', /^songs\/[0-9a-f]{16}\/sections$/]`. Tests: it passes with body and pass, not from another site, not over 16,000 bytes, other methods and addresses get 404.

**Done when:** all tests of `stem-gateway` pass.

## 9. Types, rules and call in the app

Files: new `libs/core/songlab/src/found.ts`, `types.ts` (`found?: FoundSections | null` in `Song`), `index.ts`, new `found.spec.ts`; `libs/adapters/stem-player/src/contract.ts`, `api.ts`, `test-fakes.ts`, new `api.sections.spec.ts`; fakes of `StemApi` in `apps/studio-web` that
no longer fit (add the method only).

```ts
export function shownList(found: FoundSections): FoundSection[];                    // mine, or the model's
export function sectionTitles(list: FoundSection[]): string[];                      // 'Verse 1', 'Bridge', own names
export function sectionEnd(list: FoundSection[], index: number, duration: number): number;
export function applyChange(list: FoundSection[], change: SectionChange): FoundSection[];
export function invert(change: SectionChange, made: Pick<SectionChange, 'id' | 'at'>): SectionChange; // op 'undo'
type Step = Pick<SectionChange, 'op' | 'before' | 'after'>;
export function moveStart(list: FoundSection[], id: string, to: number, duration: number): Step | null;
export function rename(list: FoundSection[], id: string, kind: SectionKind, name?: string): Step | null;
export function splitAt(list: FoundSection[], at: number, duration: number, newId: string): Step | null;
export function mergeNext(list: FoundSection[], id: string): Step | null;
export function remove(list: FoundSection[], id: string): Step | null;
/** The start one beat or bar earlier or later; 0.1 or 1 s without beats. */
export function stepStart(start: number, beats: FoundSections['beats'], by: 'beat' | 'bar', direction: -1 | 1): number;
export function nearestBar(t: number, beats: FoundSections['beats']): number;
/** Fills that begin one or two bars before a part, with that part's id. */
export function fillsBefore(found: FoundSections): { from: number; to: number; section: string }[];
```

- Null means that nothing would change or that it isn't possible: the first start doesn't move, parts stay at least 1 s long, at most 60 parts, a name within the limits, and `remove` and `mergeNext` need a neighbour.
- Numbers only when a kind occurs more than once. Names: Intro, Verse, Pre-chorus, Chorus, Bridge, Solo, Instrumental, Break, Outro.
- `saveSections` sends `PUT`. An answer without `sections`, or one that doesn't fit the type, is as if it were missing; the song still plays.

**Done when:** new tests and all tests of both libraries pass, and `studio-web` typechecks.

## 10. Storing and sending corrections

Files: `apps/studio-web/src/songs/types.ts`, `useSongs.ts`, `apps/studio-web/src/stem/StemSongScreen.tsx`, `useSplits.ts`, new `apps/studio-web/src/stem/useFoundSections.ts`, new `useFoundSections.spec.tsx`, new `apps/studio-web/src/songs/useSongs.found.spec.tsx`.

```ts
// StemLibrary
/** The only way to change `found`. `make` gets what is stored now. */
setFound(songId: string, make: (now: FoundSections | null) => FoundSections | null): Promise<void>;

export interface FoundTools {
  found: FoundSections | null;
  change(step: Pick<SectionChange, 'op' | 'before' | 'after'>): void;
  undo(): void;
  right(): void;
  /** Asks STEM again if it was still waiting, at most every 30 s. */
  look(): void;
}
export function useFoundSections(song: Song, library: StemLibrary, stem: Stem): FoundTools;
```

- `update` never overwrites `found`, as with `stem`.
- An answer with `sections` is stored with its shift, length and beats. STEM's `mine` replaces the phone's if it is later and nothing is unsent. Without `sections`, what is stored stays.
- A change is stored first and shown at once. It clears `checked`; `right` sets it. Undo is a change with `op: 'undo'`.
- Sending: 2 s after the last change, when a song opens, when the network comes back and when the page is hidden. Ten changes at a time, fewer if needed to stay under 15,000 bytes, oldest first. Only what is in `kept` leaves `unsent`.
- `away`, `gone` and 404: keep it, and try again next time. `signed-out`: as everywhere. `refused`: keep it, and don't send again until something changes. None of them shows an error or stops the music.
- Found sections are also there in the normal video, if they were stored.

Tests: offline and back, closing halfway, sent twice, an older STEM, an older gateway, two phones, an open page with an old copy of the song, `song.sections` unchanged in all of them.

**Done when:** new tests and all of `src/stem` and `useSongs*.spec.tsx` pass.

## 11. Docked sheet and correcting

Files: `libs/ui/kit/src/Sheet.tsx`, `sheet.css`, new `Sheet.docked.spec.tsx`; `apps/studio-web/src/songs/SectionsSheet.tsx`, `sections.css`, new `FoundSections.tsx`, new `FoundSections.spec.tsx`.

- `Sheet` gets `docked?: boolean`: no dark layer, not `aria-modal`, no focus trap, the page beside it stays usable. Title, `Done`, Escape and focus as today. It fills the place it is given.
- `SectionsSheet` gets `docked?: boolean` and `finding?: { tools: FoundTools; time(): number; onHear(at: number): void; onLoop(start: number, end: number): void }`. Times go in and out as times in the split. Without `finding`, nothing changes, so Guitar Pro songs stay as they are.
- Order: `Undo` and `Done`, found parts, `This song is right`, then `Your sections` with everything of today.
- A found row is like today's rows: loop button and `Edit`. Below the name: the times, `Found by STEM` or `Changed by you`, `Drums change at 1:03`, `Fill at the end`, `Looping`.
- `Edit` as in the design. Presses on the four steps within 1.5 s are one change. After a step, `onHear` gets the start minus 2 s. `Start it here` and `Split here` show the time they would use, and are off when that isn't possible. Names are radio
  buttons, with a text field `Own name`.
- Right: `Heard the whole song, and every start and name is right?` and the button. After pressing: `Checked. Thank you.` After a later change: `You changed something since. Press again when it's right.`
- One line at the end: `STEM keeps your corrections to find out which of its models works best.`
- In the docked sheet, tapping a part, found or own, loops it and leaves the sheet open. Undocked, it closes as today.
- States: `STEM hasn't looked for the sections yet. It does that when the PC is free.` and `STEM couldn't find sections in this song.`
- When a found part is looping, `Save loop` suggests its name.

Tests: every button, undo, keyboard, the first and the last part, one part only, 60 parts, no beats, all states, own sections unchanged.

**Done when:** new tests, all of `ui-kit` and `LoopTools.spec.tsx` pass.

## 12. Sections button and video page

Files: new `apps/studio-web/src/songs/SectionsButton.tsx`, new `SectionsButton.spec.tsx`, new `SectionStrip.tsx`, new `section-strip.css`, `YoutubePlayerScreen.tsx`, `StemSongScreen.tsx`, `song-player.css`, `fill-screen.css`, new `SectionStrip.spec.tsx`, new `YoutubePlayerScreen.sections.spec.tsx`.

- `YoutubePlayerScreen` gets `finding?: FoundTools`. `SectionStrip` stands above `LoopTrack` with the same 38 px on both sides, so that it lines up. It shows letters, changes, fills and, below, own sections, as in the picture. It is `aria-hidden` and takes no touch.
  Parts under 12 px have no letter.
- `SectionsButton` takes `{ found: FoundSections | null; own: number; onOpen(): void }` and replaces the `Sections` button in Song options and in All settings of `YoutubePlayerScreen`. At least 64 px high, full
  width, `Sections` with the words from the design's table below it, an arrow on the right. Its name stays exactly `Sections` (`aria-label`), the words are its `aria-describedby`, and it has `aria-haspopup="dialog"`.
  The count is that of `shownList`; `corrected` means that `mine` is there and not `checked`. Long words wrap, never cut.
- In Song options it stands where `Sections` stands today, in a row of its own, with `Clear loop` below it. Guitar Pro songs keep their button.
- Pressing it closes Song options or All settings and opens the sheet. Closing the sheet leads to the page or to fullscreen, with the focus on `Song options` (More) or `All settings`. Opening another sheet closes
  Sections first. Nothing else on the page opens it.
- Looping a found part does what `handleLoopSection` does, but the docked sheet stays open. `shift` is added here, and a start before 0:00 in the video becomes 0:00.
- With Sections open, the page gets `data-docked`. Upright: the app's top bar and the row below Play are hidden; head, video at the top, timeline, sheet, a 56 px Play. Under 640 px high the timeline goes, the letters stay. Sideways and in fullscreen: a column of 300 px on the right of the video, in fullscreen
  outside the right strip. The video is never under 200 × 200 px, never covered and never reloaded.
- The sheet is docked for every video, with or without STEM. In fullscreen the icons don't dim while it is open.

Tests: every line of the button's table in both places, one part, opening and closing from both with the focus, no other button that opens Sections, looping two parts one after the other, with and without `finding`, shift, letters while playing, docked in each layout, nothing but the player inside `.yt-video-box`, the player element the same before and after.

**Done when:** new tests and all of `src/songs` and `src/stem` pass, except ones to report.

## 13. Fullscreen words

Files: `FillBar.tsx`, `fill-screen.css`, `YoutubePlayerScreen.tsx`, new `FillBar.sections.spec.tsx`.

- `FillBar` gets `now?: string; next?: string; fill?: boolean`. In the middle of the left strip: the name in bold 13 px, `then` and the next name in 12 px, and `fill` when one comes before it. `#8d939b`, dimmed `#767c84` with the icons. Long names wrap within the strip.
- Not read out by itself while playing (`aria-live` off). A notice takes its place.

**Done when:** new tests and `FillBar.spec.tsx` pass.

## 14. Comparison for the owner

Files: new `stem/server/stemapp/nas/section_scores.py`, `routes_sections.py`, new `stem/server/tests/nas/test_section_scores.py`; `stem/web/src/accounts.ts`, `App.tsx`, `screens/People.tsx`, new `screens/Sections.tsx`, new `screens/Sections.test.tsx`.

- `GET /api/sections`, owner only: `{songs: {checked, started, untouched, waiting}, models: [{model, version, songs, starts, found, missed, extra, named, fixes}], verdict}`. Measured as in the design, over everybody's checked lists, also of people
  since removed.
- One song is one YouTube video (`section_songs.video`), or one `song_id` without a video. Of one person's checked lists for it only the latest counts. Each list is measured against the runs of its own `song_id`. The
  song's `starts`, `found`, `missed`, `extra`, `named` and `fixes` are the averages over its lists. A model's counts are the sums over songs, rounded only for showing; `named` and `fixes` are averages over songs.
- `songs` counts songs, not lists: `checked` if anybody checked it, otherwise `started` if anybody corrected it. `untouched` and `waiting` count only songs that are still in STEM.
- The answer holds these numbers and nothing else: no person, no title, no song id, no correction, and not how many people checked a song.
- Verdict from the newest version of each model, only over songs that both have done. The limits (20 different songs, one fix, two thirds) are constants at the top.
- The page `Sections`, opened from People beside `Split songs`: the four numbers; a card per model and version (`SongFormer`, `All-in-one`): `Starts found 52 of 57 · 3 too many · right name 88 % of the time · 2.1 fixes per song`; the verdict; then
  `People correct what SongFormer shows them, so it has a small advantage.` and `SongFormer uses MuQ, whose weights may not be used commercially. See LICENCES.md.`
- A checked song without a run of a model counts for the other model only.

Tests: a list by hand with known numbers, one song checked by three people weighs as much as one checked by one, two people who disagree, a song deleted and fetched again, 20 lists of 5 songs are 5 songs, no name or title in the answer, each start used once, no beats, deleted songs, no checked song, each verdict, not for other people.

**Done when:** new tests, `server/tests/nas` and `npm --prefix web test` pass.

## 15. Licences

Files: new `stem/LICENCES.md`, `stem/README.md` (a box at the top, and the credits), `docs/deploy.md`.

The table from the design, with what step 3 found, the authors and links, and in all three: `Before TempoDojo is sold, shows adverts or charges for codes, SongFormer must go or MuQ needs a licence. This also goes for anything trained from it.`

**Done when:** every file in `FINDERS` is covered.

## 16. Old tests, whole check

Codex Astra updates the reported tests: changed on purpose → new expectation; app wrong → report. Then, one after the other, `npx nx run-many -t lint typecheck`, all tests, `npx nx build studio-web`, STEM's server, web and browser tests, and the image tests in
`deploy/tests` that need Docker.

Also Codex Astra; the coordinator looks at the pictures:

- Pictures at 320, 390, and 844 × 390: normal, Song options, docked, correcting, fullscreen and All settings, with the stand-in STEM (`docs/deploy.md`). No overlap with the player.
- Try offline, an older STEM (its last image) with the new app, and the old app with the new STEM.
- On the PC, with a trial NAS and the real worker image: two songs that were in STEM before the update get their sections without being imported again, a third is added meanwhile and starts splitting within 10 s.

## 17. Release

Each part after the owner's yes, in this order:

1. **Step 2 alone, or with the video-practice release.** Check that the NAS really runs it: it didn't fetch a new version by itself on 26 December.
2. The pull request with everything else into `master`. Get the new version onto the NAS and check it, before the PC: `docker compose pull; docker compose up -d` in `stem-worker`.
3. The gateway by hand, as in `stem/docs/cloudflare.md`. The app is published with the pull request, and until the gateway is new, corrections wait on the phone.
4. Before updating the PC, look whether the Windows drive with Docker's data has 25 GB free: inside the container that can't be seen. The worker installs about 10 GB in the background, then works through the old songs, newest first. In the test, C took 1 to 4 minutes per song, plus 2 for starting.
5. The owner opens a song, corrects it, presses **This song is right**, and finds it under People > Sections. Any person's code will do, but only that person sees the corrected list.

Going back: put the older version on both machines. The older NAS version must be the one from point 1 or later. Lists and corrections stay.
