import { describe, expect, it } from 'vitest';
import type { FillSection } from './FillSections';
import {
  BOUNCE_GUARD_MS,
  CHOICE_WAIT_MS,
  loopName,
  loopRunFits,
  reduceSectionChoice,
  sectionInLoop,
  sectionPartlyInLoop,
  shouldOfferUndo,
  type ChoiceState,
  type LoopSnapshot,
} from './section-choice';

const rows: FillSection[] = [
  { id: 'found-1', title: 'Intro', start: 0, end: 14, own: false },
  { id: 'found-2', title: 'Verse 1', start: 14, end: 38, own: false },
  { id: 'found-3', title: 'Pre-chorus 1', start: 38, end: 50, own: false },
  { id: 'own-1', title: 'Hard fill', start: 45, end: 50, own: true },
  { id: 'found-4', title: 'Chorus 1', start: 50, end: 74, own: false },
  { id: 'found-5', title: 'Verse 2', start: 74, end: 98, own: false },
  { id: 'found-6', title: 'Solo', start: 98, end: 130, own: false },
];

const byId = (id: string) => rows.find((r) => r.id === id)!;

function tap(
  state: ChoiceState | null,
  id: string,
  opts: {
    now?: number;
    byKey?: boolean;
    extend?: boolean;
    currentLoop?: LoopSnapshot | null;
    playhead?: number;
    list?: FillSection[];
  } = {},
) {
  return reduceSectionChoice(state, {
    type: 'tap',
    row: (opts.list ?? rows).find((r) => r.id === id)!,
    now: opts.now ?? 1000,
    byKey: opts.byKey ?? false,
    extend: opts.extend ?? false,
    currentLoop: opts.currentLoop ?? null,
    rows: opts.list ?? rows,
    playhead: opts.playhead ?? 0,
  });
}

