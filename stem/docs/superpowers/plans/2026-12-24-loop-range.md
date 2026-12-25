# Choosing a Loop Implementation Plan

> **For agentic workers:** Execute with superpowers:subagent-driven-development, with the owner's `gemini-execution` skill replacing the implementer step. **[Gemini]** tasks go to `gemini-helium-high`, one Orca worktree each (Codex Sol if its quota runs out). **[Planner]** tasks need judgment about sound, touch or layout, or change existing tests. **[Owner]** steps need the owner. Gemini writes new tests but never runs them and never edits existing ones; the planner runs every test, reviews every diff and makes every commit. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Selecting and adjusting a loop feels like Adobe Audition, and the sound jumps to the end just adjusted so it can be confirmed by ear.

**Architecture:** Only the web app changes. The arithmetic goes in one pure file (`loop.ts`), the rules about sound and undo in the existing hooks (`usePlayer`, `useSong`), and the gestures in the existing canvas components. One new toolbar component serves both layouts. The audio engine, the NAS service, the worker and the saved format stay as they are.

**Tech Stack:** React 19, TypeScript, Vite, Vitest with Testing Library, Playwright. No new packages.

**Spec:** `docs/superpowers/specs/2026-12-24-loop-range-design.md`. **Mockup:** `docs/superpowers/mockups/loop-range.html`, for look and feel only; don't copy its code.

## Global Constraints

- Branch `feat/loop-range`. Nothing is pushed or put on a public address without the owner's OK at that moment.
- The saved form stays `loop: { a, b, on } | null`, in seconds. No change under `server/`.
- "Plays the last 2 seconds" is song time, whatever the speed.
- A press becomes a drag after 8 px. Shortest range: one beat with snapping on, 0.2 s with it off. Narrowest view: 2 s.
- Touch targets at least 44 px. Every icon button uses `IconButton`, whose `label` is both the tooltip and the screen-reader name.
- Shown text is plain English. Exact texts are given where a test depends on them.
- Run from `web/`: `npx vitest run <file>`, `npx tsc --noEmit`, `npm run build`, `npx playwright test`.

## Review Focus

1. **The browser refuses to start sound after a drag** (iPhone before the first Play). The range is still set and "Press Play to hear it" appears, even if the browser never answers. Task 3.
2. **A song with no beats, or an end outside the first or last beat.** Everything behaves as with snapping off, or uses the song's edge; nothing sticks or becomes empty. Task 1.
3. **A range so short on screen that its two ends overlap.** The nearer end moves, and neither crosses the other. Tasks 1 and 4.
4. **A second finger, a phone call or a lost pointer in the middle of a drag.** The old range comes back, nothing is saved, and no undo step is added. Tasks 3 and 4.
5. **Selecting while Tap along is recording.** Tapping stops and the taps are dropped, so they can't overwrite beats in the new range. Task 3.

## Order

Tasks 1 and 2 are independent and can run at the same time. Task 3 needs both. Tasks 4 and 5 are independent of each other and need Task 1. Task 6 needs 3, 4 and 5. Task 7 is last.

---

### Task 1: The arithmetic of a range [Gemini]

**Files:**
- Create: `web/src/loop.ts`, `web/src/loop.test.ts`
- Modify: `web/src/screens/view.ts`; new tests in `web/src/screens/view.zoom.test.ts`

**Interfaces:**
- Consumes: `Beat`, `Range` from `types.ts`; `snap(b, t)` from `beats.ts`.
- Produces, in `loop.ts`:

```ts
export type Edge = 'a' | 'b';
/** `beats` is empty when snapping is off, or the song has none. */
export type Grid = { beats: Beat[]; duration: number };
export const SHORTEST = 0.2;
export const STEP = 0.01;
export function selectRange(from: number, to: number, grid: Grid): Range;
export function moveEdge(range: Range, edge: Edge, t: number, grid: Grid): Range;
export function stepEdge(range: Range, edge: Edge, direction: -1 | 1, grid: Grid): Range;
/** Start here and End here. */
export function putEdge(range: Range | null, edge: Edge, t: number, grid: Grid): Range;
export function nearestEdge(range: Range, t: number): Edge;
export function parseTime(text: string): number | null;
export function formatExact(seconds: number): string;   // 83.456 -> "1:23.46"
```

