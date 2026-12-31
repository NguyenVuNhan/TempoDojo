# Drums and strokes: building plan

Design: `../specs/2026-12-31-drums-and-strokes-design.md`, called "the design". Page to tap and picture: `../specs/assets/2026-12-31-drums-and-strokes.html` and `.png`. **The owner said yes to the design on 31 December 2026.**

**Goal:** while correcting on the phone, one says which tom, cymbal and stroke it is, and where it gets louder or softer.
**How:** one statement for each field, one new statement for wedges, rules in `core-drumsheet`, drawing in alphaTab, two new parts of the correcting screen.

## Rules for every step

- One worker session, own worktree, own branch from `feat/drums-and-strokes`. If something is missing or contradicts the code, stop and report. No design choices.
- New tests first, seen failing, then the code. Gemini changes no old tests; it lists those that fail on purpose, and step 6 changes them.
- Libraries import nothing from `apps/` or `stem/`. `core-drumsheet` knows no alphaTab and no React.
- Words on the screen are those of the design, letter for letter.
- App: `npx nx test <project>`, `npx nx run-many -t lint typecheck`. STEM, in `stem/`: `uv run pytest <file>`.

## Order

| Step | Branch | Who | Waits for |
|---|---|---|---|
| **1 STEM takes and gives it. Published first** | `feat/strokes-stem` | Gemini Helium, high | – |
| 2 Rules: statements, sheet, similar bars | `feat/strokes-core` | Gemini Neon, high | – |
| 3 Signs on the sheet | `feat/strokes-score` | Gemini Neon, high | 2 |
| 4 Fetching, storing, choices on the fields | `feat/strokes-choose` | Gemini Neon, high | 2 |
| 5 Louder, softer | `feat/louder-softer` | Gemini Neon, high | 3, 4 |
| 6 Old tests, whole check in a browser, pictures | `test/drums-and-strokes` | Codex Astra, medium | 1–5 |
| Final review | – | Claude Opus, medium | 6 |
| 7 Release of the app | – | coordinator, owner | review, **1 runs on the NAS** |

1 and 2 can run side by side, and so can 3 and 4. **Only step 1 needs STEM,** and it is harmless alone: nobody sends the new fields yet. If the app comes out first by mistake, it looks as today, because `writes` is missing.
If one stops after 4, choosing drums and strokes is already complete.

## Shared interfaces

```ts
// libs/core/drumsheet/src/types.ts (step 2)
export type Sign = 'accent' | 'ghost' | 'flam' | 'drag' | 'buzz';
export interface Swell { from: number; to: number; way: 'louder' | 'softer' }
export interface SheetNews { state: 'waiting' | 'ready' | 'none'; run: string | null; marksAt: number; writes?: number }
// SheetAnswer also gets writes?: number. In SheetMark:
//   is:    { say: 'is'; t: number; kind: string; also?: string[]; signs?: Sign[] }
//   right: { say: 'right'; notes: [number, string][]; signs?: [note: number, signs: Sign[]][] }
//   new:   { say: 'swell'; t: number; to: number; way: Swell['way'] | 'none' }
// SheetNote gets also?: string[]; signs?: Sign[].  DrumSheet gets swells?: Swell[].

// libs/core/drumsheet/src/swells.ts (step 2), exported from index.ts
/** What counts now, by time, never overlapping. */
export function swellsOf(marks: SheetMark[]): Swell[];
/** Statements of one step. `old` is the one being changed; `next` null removes it. */
export function setSwell(old: Swell | null, next: Swell | null, barAt: (t: number) => [number, number]): SwellMark[];
export type SwellMark = { say: 'swell'; bar: [number, number]; t: number; to: number; way: Swell['way'] | 'none' };

// libs/core/drumsheet/src/groove.ts (step 2): the `is` of RepeatMark gets also?: string[]; signs?: Sign[]

// apps/studio-web/src/songs/drum-choices.ts (step 4): the one list of rows, choices, kinds, words and letters
export type Family = 'cymbal' | 'hihat' | 'tom' | 'snare' | 'kick';
export interface Choice { kind: string; name: string; letter: string }
export const ROWS: readonly { family: Family; name: string; many: boolean; which: readonly Choice[]; signs: readonly Sign[] }[];
export function lettersOf(note: SheetNote): { main: string; corner: string };
```

Answer of STEM to `GET songs/{id}/sheet`: as today, plus `writes: 2` and `swells: SheetMark[]` with only `say: 'swell'`. `news` gets `writes: 2` too. `PUT` takes all statements in `marks`, as today.

## 1. STEM takes and gives it

Files: `stem/server/stemapp/nas/sheets.py`; new `stem/server/tests/nas/test_sheet_strokes.py`.

