# Click Note Accents Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. In this repo implementers are Gemini workers in Orca worktrees: follow the `gemini-execution` skill. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Set the loudness of any note on Click by tapping it on the staff.

**Architecture:** `core-metronome` gains one nullable field, `between`, for the notes between beats, and three small functions that read and edit it; the timeline reads levels through them. A pure layout module sizes the staff and decides between tapping notes directly (A) and opening a beat first (B). The staff draws the SVG as now, with real buttons laid over it.

**Tech Stack:** TypeScript, React, Vitest, Testing Library, Nx workspace. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-24-click-note-accents-design.md`

## Global Constraints

- Cycle: accent → normal → ghost → mute → accent (`nextAccent` already does this).
- A when a note's column is at least 32 CSS px wide as drawn, otherwise B. One constant: `MIN_NOTE_PX = 32`.
- 4/4 sixteenths stay in A at 390×844 and 412×800.
- Size and mode never depend on loudness: always keep the accent band (14 units).
- Old presets, last-used settings and backups sound the same. No database or backup version change.
- Drill's look and sound do not change.
- State never rests on colour alone. Enter changes a note; Space stays Play/Stop; Up/Down stay tempo.
- Sheet copy, verbatim: `Tap the notes on the Click screen to set how loud each one is.`
- Do not touch `apps/studio-web/src/songs`, `src/hud/LoopTrack.tsx` or `src/app/app.css`: another session is editing there.
- Gemini never edits or deletes existing tests or files. Steps marked **(planner)** are done by the planner.
- Stage files by name, never by folder. Commit only with the user's permission.

## Review Focus

1. Tapping one note twice quickly: two steps, no page zoom. (Task 5)
2. Tapping a note round to where it started: a loaded preset must not stay "(edited)". (Task 5)
3. Editing while Mute click is on: the click stays silent, and the edit is heard after unmuting. (Task 5)
4. Loading a shorter preset while a late beat is open: the beat closes, no crash. (Task 6)
5. Opening a beat on a short phone makes the staff taller: the beat must stay open. (Task 6)

## Files

| File | Responsibility |
|---|---|
| `libs/core/metronome/src/types.ts`, `meter.ts`, `timeline.ts` | the field, its rules and edits, playback |
| `libs/core/ladder/src/rules.ts`, `apps/studio-web/src/hud/useClickMute.ts` | respect the field |
| `src/metronome/click-notation.ts` | settings → written bar and its description |
| `src/metronome/click-layout.ts` (new) | sizes, A or B, open-beat split; pure |
| `src/metronome/ClickNotes.tsx` (new) | drawing only: `ClickLine` with beats, heads and rests, moved out of `ClickStaff.tsx` |
| `src/metronome/ClickHits.tsx` (new) | the row of buttons over a line, and arrow-key movement |
| `src/metronome/ClickStaff.tsx` | measuring, mode, open beat, putting the parts together |

`src/` means `apps/studio-web/src/`. Tasks run in order. Task 4 may run beside Task 2.

Test commands: `cd libs/core/metronome && npx vitest run`, `cd libs/core/ladder && npx vitest run`, `cd apps/studio-web && npx vitest run <file>`. Types: `cd apps/studio-web && npx tsc -b tsconfig.app.json tsconfig.spec.json`.

---

### Task 1: A level for every note

**Files:**
- Modify: `libs/core/metronome/src/types.ts`, `meter.ts`, `timeline.ts`
- Test: `libs/core/metronome/src/note-levels.spec.ts` (new), `meter.spec.ts` **(planner)**

**Interfaces — Produces** (exported from `@tempodojo/core-metronome`):
- `MetronomeSettings.between: AccentLevel[] | null`, in playing order, `beats × (subdivision − 1)` entries
- `noteLevel(s: Pick<MetronomeSettings, 'accents' | 'between' | 'subdivision' | 'subdivisionLevel'>, beat: number, sub: number): AccentLevel`
- `cycleNote(s: MetronomeSettings, beat: number, sub: number): Partial<MetronomeSettings>` (a patch)
- `withMeter(s: MetronomeSettings, meter: Meter): Partial<MetronomeSettings>` (a patch)

- [ ] **Step 1 (planner):** add `between: null` to the full-object expectation in `meter.spec.ts`.
- [ ] **Step 2: Write the failing tests**

```ts
const four = (patch: Partial<MetronomeSettings> = {}) =>
  normalizeSettings({ ...DEFAULT_SETTINGS, subdivision: 2, ...patch }); // 4 notes between beats, ghost