- Produces, in `view.ts`: `zoomAt(view: View, factor: number, at: number, duration: number): View`, which keeps the time `at` under the same point of the screen, and `NARROWEST` changed from 6 to 2.

- [ ] **Step 1: Write the failing tests.** `B` is beats at 0, 1, 2 … 99, `on = { beats: B, duration: 100 }`, `off = { beats: [], duration: 100 }`.

```ts
expect(selectRange(15.8, 10.3, on)).toEqual({ a: 10, b: 16 });
expect(selectRange(10.1, 10.3, on)).toEqual({ a: 10, b: 11 });      // never empty
expect(selectRange(99.9, 100, on)).toEqual({ a: 99, b: 100 });      // no beat after 99: the song's end
expect(selectRange(10.123, 15.456, off)).toEqual({ a: 10.123, b: 15.456 });
expect(selectRange(99.95, 100, off)).toEqual({ a: 99.8, b: 100 });
expect(moveEdge({ a: 10, b: 16 }, 'b', 12.4, on)).toEqual({ a: 10, b: 12 });
expect(moveEdge({ a: 10, b: 16 }, 'b', 3, on)).toEqual({ a: 10, b: 11 });   // can't cross
expect(moveEdge({ a: 10, b: 16 }, 'a', 40, on)).toEqual({ a: 15, b: 16 });
expect(moveEdge({ a: 10, b: 16 }, 'a', 40, off).a).toBeCloseTo(15.8);
expect(moveEdge({ a: 10.5, b: 16 }, 'b', 12, on)).toEqual({ a: 10.5, b: 12 }); // the other end is never touched
expect(stepEdge({ a: 10, b: 16 }, 'a', -1, on)).toEqual({ a: 9, b: 16 });
expect(stepEdge({ a: 10.4, b: 16 }, 'a', 1, on)).toEqual({ a: 11, b: 16 });    // from between beats: the next beat that way
expect(stepEdge({ a: 0, b: 16 }, 'a', -1, on)).toEqual({ a: 0, b: 16 });
expect(stepEdge({ a: 10, b: 16 }, 'b', 1, off).b).toBeCloseTo(16.01);
expect(putEdge(null, 'a', 20.2, on)).toEqual({ a: 20, b: 100 });
expect(putEdge(null, 'b', 20.2, on)).toEqual({ a: 0, b: 20 });
expect(putEdge({ a: 10, b: 16 }, 'a', 30, on)).toEqual({ a: 30, b: 100 });
expect(putEdge({ a: 10, b: 16 }, 'b', 5, on)).toEqual({ a: 0, b: 5 });
expect(nearestEdge({ a: 10, b: 16 }, 12.9)).toBe('a');
expect(nearestEdge({ a: 10, b: 16 }, 13.1)).toBe('b');
expect(['1:23.45', '83.45', ' 5 ', '1:75', '-3', 'abc', ''].map(parseTime)).toEqual([83.45, 83.45, 5, null, null, null, null]);
expect([0, 59.999, 83.456].map(formatExact)).toEqual(['0:00.00', '1:00.00', '1:23.46']);
```

  Also: beats starting at 3.0, and `moveEdge({ a: 5, b: 9 }, 'a', 0, grid)` gives `a: 3`; `putEdge(null, 'b', 0, on)` and `putEdge(null, 'a', 100, on)` return a range at least one beat long inside the song; no function changes its arguments.
  For `zoomAt`: `zoomAt({ a: 20, b: 40 }, 0.5, 25, 100)` is `{ a: 22.5, b: 32.5 }`; the result is never narrower than 2 s, nor outside the song.