- `_MARK_KEYS` splits into needed and allowed keys. `is` may have `also` and `signs`, `right` may have `signs`. `not` stays as it is. New `swell` with exactly `id at base bar say t to way`.
- `also`: 1 to 3 kinds, all of `kind`'s family, none twice and none equal to `kind`. `signs`: a list of 0 to 4 different words `[a-z]{1,20}`. **Unknown words are taken**, so a later stroke needs no new STEM. `right.signs`: pairs of a rising, valid index into `notes` and such a list. `swell`: `t < to`, both within the song, `way` one of three.
- Stored in `data` as sent, without fields that weren't sent. **No change to `db.py`.**
- `answer` puts `swell` into `swells`, and everything else into `marks`. All branches of `answer` and `news` give `writes: 2`; those of `answer` also `swells`.

Tests: each form there and back; each rule broken gives 422 and stores nothing of that batch; an unknown stroke is taken; an old app's batch is stored and answered as before; `marks` never holds a `swell`; `undo` of a swell stands in `marks`; two people with one song; the same batch twice.

**Done when:** the new tests pass, and in `server/tests/nas` only tests comparing whole answers of `news` or `answer` fail, for the new fields; the report lists them. **Codex changes those before the merge**, so that STEM can be published without waiting for step 6. Published and running on the NAS: `GET songs/{id}` shows `writes: 2`. Watchtower didn't fetch the last version by itself, so somebody has to look.

## 2. Rules

Files: `libs/core/drumsheet/src/types.ts`, `marks.ts`, `sheet.ts`, `groove.ts`, `index.ts`, new `swells.ts`; new `strokes.spec.ts`, `swells.spec.ts`. `steps.ts` only if a test shows that it must change.

- `withMarks` follows section 3 of the design: kind with and without detail, `signs` given and not given, `right` with and without `signs`, several drums of one family at exactly one time become one note with `also`. `MarkedNote` carries `also` and `signs`; `buildSheet` passes them on, and leaves both out when empty.
- `inBar`, `lastMark`, `activeMarks` and `draft` treat a `swell` by its `t`. `withMarks` skips it.
- `swellsOf`: from oldest to newest; each takes away what it overlaps by more than `MERGE_WINDOW_SEC`, then adds itself unless `none`. `buildSheet` doesn't call it; whoever has the marks adds `swells` to the sheet.
- `setSwell`: `none` over `old`, then `next`, in this order. `bar` comes from `barAt(t)`.
- `changesIn`: another `also`, or other signs in any order, is a change. `repeatIn` copies only what differs between `before` and `after`. When only signs change, send the target's `kind`, its `also` if present, and the new `signs`. When only the drum changes, leave out `signs`. An added note carries all.
- `likeBars` and `sharedSteps` ignore `swell`.

Tests: every row of the two tables in the design's section 3 that concerns the app; a tap from an older phone after a stroke; two phones in both orders; rimshot back to normal; two toms, then one; `right`, then a new draft; undo of each; wedge over a bar line, moved, turned, removed, touching, covering two others, taken back; `draft` and undoing it; similar bars with only a new stroke, only a new drum, both, a triplet bar; arguments unchanged.

**Done when:** new and old tests of `core-drumsheet` pass, and a song of 200 bars with 2,000 statements takes under 50 ms for `withMarks`, `buildSheet` and `swellsOf` together.

## 3. Signs on the sheet

Files: `libs/adapters/notation/src/sheet-score.ts`, `sheet-view.ts`; new `sheet-strokes.spec.ts`.

- `DRUM_ARTICULATIONS` as in the design's section 2. New: `snare.normal`, `snare.rim`, `snare.cross`, `cymbal.crashtwo` (line −4, MIDI 57), `cymbal.bell` (line 0, MIDI 53, `NoteheadDiamondBlack`). `hihat.open` gets `NoteheadXBlack`. Each kind keeps its own name.
- `also` adds a note to the same alphaTab beat. Everything else as in the table "Tried with alphaTab". `o` from the kind, `+` only on the first closed hi-hat after an open one, not for `hihat` alone. An unsure note keeps its grey head.
- Grace beats go before their beat in the voice. They get **no** entry in `barBeats` or `beatMap`, so the running line, taps and the loop don't change. The frame of the beat may leave them outside.
- `beat.text` and the chord `>` use the app's plain face, upright, in the notes' colour. The chord exists once for the staff and shows no diagram.
- Wedge: every alphaTab beat of the main voice that starts in `[from, to)`, 45 ms tolerance; if none does, the one that contains `from`.
- `firstChangedBarIndex` and `barsEqual` look at `also`, `signs` and `swells`. A changed wedge redraws from the bar where the earlier of old and new starts.

Tests: score model for each kind and sign, two toms, accent with `+`, flam on two toms (one small note), drag at the first place of a bar, wedge over a bar line and a triplet, up into down, which bar redraws, `barBeats` without grace beats.