const mixed: AccentLevel[] = ['accent', 'ghost', 'normal', 'mute'];

describe('normalizeSettings: between', () => {
  it('keeps a mixed pattern', () => expect(four({ between: mixed }).between).toEqual(mixed));
  it.each([
    ['missing', undefined],
    ['wrong length', ['accent', 'ghost']],
    ['unknown level', ['accent', 'ghost', 'loud', 'mute']],
    ['not an array', 'accent'],
  ])('%s reads as null', (_, between) => {
    const s = four({ between } as never);
    expect(s.between).toBeNull();
    expect(s.subdivisionLevel).toBe('ghost');
  });
  it('is null without subdivision', () => expect(four({ subdivision: 1, between: mixed }).between).toBeNull());
  it('stores one level as the subdivision level', () => {
    expect(four({ between: Array(4).fill('mute') })).toMatchObject({ between: null, subdivisionLevel: 'mute' });
    expect(four({ between: Array(4).fill('accent') }).between).toEqual(Array(4).fill('accent'));
  });
  it('gives the same result twice', () => {
    const once = four({ between: mixed });
    expect(normalizeSettings(once)).toEqual(once);
  });
});

it('noteLevel reads the beat, the pattern, or the shared level', () => {
  const s = four({ between: mixed });
  expect([noteLevel(s, 0, 0), noteLevel(s, 0, 1), noteLevel(s, 3, 1)]).toEqual(['accent', 'accent', 'mute']);
  expect(noteLevel(four(), 2, 1)).toBe('ghost');
  expect(noteLevel({ ...four(), between: undefined } as never, 2, 1)).toBe('ghost');
});

it('cycleNote changes one note and returns to the same settings after four taps', () => {
  const start = four();
  const tap = (s: MetronomeSettings) => normalizeSettings({ ...s, ...cycleNote(s, 1, 1) });
  expect(tap(start).between).toEqual(['ghost', 'mute', 'ghost', 'ghost']);
  expect(tap(tap(start)).between).toEqual(['ghost', 'accent', 'ghost', 'ghost']);
  expect(tap(tap(tap(tap(start))))).toEqual(start);
  expect(cycleNote(start, 0, 0)).toEqual({ accents: ['normal', 'normal', 'normal', 'normal'] });
});

it('withMeter keeps the notes of the beats that stay', () => {
  const quarters = (beatsPerBar: number) => ({ beatsPerBar, denominator: 4, beatUnit: 'quarter' }) as const;
  const s = four({ between: mixed });
  expect(withMeter(s, quarters(3)).between).toEqual(['accent', 'ghost', 'normal']);
  expect(withMeter(s, quarters(5)).between).toEqual([...mixed, 'ghost']);
  expect(withMeter(s, quarters(5)).accents).toEqual(['accent', 'normal', 'normal', 'normal', 'normal']);
  expect(withMeter(four(), quarters(5))).not.toHaveProperty('between');
});