- [ ] **Step 2 [Planner]:** Run both files. Expected: they fail because the functions don't exist.
- [ ] **Step 3: Implement.** With snapping, "one beat" means the next beat after the start, or the last beat before the end; where there is none, the song's edge. Compare beat times with a 0.001 s tolerance.
- [ ] **Step 4 [Planner]:** In `view.test.ts`, change the two tests that say 6 seconds to 2. Run the four files. Expected: PASS.
- [ ] **Step 5 [Planner]:** Commit `feat: work out loop ends, with and without snapping`.

### Task 2: One undo for the range and the click, and very short loops [Planner]

**Files:**
- Modify: `web/src/useSong.ts`, `web/src/useSong.test.tsx`, `web/src/audio/core.test.ts`

**Interfaces:**
- Produces, from `useSong`: `setLoop(loop: SongState['loop']): void`, which saves the range and adds one undo step. `undo` and `canUndo` keep their names and now cover both kinds. `update({ loop })` still adds no step; turning the loop on or off uses it.

- [ ] **Step 1: Write the failing tests** in `useSong.test.tsx`:
  - `setLoop` to range 1, `setLoop` to range 2, then a Half: three undos restore the beats with range 2 still set, then range 1, then the first range. `canUndo` is then false.
  - Undoing a range leaves click fixes made earlier alone.
  - `setLoop` with the same `a`, `b` and `on` adds no step and saves nothing.
  - `setLoop` tells the engine once and saves only `loop`.
- [ ] **Step 2:** Run them. Expected: FAIL, `setLoop is not a function`.
- [ ] **Step 3: Implement.** A history entry becomes `Partial<Pick<SongState, 'beats' | 'loop'>>` and `undo` commits exactly what the entry holds.
- [ ] **Step 4: Prove 0.2-second loops** in `core.test.ts`, at speeds 1 and 0.5: a loop of 8,820 frames from frame 44,100 runs for 3 seconds of output; every reported `heard` after the first pass is inside the loop; `wraps` rises by the expected number, give or take one; the output has no silent stretch longer than 5 ms. If this fails, find the cause before going on, since the spec promises it.
- [ ] **Step 5:** Run both files, then commit `feat: undo covers the loop range`.

### Task 3: What is heard and when [Planner]

**Files:**
- Create: `web/src/useSnap.ts`
- Modify: `web/src/usePlayer.ts`, `web/src/usePlayer.test.tsx`

**Interfaces:**
- Consumes: Task 1's functions; `song.setLoop`, `song.undo` from Task 2.
- Produces: `useSnap(): [boolean, () => void]`, kept in `localStorage` under `snap-to-beats`, on unless it holds `off`, and working when storage is blocked. From `usePlayer`, besides what it returns today:

```ts
snap: boolean;
toggleSnap(): void;
dragging: boolean;                                   // a range, an end or the ruler is being dragged
message: string | null;                              // cleared after 4 s
select(range: Range, done: boolean): void;           // as now, and plays when done
dragEdge(edge: Edge, t: number, done: boolean): void;
extendTo(t: number): void;                           // Shift+click
stepEdge(edge: Edge, direction: -1 | 1): void;
typeTime(field: Edge | 'length', seconds: number): void;
here(edge: Edge): void;
scrub(t: number, done: boolean): void;               // the ruler
home(): void;
undo(): void;                                        // also stops tapping
```