describe('section-choice reducer (Test 1: tap table with found and own sections)', () => {
  it('first tap loops that section and jumps to its start', () => {
    const res = tap(null, 'found-2', { now: 1000, playhead: 5 });
    expect(res.effect).toEqual({ kind: 'loop', start: 14, end: 38, seek: 14, isExtend: false });
    expect(res.choice?.single).toBe(true);
    expect(res.choice?.first.id).toBe('found-2');
    expect(res.choice?.lastId).toBe('found-2');
    expect(res.announcement).toBe('Verse 1, looping. Choose another section to loop up to it.');
    expect(res.undo).toBeNull();
  });

  it('second tap on a later section extends the loop and does not seek if playhead is inside', () => {
    const r1 = tap(null, 'found-2', { now: 1000, playhead: 5 });
    const r2 = tap(r1.choice, 'found-4', {
      now: 1500,
      currentLoop: { start: 14, end: 38, on: true },
      playhead: 20,
    });
    expect(r2.effect).toEqual({ kind: 'loop', start: 14, end: 74, seek: null, isExtend: true });
    expect(r2.choice?.single).toBe(false);
    expect(r2.announcement).toBe('Verse 1 to Chorus 1, looping');
  });

  it('second tap on an earlier section extends backwards and seeks only if playhead is outside', () => {
    const r1 = tap(null, 'found-4', { now: 1000, playhead: 5 });
    const inside = tap(r1.choice, 'found-2', {
      now: 1500,
      currentLoop: { start: 50, end: 74, on: true },
      playhead: 55,
    });
    expect(inside.effect).toEqual({ kind: 'loop', start: 14, end: 74, seek: null, isExtend: true });

    const outside = tap(r1.choice, 'found-2', {
      now: 1500,
      currentLoop: { start: 50, end: 74, on: true },
      playhead: 5,
    });
    expect(outside.effect).toEqual({ kind: 'loop', start: 14, end: 74, seek: 14, isExtend: true });
  });

  it('mixes found and own sections when extending', () => {
    const r1 = tap(null, 'own-1', { now: 1000, playhead: 0 });
    expect(r1.effect).toEqual({ kind: 'loop', start: 45, end: 50, seek: 45, isExtend: false });
    const r2 = tap(r1.choice, 'found-4', {
      now: 1500,
      currentLoop: { start: 45, end: 50, on: true },
      playhead: 46,
    });
    expect(r2.effect).toEqual({ kind: 'loop', start: 45, end: 74, seek: null, isExtend: true });
    expect(r2.announcement).toBe('Hard fill to Chorus 1, looping');
  });

  it('third tap after a run starts again on outside, inside, or the first section, jumping to its start and keeping pre-choice Undo', () => {
    const initial: LoopSnapshot = { start: 5, end: 30, on: true };
    const r1 = tap(null, 'found-2', { now: 1000, currentLoop: initial, playhead: 10 });
    const r2 = tap(r1.choice, 'found-4', {
      now: 1500,
      currentLoop: { start: 14, end: 38, on: true },
      playhead: 20,
    });
    const runLoop: LoopSnapshot = { start: 14, end: 74, on: true };

    // Outside the run (Solo)
    const r3Out = tap(r2.choice, 'found-6', { now: 2000, currentLoop: runLoop, playhead: 25 });
    expect(r3Out.effect).toEqual({ kind: 'loop', start: 98, end: 130, seek: 98, isExtend: false });
    expect(r3Out.choice?.single).toBe(true);
    expect(r3Out.choice?.first.id).toBe('found-6');
    expect(r3Out.choice?.was).toEqual(initial);
    expect(r3Out.announcement).toBe('Solo, looping. Choose another section to loop up to it.');

    // Inside the run (Pre-chorus 1)
    const r3In = tap(r2.choice, 'found-3', { now: 2000, currentLoop: runLoop, playhead: 25 });
    expect(r3In.effect).toEqual({ kind: 'loop', start: 38, end: 50, seek: 38, isExtend: false });
    expect(r3In.choice?.single).toBe(true);
    expect(r3In.choice?.first.id).toBe('found-3');
    expect(r3In.choice?.was).toEqual(initial);

    // First one again (Verse 1)
    const r3First = tap(r2.choice, 'found-2', { now: 2000, currentLoop: runLoop, playhead: 25 });
    expect(r3First.effect).toEqual({ kind: 'loop', start: 14, end: 38, seek: 14, isExtend: false });
    expect(r3First.choice?.single).toBe(true);
    expect(r3First.choice?.first.id).toBe('found-2');
    expect(r3First.choice?.was).toEqual(initial);

    // Fourth tap extends from the new first one
    const r4 = tap(r3First.choice, 'found-5', {
      now: 2500,
      currentLoop: { start: 14, end: 38, on: true },
      playhead: 20,
    });
    expect(r4.effect).toEqual({ kind: 'loop', start: 14, end: 98, seek: null, isExtend: true });
    expect(r4.choice?.single).toBe(false);
    expect(r4.choice?.was).toEqual(initial);
  });

  it('A3: third tap on the end section of a run restarts after the double-tap guard, while a true double tap stays inert', () => {
    const r1 = tap(null, 'found-2', { now: 1000, playhead: 0 });
    const r2 = tap(r1.choice, 'found-5', {
      now: 1500,
      currentLoop: { start: 14, end: 38, on: true },
      playhead: 20,
    });
    expect(r2.effect).toEqual({ kind: 'loop', start: 14, end: 98, seek: null, isExtend: true });

    // True double tap within 300 ms stays without effect.
    const dbl = tap(r2.choice, 'found-5', {
      now: 1500 + BOUNCE_GUARD_MS - 50,
      currentLoop: { start: 14, end: 98, on: true },
      playhead: 25,
    });
    expect(dbl.effect).toEqual({ kind: 'none' });
    expect(dbl.choice?.single).toBe(false);
    expect(dbl.announcement).toBeNull();

    // Deliberate third tap (>= 400 ms later) on the same end section restarts with only that section.
    const r3 = tap(dbl.choice, 'found-5', {
      now: 1900,
      currentLoop: { start: 14, end: 98, on: true },
      playhead: 25,
    });
    expect(r3.effect).toEqual({ kind: 'loop', start: 74, end: 98, seek: 74, isExtend: false });
    expect(r3.choice?.single).toBe(true);
    expect(r3.choice?.first.id).toBe('found-5');
    expect(r3.announcement).toBe('Verse 2, looping. Choose another section to loop up to it.');

    // Keyboard third tap on the end section also restarts immediately.
    const r3Key = tap(r2.choice, 'found-5', {
      now: 1550,
      byKey: true,
      currentLoop: { start: 14, end: 98, on: true },
      playhead: 25,
    });
    expect(r3Key.effect).toEqual({ kind: 'loop', start: 74, end: 98, seek: 74, isExtend: false });
    expect(r3Key.choice?.single).toBe(true);
  });

  it('A9: nested sections span from the earlier-starting start to the later-starting end in either tap order', () => {
    const nested: FillSection[] = [
      { id: 'own-outer', title: 'Outer', start: 0, end: 30, own: true },
      { id: 'found-inner', title: 'Inner', start: 10, end: 18, own: false },
    ];
    // Outer then Inner -> 0..18
    const a1 = tap(null, 'own-outer', { now: 1000, list: nested, playhead: 0 });
    const a2 = tap(a1.choice, 'found-inner', {
      now: 1500,
      list: nested,
      currentLoop: { start: 0, end: 30, on: true },
      playhead: 5,
    });
    expect(a2.effect).toEqual({ kind: 'loop', start: 0, end: 18, seek: null, isExtend: true });

    // Inner then Outer -> 0..18
    const b1 = tap(null, 'found-inner', { now: 1000, list: nested, playhead: 0 });
    const b2 = tap(b1.choice, 'own-outer', {
      now: 1500,
      list: nested,
      currentLoop: { start: 10, end: 18, on: true },
      playhead: 12,
    });
    expect(b2.effect).toEqual({ kind: 'loop', start: 0, end: 18, seek: null, isExtend: true });
  });

  it('tapping the same section twice in a row makes no change and does not jump', () => {
    const r1 = tap(null, 'found-2', { now: 1000, playhead: 0 });
    const r2 = tap(r1.choice, 'found-2', {
      now: 1400,
      currentLoop: { start: 14, end: 38, on: true },
      playhead: 22,
    });
    expect(r2.effect).toEqual({ kind: 'none' });
    expect(r2.choice?.single).toBe(true);
    expect(r2.choice?.tapAt).toBe(1400);
  });

  it('ignores a tap on a different section within 300 ms of the first tap (bounce guard), but not for keyboard', () => {
    const r1 = tap(null, 'found-2', { now: 1000, playhead: 0 });
    const bounced = tap(r1.choice, 'found-3', {
      now: 1000 + BOUNCE_GUARD_MS - 1,
      currentLoop: { start: 14, end: 38, on: true },
      playhead: 15,
    });
    expect(bounced.effect).toEqual({ kind: 'none' });
    expect(bounced.choice).toBe(r1.choice);

    const byKeyboard = tap(r1.choice, 'found-3', {
      now: 1000 + 50,
      byKey: true,
      currentLoop: { start: 14, end: 38, on: true },
      playhead: 15,
    });
    expect(byKeyboard.effect).toEqual({ kind: 'loop', start: 14, end: 50, seek: null, isExtend: true });
  });

  it('first tap on the section that already loops as a single section keeps it looping without jumping', () => {
    const res = tap(null, 'found-2', {
      now: 1000,
      currentLoop: { start: 14, end: 38, on: true },
      playhead: 25,
    });
    expect(res.effect).toEqual({ kind: 'loop', start: 14, end: 38, seek: null, isExtend: false });
    expect(res.choice?.single).toBe(true);
    expect(res.choice?.first.id).toBe('found-2');
    expect(res.announcement).toBe('Verse 1, looping. Choose another section to loop up to it.');
  });

  it('first tap on a section inside a longer loop loops only that section and jumps to its start', () => {
    const res = tap(null, 'found-3', {
      now: 1000,
      currentLoop: { start: 14, end: 74, on: true },
      playhead: 42,
    });
    expect(res.effect).toEqual({ kind: 'loop', start: 38, end: 50, seek: 38, isExtend: false });
    expect(res.choice?.single).toBe(true);
    expect(res.choice?.was).toEqual({ start: 14, end: 74, on: true });
  });

  it('Shift+click / Shift+Enter extends the running loop at once without a first tap', () => {
    const res = tap(null, 'found-5', {
      now: 1000,
      extend: true,
      currentLoop: { start: 14, end: 38, on: true },
      playhead: 20,
    });
    expect(res.effect).toEqual({ kind: 'loop', start: 14, end: 98, seek: null, isExtend: true });
    expect(res.choice?.single).toBe(false);
    expect(res.announcement).toBe('Verse 1 to Verse 2, looping');
  });
});