**Done when:** new tests pass, old ones fail only where they expect the open hi-hat's circled ×, and a picture from the real app at 390 px, one bar in a row, shows all signs of `#signs`, each compared with the owner's picture, in the report. A wedge from one row to the next is in it. **If a sign can't be drawn as in the table, stop and report.**

## 4. Fetching, storing, choices on the fields

Files: `libs/adapters/stem-player/src/api.ts`, `libs/adapters/storage/src/sheet-repository.ts`, `apps/studio-web/src/stem/useDrumSheet.ts`, `apps/studio-web/src/songs/BeatGrid.tsx`, `SheetCorrect.tsx`, `LikeBars.tsx`, `sheet-correct.css`; new `drum-choices.ts`, `DrumChoices.tsx`, `useHold.ts` in `songs/`; new spec files beside them.

- `parseSheet` reads `writes`, `swells`, `also`, `signs`; joins `marks` and `swells`; **skips** a statement with an unknown `say`, but still refuses a broken known one.
- `StoredSheet.format?: 2`. A row without it fetches the sheet at the next chance, whatever `marksAt` says, and gets it only when that worked. Unsent statements stay. No new version of the phone's database.
- `useDrumSheet`: the sheet includes `swells`; `SheetTools` gets `writes: boolean`, true from 2. If false, everything looks and works as today.
- `BeatGrid`: row names as buttons, letters, hold. `useHold` is 400 ms and 10 px; after a hold the click is swallowed; `pointercancel` ends it; the menu key and a right click open too.
- `DrumChoices`: both panels of the design, at the bottom over the fields; sideways only over the right half. Focus goes to its heading and back to the field. No darkening, no modal.
- A choice sends one `is` with the note's own `t`. If several notes of a family lie in one column, the nearest to the column counts.
- `SheetCorrect`: `offerFor` must say `also` and `signs` again when it repeats the first bar's statements, and `Bar is right` must send `signs` and list every drum. `LikeBars.describe` uses the words of the design.

Tests: each choice gives exactly the statement in the design; hold, moving away, a tap after a hold; two toms on and one off, the last stays; older STEM shows today's screen and sends nothing new; a stored sheet without `format`, also offline; `Undo` of each; a stroke repeated in similar bars and put back; a grey note only opened stays grey; keyboard.

**Done when:** new tests pass, old ones fail only for changed names of buttons, and at 390 × 844, 320 × 568 and 844 × 390 nothing is cut off with each panel open.

## 5. Louder, softer

Files: new `apps/studio-web/src/songs/LouderSofter.tsx`, `louder-softer.css`, `LouderSofter.spec.tsx`; `SheetCorrect.tsx`, `BeatGrid.tsx` only to share the division of a beat.

```ts
interface LouderSofterProps {
  sheet: DrumSheet; bar: number; beat: number; division: number;
  onGo: (bar: number, beat: number) => void;      // Start or End pressed
  say: SheetTools['say']; close: () => void;
}
```

- Behaves as the table in the design's section 1 and as the page. What is chosen survives a change of bar and beat; leaving correcting forgets a start without an end.
- The columns use the beat's present division, so 3, 6 and 8 work. It has the height of the fields **including the bottom row** and never changes it from step to step.
- The chosen wedge is the one with its `from` and `to`, looked up in `sheet.swells` after every change: another phone or `Undo` may have taken it away, and then one is back at "Tap the note where it starts."
- While it is open, a small lime line under the staff marks a start without an end, and the chosen wedge is lime. `SheetView` gets `setSwell(at: { from: number; to?: number } | null)` for this, drawn like the frame of the beat.
- The offer for similar bars stays hidden while it is open, and comes back afterwards.

Tests: each row of the design's table; end before start; over a bar line in both directions; same note twice; move start and end past each other; louder into softer; covering another; `Undo` in each state; `Escape`; a wedge that disappears; no `is` or `not` is ever sent from here.

**Done when:** new tests pass; at 390 × 844, 320 × 568 and 844 × 390 nothing is cut off, no button is under 48 px high, and the height of the sheet is the same in every step.

## 6. Whole check

Codex. Files: old specs named by steps 2 to 5, `apps/studio-web/e2e` if there is one, pictures in `docs/superpowers/specs/assets`.

- Change old tests only where the design changed the behaviour; list each with the reason.
- In a browser with touch, with the trial song's data outside Git: choose each drum and stroke, repeat a buzz in similar bars, put one back, a wedge over a bar line, close the app and open it again, `Bar is right`, a second phone.
- **An app from `master` with a STEM that holds wedges and strokes** still shows its sheet, and its taps lose no stroke. **The new app with a STEM without `writes`** looks as today.
- All of `nx run-many -t test lint typecheck build` and `stem`'s `server/tests/nas`.

**Done when:** all of it passes and the pictures at the three sizes are in the report.

## 7. Release

The app only after `writes: 2` is seen from the NAS. The owner tries it on their phone before `master`. Afterwards the coordinator changes the PC editor's design and plan as in the design's section 5.