- [ ] **Step 1: Write the failing tests** with the file's `FakeEngine`:
  - `dragEdge('b', 15.8, false)` on `{ a: 10, b: 20 }` shows `{ a: 10, b: 16 }`; nothing is saved, and the engine is neither sought nor started. With `done` true: `setLoop({ a: 10, b: 16, on: true })`, `seek(14)`, `play()`, message `Playing the last 2 seconds, then back to the start`.
  - `dragEdge('a', 12, true)`: `seek(12)`, message `Playing from the start`. The same for `select(…, true)`.
  - An end of a range 1.5 s long, snapping off: plays from the range's start.
  - An end let go where it began: nothing saved, no sound.
  - All of these work on a paused song, and turn on a loop that was off.
  - `stepEdge`, `typeTime` and `extendTo` follow the same rule. `typeTime('length', 4)` on `{ a: 10, b: 20 }` gives `b: 14`.
  - `here('a')` while playing: saves, no seek. `here('b')` while playing: seeks 2 s before the end. Either one paused: saves only.
  - `cancelSelect()` in the middle of `dragEdge` or `select`: the saved range shows again and nothing is saved. **(Review Focus 4)**
  - `play` that resolves without playing, and `play` that never resolves: message `Press Play to hear it` within 1 second, range saved. **(Review Focus 1)**
  - Every change to the range, and `undo`, while tapping: tapping ends, and a later `wrapped` event edits nothing. **(Review Focus 5)**
  - `seek` outside the loop leaves it on. `togglePlay` never seeks.
  - `scrub(30, false)` while playing pauses and seeks; `scrub(31, true)` seeks and plays again. When paused, it stays paused.
  - `home()`: to the loop's start when it is on, otherwise 0.
  - Snapping off: `select({ a: 10.3, b: 15.8 }, true)` saves exactly that. The choice survives a new `renderHook`.
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3: Implement.** Save the range first, so the engine has the new loop, then seek, then play. Because of rounding, seek to the exact range values and let the engine clamp them.
- [ ] **Step 4:** Change the existing tests whose rule the spec replaces: "a selection too small to hold a beat changes nothing" (it now selects one beat) and "jumping outside the loop turns it off" (it stays on). Leave the rest. Run the file. Expected: PASS.
- [ ] **Step 5:** Commit `feat: hear the end of the loop you just moved`.

### Task 4: Gestures on the waveform, ruler and strip [Gemini]

**Files:**
- Modify: `web/src/screens/Waveform.tsx`
- Create: `web/src/screens/useWheel.ts`, `web/src/screens/Waveform.gestures.test.tsx`

**Interfaces:**
- Consumes: `zoomAt`, `pan` from `view.ts`; `nearestEdge`, `Edge` from `loop.ts`.
- Produces, with every new prop optional so existing callers still compile:

```ts
// Waveform: DRAG_PX becomes 8
onExtend?: (t: number) => void;                      // Shift+click, only when given
// LoopOverlay
onEdge?: (edge: Edge, t: number, done: boolean) => void;
onEdgeCancel?: () => void;
onView?: (view: View) => void;                       // scrolls while an end is dragged past the side
duration?: number;                                   // needed with onEdge
// Ruler
position?: () => number;                             // draws the playhead's marker
duration?: number;
onScrub?: (t: number, done: boolean) => void;
// Overview: dragging within 14 px of either side of the window zooms; elsewhere it moves
export function useWheel(ref: RefObject<HTMLElement | null>, view: View, duration: number, onView?: (view: View) => void): void;
```

- [ ] **Step 1: Write the failing tests** in the style of `Waveform.test.tsx`, view 0–100 s over 1000 px, loop 20–40:
  - A 7 px move is a click and a 9 px move is a selection. A mouse click with Shift calls `onExtend(t)`, not `onSeek`; without `onExtend` it is an ordinary click.
  - Pressing at 405 px and moving to 500 calls `onEdge('b', 49.5, false)`: the end keeps its distance from the finger, so it doesn't jump when touched. Letting go sends the same with `true`.
  - With a loop 50.0–50.4, a press at 499 px moves `a` and one at 505 moves `b`. **(Review Focus 3)**
  - `pointercancel` on an end calls `onEdgeCancel` once, and never `onEdge` with `true`. **(Review Focus 4)**
  - With view 20–40, dragging an end or a selection 50 px past the right side calls `onView` with a later view of the same width on each animation frame until the song's end, and stops on release.
  - Wheel up at 250 px of view 0–100 calls `onView` with a narrower view that still has 25 s at 250 px. Shift+wheel, or mostly sideways movement, scrolls without zooming. Ctrl+wheel (a trackpad pinch) zooms. The page never scrolls: `preventDefault` was called.
  - Ruler: press, move, release calls `onScrub` with false, false, true. Without `onScrub` it ignores presses.
  - Overview: view 20–40, press at 400 px and move to 600 gives `{ a: 20, b: 60 }`; the window never gets narrower than 2 s; pressing in the middle still moves it.