describe('loopName, sectionInLoop, sectionPartlyInLoop, loopRunFits (Test 9)', () => {
  it('names a single section, a run, and returns null when off a border', () => {
    expect(loopName({ start: 14, end: 38 }, rows)).toEqual({ one: true, text: 'Verse 1' });
    expect(loopName({ start: 14, end: 74 }, rows)).toEqual({ one: false, text: 'Verse 1 to Chorus 1' });
    expect(loopName({ start: 15, end: 74 }, rows)).toBeNull();
    expect(loopName({ start: 14, end: 70 }, rows)).toBeNull();
    expect(loopName(null, rows)).toBeNull();
  });

  it('prefers found sections over own ones when borders match', () => {
    // Pre-chorus 1 ends at 50 (found), Hard fill also ends at 50 (own).
    expect(loopName({ start: 14, end: 50 }, rows)).toEqual({ one: false, text: 'Verse 1 to Pre-chorus 1' });
  });

  it('identifies sections fully inside and partly inside a loop, including after section corrections', () => {
    const run = { start: 14, end: 74 };
    expect(sectionInLoop(run, true, byId('found-2'))).toBe(true);
    expect(sectionInLoop(run, true, byId('found-3'))).toBe(true);
    expect(sectionInLoop(run, true, byId('own-1'))).toBe(true);
    expect(sectionInLoop(run, true, byId('found-4'))).toBe(true);
    expect(sectionInLoop(run, true, byId('found-1'))).toBe(false);
    expect(sectionPartlyInLoop(run, true, byId('found-1'))).toBe(false);

    // Sections corrected under a saved loop: Verse 1 now starts at 10 instead of 14.
    const corrected: FillSection[] = rows.map((r) => (r.id === 'found-2' ? { ...r, start: 10 } : r));
    expect(loopName(run, corrected)).toBeNull();
    expect(sectionInLoop(run, true, corrected[1])).toBe(false);
    expect(sectionPartlyInLoop(run, true, corrected[1])).toBe(true);
    expect(sectionInLoop(run, true, corrected[2])).toBe(true);
  });

  it('checks whether a run name fits beside the longest section name', () => {
    expect(loopRunFits('Verse 1 to Chorus 1', rows, 844, 9.6, true)).toBe(true);
    expect(loopRunFits('Very Long Section Name One to Very Long Section Name Two', rows, 600, 9.6, true)).toBe(false);
  });
});