it('plays each note at its own level', () => {
  const levels = new ClickTimeline(four({ bpm: 60, between: mixed }), 0).take(4).map((e) => e.level);
  expect(levels).toEqual(['accent', 'accent', 'normal', 'ghost', 'normal', 'normal', 'normal', 'mute']);
});
```

- [ ] **Step 3:** Run in `libs/core/metronome`. Expected: FAIL, `noteLevel` is not exported.
- [ ] **Step 4: Implement.** Add the field with a one-line comment, `between: null` in `DEFAULT_SETTINGS`, and the rules in `normalizeSettings`. The timeline takes its unmuted level from `noteLevel(this.settings, this.pulse, sub)`.
- [ ] **Step 5:** Run. Expected: all pass, old timeline tests unedited.
- [ ] **Step 6:** Commit `feat(core-metronome): a loudness for every note`

---

### Task 2: Old presets, Mute click and Drill

**Files:**
- Modify: `libs/core/ladder/src/rules.ts`, `src/hud/useClickMute.ts`, `src/metronome/MetronomeScreen.tsx` (`onLoad` only)
- Test: `libs/core/ladder/src/settings-between.spec.ts`, `src/metronome/note-levels.spec.tsx`, `libs/adapters/storage/src/old-settings.spec.ts` (all new)

**Interfaces — Consumes:** `between`, `normalizeSettings` from Task 1.

- [ ] **Step 1: Write the failing tests**

`settings-between.spec.ts`: for `exerciseSettings` and `rankTestSettings` on `exerciseById('pas-16')!`, with base `{ ...DEFAULT_SETTINGS, between: Array(n).fill('accent') }` where `n` is that exercise's `pulsesPerBar(meter) * (subdivision - 1)`, expect `.between` to be `null`.

`note-levels.spec.tsx`, using `FakeEngine` and `MemoryRepo` as `MetronomeScreen.spec.tsx` does:

```tsx
it('an old preset replaces the pattern on screen instead of inheriting it', async () => {
  // repo.last: subdivision 2, between ['accent','ghost','normal','mute']
  // preset "Old": the DEFAULT_SETTINGS fields with subdivision 2 and the `between` key deleted
  // load the preset, press Play
  expect(engine.start.mock.lastCall![0].between).toBeNull();
  expect(screen.queryByText(/\(edited\)/)).toBeNull();
});