- [ ] **Step 2 [Planner]:** Run it. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - The wheel listener must be added with `addEventListener('wheel', …, { passive: false })`; React's `onWheel` can't stop the page scrolling. One wheel notch zooms by 1.25; scale small trackpad steps down.
  - Each end is a `div` with class `loop-edge` and `data-edge`, hidden from screen readers (the toolbar offers the same by button). It captures the pointer and decides which end to move with `nearestEdge` at the press. Both ends are drawn only when `onEdge` is given.
  - The loop's own box must not take presses, so clicks and drags inside it reach the waveform.
- [ ] **Step 4 [Planner]:** Run `Waveform.gestures.test.tsx` and `Waveform.test.tsx`. Expected: PASS with the old file unchanged. Commit `feat: drag loop ends, wheel zoom, and a playhead to drag`.

### Task 5: The toolbar, icons and keys [Gemini]

**Files:**
- Modify: `web/src/Icon.tsx`
- Create: `web/src/screens/LoopTools.tsx`, `web/src/screens/LoopTools.test.tsx`, `web/src/screens/useKeys.ts`, `web/src/screens/useKeys.test.tsx`

**Interfaces:**
- Consumes: `parseTime`, `formatExact`, `Edge` from `loop.ts`.
- Produces: new `IconName`s `snap`, `zoomLoop`, `wholeSong`, `earlier`, `later`, `startHere`, `endHere`, with the shapes from the mockup, and:

```ts
export function LoopTools(props: {
  loop: Range | null;
  snap: boolean; onSnap: () => void;
  canUndo: boolean; onUndo: () => void;
  onZoomIn: () => void; onZoomOut: () => void; onZoomLoop: () => void; onWholeSong: () => void;
  onStep: (edge: Edge, direction: -1 | 1) => void;
  onHere: (edge: Edge) => void;
  onType: (field: Edge | 'length', seconds: number) => void;
  message: string | null;
}): JSX.Element;
export function useKeys(keys: Partial<Record<'space' | 'i' | 'o' | 'l' | 't' | 'zoomIn' | 'zoomOut' | 'home' | 'undo', () => void>>): void;
```

  Labels, exactly: `Snap to beats`, `Undo (Ctrl+Z)`, `Zoom in (=)`, `Zoom out (-)`, `Zoom to loop`, `Whole song`, `Start earlier`, `Start later`, `End earlier`, `End later`, `Start here (I)`, `End here (O)`. Fields labelled `Start`, `End`, `Length`.

- [ ] **Step 1: Write the failing tests:**
  - Each label finds one button, which calls its handler. Snap shows `aria-pressed`. With no loop, the arrows, Zoom to loop and the fields are disabled, while Start here and End here work. Undo follows `canUndo`.
  - Fields show `1:23.46` style. Typing `1:20.5` and pressing Enter calls `onType('a', 80.5)` once, not again on leaving the field. Leaving the field also applies it. `abc` or Escape puts the old value back without a call. A field left unchanged makes no call. A loop that changes while a field is being typed in doesn't overwrite the typing.
  - The message is in an element with role `status` that is always present.
  - `useKeys`: Space, I, O, L, T, `=`, `+`, `-`, Home, Ctrl+Z and Cmd+Z call their handlers and prevent the default. Upper case works. Ignored: repeats (except zoom), any key while typing in a text field, letters with Ctrl, Alt or Cmd, Ctrl+Shift+Z, Shift+Space, and keys without a handler.
