# Correcting the drum sheet by ear, and several bars at once

Agreed with the owner on 31 December 2026. Extends `2026-12-29-drum-sheet-design.md`. The pictures `pictures/correct-by-ear-1.png` and `-2.png` are the agreed screens (390 × 844); where they and this text differ, this text counts.

## 1. Hear it while correcting

The owner had not noticed `Hear bar` at the bottom. It goes; a row above the beat buttons replaces it, below the score. `Bar is right` then has the bottom row to itself.

| Button | Does |
|---|---|
| `▶ Bar` / `❚❚ Bar` | loops this bar until pressed again |
| `▶ Beat 2` / `❚❚ Beat 2` | loops only the selected beat. Another beat selected: the loop moves there |
| `Speed 100%` | next of 100, 75, 50 percent of the song's own tempo; also while playing. Starts at the song's present speed; that one is in the round too when it is none of the three |
| `Only drums` | the other parts are silent while hearing |

- One of the two plays at a time. `‹` and `›` move a playing bar loop along, as today.
- Correcting a note doesn't stop or restart the sound.
- While it sounds, a line in the score runs along, and in the grid the column that sounds now has an amber frame, when its beat is the selected one. The grid never changes beat by itself: a finger may be on it. The frame comes from the player's time, not from a timer, and must not redraw the whole grid for each frame.
- Speed and `Only drums` last until correcting ends. Then speed, volumes, drums on or off, loop and position are as before, also after Back, Escape, the end of the song or an error. Nothing of this is stored with the song, and it doesn't count as a clean pass.
- All buttons are at least 48 px high. At 320 × 568 and sideways (844 × 390) nothing is cut off; the score may shrink to 104 px, then the page scrolls.

## 2. Bars that look the same

Measured on C.h.a.o.s.m.y.t.h. against a published sheet, kick, snare and tom only: of the copied corrections 93% are right in the first part (bars 8–22), 33% in the rest, where fills differ. Of those chosen beforehand by the rule below 96% and 67%. So the app offers and the person decides. Never change another bar without being asked.

**Which bars are offered.** Compare kick and snare by beat and share of the beat (1 of 2 is 2 of 4), with the bar as it was before the corrections. Offered: same number of beats; both have at least one kick or snare; at most 2 differences, and the differences are at most a quarter of all places used in either. Not offered: bars called right, and bars where the change would do nothing.
**Chosen beforehand:** at most 1 difference and at most 16 bars away.

**What is copied** is the change, never the bar: a note added, taken away or made sure, at the same beat and share. The rest of the bar stays. Where the place doesn't fit the beat (a sixteenth in a triplet beat, or the other way round), the bar is left out, and the app says which one and why.

**On the screen.** After a correction, when at least one bar is offered, a line under the hearing row: `15 bars look like this one. Same change there?` and `Choose bars`. It stays until used or until another bar is corrected; `Bar is right` moves on as today and the line then names its bar: `Bar 35: 15 bars look like it.` Nothing when no bar is offered.

`Choose bars` opens a list in place of the grid: what changes in plain words (`Tom added at beat 1 a`; more than two changes: `4 changes`), a button for each bar, chosen ones filled. A tap on a bar plays that bar and shows it in the score; below the list its number and `Leave out` or `Take in`. Then `Cancel` and `Change 7 bars`, off at 0.

## 3. When it was a mistake

The change to all bars, the first one included, is **one step**: every mark in it has the same `at`. To get that, the marks made in the first bar since it was opened are taken back and said again within the step. So the step can be found again from the marks alone, on every phone and after closing the app. No new kind of mark, no change to STEM.

- **Right after:** `8 bars changed`, `See bars`, `Undo all`.
- **Later:** opening one of those bars shows `Changed together with 7 bars` and `See bars`. Of several such steps, the newest that still counts in this bar.
- **`See bars`** is the same list: bars where the change still counts are filled. Tap to hear. `Put bar 31 back` takes the marks of this step in this bar back; then the button is `Change it again`. `Put all back` does it for every bar. `Done` closes.
- Other corrections in those bars stay. A bar called right after the step keeps its notes: it can't be put back here, and the list says `You called bar 31 right.`
- `Undo` keeps its meaning: it takes back the last step that still counts, so right after the change that is all bars.
- Up to 20 steps for `Undo`, no limit for `See bars`.

## 4. Interfaces

```ts
// libs/core/drumsheet/src/groove.ts, exported from index.ts
export interface NoteChange { beat: number; share: number; before: SheetNote | null; after: SheetNote | null }
export interface LikeBar { bar: number; chosen: boolean }        // index into sheet.bars
export type RepeatMark =                                             // a mark without id, at and base
  | { say: 'is' | 'not'; bar: [number, number]; t: number; kind: string }
  | { say: 'undo'; bar: [number, number]; of: string };
export function changesIn(before: SheetBar, after: SheetBar): NoteChange[];
export function likeBars(sheet: DrumSheet, marks: SheetMark[], bar: number, before: SheetBar, changes: NoteChange[]): LikeBar[];
export function repeatIn(sheet: DrumSheet, bars: number[], changes: NoteChange[]):
  { marks: RepeatMark[]; left: { bar: number; why: 'triplets' }[] };

// libs/core/drumsheet/src/steps.ts
export interface StepBar { bar: number; state: 'on' | 'back' | 'right' }
export interface SharedStep { at: number; bars: StepBar[] }         // steps whose notes are in two or more bars
export function sharedSteps(sheet: DrumSheet, marks: SheetMark[]): SharedStep[];
export function putBack(sheet: DrumSheet, marks: SheetMark[], at: number, bars: number[]): RepeatMark[];
export function changeAgain(sheet: DrumSheet, marks: SheetMark[], at: number, bars: number[]): RepeatMark[];
```

A change of kind within a family (hi-hat to open hi-hat) counts as one change. `familyOf` decides what the same drum is.

## 5. Order

| Step | Branch | Files |
|---|---|---|
| 1 Hearing | `feat/hear-while-correcting` | app: `SheetCorrect`, `BeatGrid`, `SheetStage`, `YoutubePlayerScreen`, css, specs |
| 2 Rules | `feat/like-bars` | `libs/core/drumsheet` only |
| 3 The list | `feat/change-like-bars` | app, `useDrumSheet` (gives the marks), specs |
| 4 Try it | `test/correct-by-ear` | everything together in a browser, with a copy of the trial song's data that stays out of Git |

They come together on `feat/correct-by-ear`, from `master` at `ace83ca`. Nothing reaches `master` before the owner says yes. The editor on the PC (`docs/drum-sheet-editor`, step 8) will use `groove.ts` too.