it('Mute click silences a mixed pattern and gives it back', async () => {
  // same repo.last; press Play, then Mute click
  expect(engine.update.mock.lastCall![0]).toMatchObject({ between: null, subdivisionLevel: 'mute' });
  // press Mute click again
  expect(engine.update.mock.lastCall![0].between).toEqual(['accent', 'ghost', 'normal', 'mute']);
});
```

`old-settings.spec.ts`: on a fresh `TempoDojoDb`, as `preset-repository.spec.ts` does, write a last-settings row without `between` straight to the table. `loadLast()` must return the same settings with `between: null`. Save and reload a mixed pattern; it must come back equal.

- [ ] **Step 2:** Run all three. Expected: FAIL for Drill, the preset and Mute. The storage tests may already pass; they guard against regressions.
- [ ] **Step 3: Implement.** `between: null` in both `rules.ts` functions and in `silence()`. In `onLoad`, build `const loaded = normalizeSettings({ ...DEFAULT_SETTINGS, ...preset.settings })` and use it for both `setSettings` and `setLoadedAs`.
- [ ] **Step 4:** Run the ladder, storage and studio-web tests. Expected: PASS.
- [ ] **Step 5:** Commit `fix: old presets, mute and Drill respect per-note loudness`

---

### Task 3: Draw every note's level

**Files:**
- Modify: `src/metronome/click-notation.ts`, `ClickStaff.tsx` (memo inputs and `Head`), `MetronomeScreen.tsx` (label)
- Test: `click-notation.spec.ts`, `note-label.spec.tsx` **(planner)**

**Interfaces — Produces:** `clickBar(s)` also reads `between`. `ClickBeat` is unchanged. `soundingSubdivision` is removed.

- [ ] **Step 1 (planner): Change the tests that describe the old behaviour**

```ts
// click-notation.spec.ts: replaces "writes plain beats when the clicks between them are off"
it('keeps muted notes in the bar so they can be brought back', () => {
  const bar = clickBar({ ...DEFAULT_SETTINGS, subdivision: 5, subdivisionLevel: 'mute' });
  expect(bar[0]).toEqual({ value: noteValue('quarter', 5), notes: ['accent', 'mute', 'mute', 'mute', 'mute'] });
});
it('describes every note', () => {
  const bar = clickBar({ ...DEFAULT_SETTINGS, subdivision: 2, between: ['accent', 'ghost', 'normal', 'mute'] });
  expect(describeClickBar(bar)).toBe('Bar of 4, in twos: accent accent, normal ghost, normal normal, normal rest');
});
```

In the existing "in threes" test, expect `Bar of 4, in threes: accent ghost ghost, normal ghost ghost, rest ghost ghost, ghost ghost ghost`. In `note-label.spec.tsx`, the muted case becomes "names the chosen subdivision when those clicks are off" and expects `/4\/4\s*quintuplets$/`.

Add to `ClickStaff.spec.tsx`: `view({ subdivision: 2 })` has 8 `[data-paren]` (four ghosts), and `view({ subdivision: 2, subdivisionLevel: 'mute' })` has 4 `[data-rest]`.

- [ ] **Step 2:** Run. Expected: FAIL on those cases.
- [ ] **Step 3: Implement.** Levels come from `noteLevel`. Every ghost is drawn the same, on or between beats: head at 0.8 size, brackets 9.5 units left and 10 units right of the notehead centre, 13 px type. Remove the `small` prop. The label uses `noteName(beatUnit, subdivision)`.
- [ ] **Step 4:** Run the studio-web tests and types. Expected: PASS.
- [ ] **Step 5:** Commit `feat(studio-web): draw the loudness of every click`

---

### Task 4: Sizes, and A or B

**Files:**
- Create: `src/metronome/click-layout.ts`
- Test: `src/metronome/click-layout.spec.ts`

**Interfaces — Produces:**

```ts
export const MIN_NOTE_PX = 32;
export interface Box { width: number; height: number }
export interface ClickGeometry {
  beatsPerLine: number; scale: number;             // CSS px per drawing unit
  slot: number; beatPad: number; beatWidth: number; margin: number; // drawing units
  beamY: number; noteY: number; height: number;    // drawing units
  notePx: number;                                  // slot * scale
}
export interface BarShape { beats: number; notes: number; tuplet: boolean }
export function layoutBar(shape: BarShape, box: Box): ClickGeometry;
export function clickMode(shape: BarShape, box: Box): 'notes' | 'beats'; // A | B
export function splitOpen(box: Box): { side: boolean; bar: Box; beat: Box };
export function layoutOpenBeat(shape: Omit<BarShape, 'beats'>, box: Box): ClickGeometry;
```

Rules:
- `layoutBar` is today's geometry from `ClickStaff.tsx`, moved here, with the accent band always 14.
- `clickMode` compares `Math.round(notePx)` with `MIN_NOTE_PX` (4/4 eighths at 360×640 come out at 31.9). It returns `'notes'` for an unmeasured box (0×0), so nothing flashes before the first measurement.
- `splitOpen`: side by side when width ≥ 600 and height < 180, two halves with a 16 px gap. Otherwise stacked with an 8 px gap: the beat gets `max(88, 60 % of the height)` and the bar gets the rest.
- `layoutOpenBeat`: margin 4, beat padding 5; `scale = min(1.9, box.height / height)`; `notePx = min(80, (box.width − 18 × scale) / notes)`; `slot = notePx / scale`.

- [ ] **Step 1: Write the failing tests**

```ts
const boxes = { '390x844': [353, 228], '412x800': [372, 204], '360x640': [324, 135], '844x390': [780, 84], '1180x820': [1116, 287] } as const;
const bars = { eighths: [4, 2, false], sixteenths: [4, 4, false], quintuplets: [4, 5, true], 'eight in fives': [8, 5, true] } as const;