- [ ] **Step 2 [Planner]:** Run both. Expected: FAIL.
- [ ] **Step 3: Implement.** Move `isTextField` out of `PlayerPc.tsx` into `useKeys.ts`. The PC screen's own key handler goes in Task 6.
- [ ] **Step 4 [Planner]:** Run both, compare the icons with the mockup by eye, and commit `feat: loop tools, icons and keys`.

### Task 6: Both layouts [Planner]

Layout and touch need judgment, and existing tests change with the rules.

**Files:**
- Modify: `web/src/screens/PlayerPc.tsx`, `PlayerPhone.tsx`, `web/src/styles.css`, and both screens' tests

- [ ] **Step 1: Write or change the tests:**
  - Both screens pass `player.dragEdge`, `extendTo`, `scrub` and `cancelSelect` to the waveform parts, and `LoopTools` its handlers.
  - `T` marks beats only while tapping. Space still never presses a focused button.
  - The view doesn't follow the playhead while `player.dragging`, on both screens.
  - Phone: after a new selection the view is unchanged. Today the opening view is recalculated whenever the loop changes, so the screen would jump.
  - PC: `Overview` shows the loudest of the heard parts. There is one undo button and none in the click-fixing row. "Whole song" is an icon.
- [ ] **Step 2:** Run both files. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - Move the phone's combined waveform into a shared `useCombinedPeaks(detail, state, solo)`.
  - PC, top to bottom: header, strip, ruler, part rows, click row, `LoopTools`, click fixes, transport. The present zoom buttons and range text give way to `LoopTools`.
  - Phone: strip, ruler, waveform, `LoopTools`, parts, bottom bar.
  - Ends: 14 px wide for a mouse, 44 px under `@media (any-pointer: coarse)`, with the mockup's corner marks. `touch-action: none` on the waveform, ends, ruler and strip, so the page doesn't scroll or zoom.
- [ ] **Step 4:** Run all Vitest files, `tsc` and the build. Expected: PASS.
- [ ] **Step 5: Look at it** in Chrome at 1440×900, 1024×768 with touch (iPad), 390×844 and 844×390: nothing overlaps, no sideways scrolling, every touch target at least 44 px, focus visible. Compare with the mockup.
- [ ] **Step 6:** Commit `feat: Audition-style loop selection on PC and phone`.

### Task 7: The whole thing, for real [Planner, then Owner]

**Files:**
- Modify: `web/e2e/app.spec.ts`, `README.md`

- [ ] **Step 1: Browser tests** with the generated song. Mouse: drag a range, drag its end, and check that the clock is within the last 2 seconds of the range and then goes round; press I and O while playing; Ctrl+Z brings the previous range back; with snapping off, an end typed as `0:05.37` is still `0:05.37` after closing and opening the song. Touch: drag an end by finger, then pinch without changing the range. Update the steps that read "Range 0:04 to 0:08" and "Undo last fix".
- [ ] **Step 2:** Run the server, Vitest and Playwright tests, side by side where they don't share a port. Expected: all pass.
- [ ] **Step 3: Real song.** In the trial version (`start.ps1`, port 8430), go through the spec's "Done when" on the test song in Chrome, at 100% and 50%, including the tempo changes around 1:43. Don't touch the owner's app on port 8420.
- [ ] **Step 4:** Add the keys and gestures to `README.md`. Commit `docs: how to select a loop`.
- [ ] **Step 5: One fresh review** of the whole branch against the spec, then fix what it finds.
- [ ] **Step 6 [Owner]:** The owner tries the trial version on the PC.
- [ ] **Step 7 [Owner]: iPhone and iPad.** Add a step to the pending sound test (`check/`, not part of this branch) that uses the real waveform: on a fresh page, before any press of Play, drag an end and record whether sound starts; then drag both ends and pinch. Run it at the same time as the sound test, on a temporary address the owner agrees to. If Safari refuses the first sound, "Press Play to hear it" is the accepted result.
- [ ] **Step 8:** With the owner's OK, push and use superpowers:finishing-a-development-branch.