describe('Undo on ending a choice (Test 10)', () => {
  it('offers Undo when a run or hand-made loop was replaced, including after start again', () => {
    const initial: LoopSnapshot = { start: 14, end: 74, on: true };
    const r1 = tap(null, 'found-5', { now: 1000, currentLoop: initial, playhead: 20 });
    const r2 = tap(r1.choice, 'found-6', { now: 1500, currentLoop: { start: 74, end: 98, on: true }, playhead: 80 });
    const r3 = tap(r2.choice, 'found-1', { now: 2000, currentLoop: { start: 74, end: 130, on: true }, playhead: 80 });
    const ended = reduceSectionChoice(r3.choice, {
      type: 'end',
      currentLoop: { start: 0, end: 14 },
      rows,
    });
    expect(ended.choice).toBeNull();
    expect(ended.undo).toEqual({ text: 'Loop replaced.', was: initial });
  });

  it('does not offer Undo when replacing a single section or when ending on the same loop', () => {
    const single: LoopSnapshot = { start: 14, end: 38, on: true };
    expect(shouldOfferUndo(single, { start: 50, end: 74 }, rows)).toBe(false);

    const run: LoopSnapshot = { start: 14, end: 74, on: true };
    expect(shouldOfferUndo(run, { start: 14, end: 74 }, rows)).toBe(false);
  });

  it('A4: starting without a loop never offers Undo for an intermediate run created during the choice', () => {
    const r1 = tap(null, 'found-2', { now: 1000, currentLoop: null, playhead: 0 });
    const r2 = tap(r1.choice, 'found-4', {
      now: 1500,
      currentLoop: { start: 14, end: 38, on: true },
      playhead: 20,
    });
    const r3 = tap(r2.choice, 'found-6', {
      now: 2000,
      currentLoop: { start: 14, end: 74, on: true },
      playhead: 25,
    });
    expect(r3.choice?.was).toBeNull();
    const ended = reduceSectionChoice(r3.choice, {
      type: 'end',
      currentLoop: { start: 98, end: 130 },
      rows,
    });
    expect(ended.undo).toBeNull();
  });

  it('exports the 4 second wait constant', () => {
    expect(CHOICE_WAIT_MS).toBe(4000);
  });
});