it.each([
  ['eighths', 'AAAAA'],
  ['sixteenths', 'AABBA'],
  ['quintuplets', 'BBBBA'],
  ['eight in fives', 'BBBBA'],
] as const)('%s: A or B on each screen', (name, expected) => {
  const [beats, notes, tuplet] = bars[name];
  const got = Object.values(boxes).map(([width, height]) =>
    clickMode({ beats, notes, tuplet }, { width, height }) === 'notes' ? 'A' : 'B');
  expect(got.join('')).toBe(expected);
});

it('is direct until measured', () =>
  expect(clickMode({ beats: 8, notes: 5, tuplet: true }, { width: 0, height: 0 })).toBe('notes'));

it.each([[324, 158], [353, 137], [372, 122], [382, 84], [346, 54]])('an open beat has 48 px notes in %i×%i', (width, height) => {
  const g = layoutOpenBeat({ notes: 6, tuplet: true }, { width, height });
  expect(g.notePx).toBeGreaterThanOrEqual(48);
  expect(g.height * g.scale).toBeLessThanOrEqual(height + 0.01);
  expect((g.beatWidth + 2 * g.margin) * g.scale).toBeLessThanOrEqual(width + 0.01);
});

it('stacks upright and sits side by side in a sideways phone', () => {
  expect(splitOpen({ width: 353, height: 228 })).toMatchObject({ side: false, beat: { width: 353 } });
  expect(splitOpen({ width: 324, height: 135 }).beat.height).toBe(88);
  expect(splitOpen({ width: 780, height: 84 })).toEqual({ side: true, bar: { width: 382, height: 84 }, beat: { width: 382, height: 84 } });
});
```

- [ ] **Step 2:** Run `npx vitest run src/metronome/click-layout.spec.ts`. Expected: FAIL, module missing.
- [ ] **Step 3: Implement** with `fitStaff` from `../ladder/staff/fit`.
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5:** Commit `feat(studio-web): click staff sizes and tap mode`

---

### Task 5: Tap a note (mode A)

**Files:**
- Create: `src/metronome/ClickNotes.tsx`, `src/metronome/ClickHits.tsx`
- Modify: `src/metronome/ClickStaff.tsx`, `click-staff.css`, `MetronomeScreen.tsx`, `SettingsSheet.tsx`
- Delete **(planner)**: `src/metronome/AccentEditor.tsx`, `accent-editor.css`
- Test: `ClickStaff.spec.tsx`, `MetronomeScreen.spec.tsx`, `SettingsSheet.spec.tsx` **(planner)**; `note-tap.spec.tsx` (new)

**Interfaces:**
- Consumes: `cycleNote`, `withMeter` (Task 1); `clickBar` (Task 3); `layoutBar`, `ClickGeometry` (Task 4)
- Produces:
  - `ClickLine({ beats, geometry, live, start, end, children })`: `beats: ClickBeat[]`, `live: { index: number; downbeat: boolean } | null`, `start`/`end: boolean` draw the barlines, `children` are overlaid
  - `ClickHits({ items, tabStop, onTabStop })`: `items: { key: string; label: string; left: number; width: number; expanded?: boolean; onPress: () => void }[]` in CSS px, `tabStop: string`, `onTabStop: (key: string) => void`
  - `ClickStaff` gains the required prop `onCycle: (beat: number, sub: number) => void`

Button names: `Beat 2, note 3: ghost`. Without subdivision: `Beat 2: ghost`. The first and last note of a beat also own its padding, so there are no dead gaps.

- [ ] **Step 1 (planner): Change existing tests.** Pass `onCycle` in `ClickStaff.spec.tsx`. "Cycles a beat accent in the meter sheet" now taps `Beat 2: normal` on the screen without opening the sheet. In `SettingsSheet.spec.tsx`, the Mute click expects `{ subdivisionLevel: 'mute', between: null }`.
- [ ] **Step 2: Write the failing tests** in `note-tap.spec.tsx`. `setup(last)` renders `MetronomeScreen` as Task 2 does; `press(name)` clicks the button with that name.

```tsx
it('moves the accent through a beat of sixteenths', async () => {
  await setup({ subdivision: 4 });
  press('Beat 1, note 2: ghost');
  press('Beat 1, note 2: mute');
  expect(note('Beat 1, note 2: accent')).toBeTruthy();
  expect(note('Beat 1, note 3: ghost')).toBeTruthy();
});
it('mutes a note and brings it back', async () => {
  await setup({});
  press('Beat 2: normal'); press('Beat 2: ghost'); press('Beat 2: mute');
  expect(note('Beat 2: accent')).toBeTruthy();
});
it('sends the change to the running click', async () => {
  const { engine } = await setup({ subdivision: 2 });
  await play(); press('Beat 1, note 2: ghost');
  expect(engine.update.mock.lastCall![0].between).toEqual(['mute', 'ghost', 'ghost', 'ghost']);
  expect(engine.stop).not.toHaveBeenCalled();
});
it('stays silent while muted, and plays the edit after', async () => {
  const { engine } = await setup({ subdivision: 2 });
  await play(); press('Mute click'); press('Beat 1, note 2: ghost');
  expect(engine.update.mock.lastCall![0]).toMatchObject({ between: null, subdivisionLevel: 'mute' });
  press('Mute click');
  expect(engine.update.mock.lastCall![0].between).toEqual(['mute', 'ghost', 'ghost', 'ghost']);
});
it('a full round leaves a loaded preset unedited', async () => {
  // load preset "P" with subdivision 2; one press on Beat 1, note 2 shows "P (edited)"; three more show "P"
});
it('is one tab stop: arrows move, Space is left to Play', async () => {
  await setup({ subdivision: 2 });
  const first = note('Beat 1, note 1: accent');
  first.focus();
  fireEvent.keyDown(first, { key: 'ArrowRight' });
  expect(document.activeElement).toBe(note('Beat 1, note 2: ghost'));
  expect(staffButtons().filter((b) => b.tabIndex === 0)).toHaveLength(1);
  expect(fireEvent.keyUp(first, { key: ' ' })).toBe(false); // default prevented: no click
});
```

In `SettingsSheet.spec.tsx` **(planner)**: with a mixed `between`, no radio in "Subdivision clicks" is checked; the sheet shows the constraint's copy and has no `Beat n` buttons; "More beats" on a mixed pattern passes a `between` one beat longer. In `ClickStaff.spec.tsx` **(planner)**: with a measured box (stub `ResizeObserver` to report `contentRect` 353×228), the SVG `viewBox` is the same with and without any accent.

- [ ] **Step 3:** Run. Expected: FAIL, no such buttons.
- [ ] **Step 4: Implement.**
  - Move the drawing out of `ClickStaff.tsx` unchanged; keep `Beat` memoised. Replace the inline geometry with `layoutBar`.
  - The staff root becomes `role="group"` with the same label: an image can't hold buttons. The SVG stays `aria-hidden`.
  - The buttons fill the line's height, transparent, with `touch-action: manipulation`. Pressed: `--amber-fill`. Focus: the app's outline, inset by 3 px.
  - `MetronomeScreen`: `onCycle={(beat, sub) => m.setSettings((s) => cycleNote(s, beat, sub))}`.
  - `SettingsSheet`: the Accents section keeps its heading and "Click on 2 and 4", with the copy where the boxes were. Meter changes use `withMeter`. "Subdivision clicks" also sends `between: null`, and none is checked while `between` is set.
- [ ] **Step 5:** Run all studio-web tests, types and lint. Expected: PASS.
- [ ] **Step 6:** Commit `feat(studio-web): tap a note to set its loudness`

---

### Task 6: Open a beat (mode B)

**Builder:** the planner. It needs judging against live renders.

**Files:**
- Modify: `src/metronome/ClickStaff.tsx`, `click-staff.css`
- Test: `src/metronome/open-beat.spec.tsx` (new)

**Interfaces — Consumes:** `clickMode`, `splitOpen`, `layoutOpenBeat` (Task 4); `ClickLine`, `ClickHits` (Task 5).

Rules:
- The mode comes from the box measured while no beat is open, and is **fixed while one is open**: hiding rows makes the staff taller, which must not flip it to A.
- A width change (rotation) closes the open beat and measures again. A height change alone keeps it open.
- A change of beat count or subdivision closes it, whether from the sheet or a preset.
- Beat buttons are named `Beat 3`, with `aria-expanded`. Note names are as in Task 5. The open beat's notes are their own tab stop.
- `data-open="true"` on the staff root while open. In portrait with `max-height: 760px`, `.click-screen:has(.click-staff[data-open='true'])` hides the preset and trainer rows.

- [ ] **Step 1: Write the failing tests.** Stub `ResizeObserver` with one whose `resize(width, height)` calls back with that `contentRect`. Use 8/4 quintuplets.

```tsx
it('opens a beat, sets a note, and closes it', () => {
  resize(372, 204);
  expect(noteButtons()).toHaveLength(0);
  press('Beat 3');
  expect(noteButtons()).toHaveLength(5);
  expect(button('Beat 3').getAttribute('aria-expanded')).toBe('true');
  press('Beat 3, note 2: ghost');
  expect(onCycle).toHaveBeenCalledWith(2, 1);
  press('Beat 3');
  expect(noteButtons()).toHaveLength(0);
});
it('opens another beat instead', () => { /* press Beat 3 then Beat 5: only Beat 5 is expanded */ });
it('stays open when the staff grows taller', () => {
  // 4/4 sixteenths: 324×135 is B, 324×264 on its own would be A
  resize(324, 135); press('Beat 1'); resize(324, 264);
  expect(button('Beat 1').getAttribute('aria-expanded')).toBe('true');
});
it('closes on rotation', () => { resize(324, 135); press('Beat 1'); resize(780, 84); expect(noteButtons()).toHaveLength(0); });
it('closes when a shorter bar arrives', () => { /* open Beat 8, rerender with 4/4 quintuplets: no throw, nothing expanded */ });
it('lights the open beat in both places', () => { /* livePulse 2 with Beat 3 open: two .staff-live; livePulse 3: one */ });
```

- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.** The open beat in the bar gets an `--amber-fill` column and an `--amber` underline, so it differs from the live beat's top edge.
- [ ] **Step 4:** Run all studio-web tests and types. Expected: PASS.
- [ ] **Step 5:** Commit `feat(studio-web): open a beat when its notes are too small to tap`

---

### Task 7: See it, tune it, write it down

**Builder:** the planner.

**Files:** Modify `apps/studio-web/DESIGN.md`; `click-staff.css` and constants only if the checks call for it.

- [ ] **Step 1: Look.** Capture every bar and screen in the spec's table in a real browser, playing. Add 16/4 sextuplets, 7/8, and 12/8 with a dotted-quarter pulse. For B, capture both closed and open. Expected: nothing clipped or overlapping, the mode from the table, no horizontal scroll, open notes at least 48 px wide.
- [ ] **Step 2: Measure taps.** In A, click the centre of every note at 390×844 and 412×800 in 4/4 sixteenths. Expected: 16 of 16 change the intended note.
- [ ] **Step 3: Compare Drill.** Capture one exercise before and after at 390×844. Expected: identical.
- [ ] **Step 4: Update `DESIGN.md`.** Click staff: tapped, the A and B rule, brackets on every ghost, no longer "Read, never pressed". Remove Accent editor. By the 48 px rule, note the exception: "notes on the Click staff, 32 px wide and the height of the line".
- [ ] **Step 5: Full checks.** Tests for core-metronome, core-ladder, storage and studio-web, plus types and lint. Expected: PASS.
- [ ] **Step 6:** Commit `docs(studio-web): tapping notes on Click`
- [ ] **Step 7 (user):** on the phone on its stand, sticks in one hand, move an accent through a paradiddle. If taps hit the neighbour, raise `MIN_NOTE_PX`; from 35 up, 4/4 sixteenths move to B at 412×800 (they are 33.5 px there).
