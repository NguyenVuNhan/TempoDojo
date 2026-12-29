import { describe, expect, it } from 'vitest';
import { familyOf, lastMark, MERGE_WINDOW_SEC, withMarks } from './marks';
import type { Hit, SheetMark } from './types';

function mark(
  id: string,
  at: number,
  bar: [number, number],
  body:
    | { say: 'is'; t: number; kind: string }
    | { say: 'not'; t: number; kind: string }
    | { say: 'right'; notes: [number, string][] }
    | { say: 'draft' }
    | { say: 'undo'; of: string },
  base = 'run-1',
): SheetMark {
  return { id, at, base, bar, ...body };
}

describe('familyOf', () => {
  it('returns the family for both plain and detailed kinds', () => {
    expect(familyOf('kick')).toBe('kick');
    expect(familyOf('snare')).toBe('snare');
    expect(familyOf('tom.high')).toBe('tom');
    expect(familyOf('hihat.open')).toBe('hihat');
    expect(familyOf('cymbal.ride')).toBe('cymbal');
    expect(familyOf('cowbell.high')).toBe('cowbell');
  });
});

describe('withMarks', () => {
  it('uses the 50 ms merge window from rules.md', () => {
    expect(MERGE_WINDOW_SEC).toBe(0.05);
  });

  it('does not mutate hits or marks', () => {
    const hits: Hit[] = [[1.0, 'snare', 0.8, 0.5]];
    const marks: SheetMark[] = [
      mark('m2', 200, [0, 2], { say: 'is', t: 1.5, kind: 'kick' }),
      mark('m1', 100, [0, 2], { say: 'is', t: 1.0, kind: 'snare' }),
    ];
    const hitsCopy = hits.map((h) => [...h]);
    const marksCopy = marks.map((m) => ({ ...m }));

    const result = withMarks(hits, marks);
    expect(result).toHaveLength(2);
    expect(hits).toEqual(hitsCopy);
    expect(marks).toEqual(marksCopy);
  });

  it('handles is (confirm and add), not, right, and draft marks', () => {
    const hits: Hit[] = [
      [1.0, 'kick', 0.9, 0.95],
      [1.51, 'snare', 0.5, 0.4],
      [2.0, 'hihat', 0.7, 0.8],
      [3.0, 'kick', 0.9, 0.9],
      [3.5, 'snare', 0.8, 0.85],
    ];

    const marks: SheetMark[] = [
      // Confirm unsure snare within 50 ms
      mark('m1', 100, [0, 2], { say: 'is', t: 1.5, kind: 'snare' }),
      // Add missing tom
      mark('m2', 200, [0, 2], { say: 'is', t: 1.75, kind: 'tom' }),
      // Remove hihat at 2.0 (within 50 ms)
      mark('m3', 300, [2, 4], { say: 'not', t: 2.02, kind: 'hihat' }),
      // Mark bar [2, 4] as right with exact notes
      mark('m4', 400, [2, 4], {
        say: 'right',
        notes: [
          [2.0, 'kick'],
          [3.0, 'snare'],
        ],
      }),
    ];

    expect(withMarks(hits, marks)).toEqual([
      { t: 1.0, kind: 'kick', sure: 0.95, said: false },
      { t: 1.51, kind: 'snare', sure: 1, said: true },
      { t: 1.75, kind: 'tom', sure: 1, said: true },
      { t: 2.0, kind: 'kick', sure: 1, said: true },
      { t: 3.0, kind: 'snare', sure: 1, said: true },
    ]);

    // Draft on bar [2, 4] forgets m3 and m4 (whose bar middle is 3.0), keeping bar [0, 2].
    const withBarDraft = withMarks(hits, [...marks, mark('m5', 500, [2, 4], { say: 'draft' })]);
    expect(withBarDraft).toEqual([
      { t: 1.0, kind: 'kick', sure: 0.95, said: false },
      { t: 1.51, kind: 'snare', sure: 1, said: true },
      { t: 1.75, kind: 'tom', sure: 1, said: true },
      { t: 2.0, kind: 'hihat', sure: 0.8, said: false },
      { t: 3.0, kind: 'kick', sure: 0.9, said: false },
      { t: 3.5, kind: 'snare', sure: 0.85, said: false },
    ]);

    // Whole-song draft forgets everything before it, but a later mark still applies.
    const withSongDraft = withMarks(hits, [
      ...marks,
      mark('m5', 500, [0, 10], { say: 'draft' }),
      mark('m6', 600, [0, 2], { say: 'is', t: 0.5, kind: 'cymbal' }),
    ]);
    expect(withSongDraft).toEqual([
      { t: 0.5, kind: 'cymbal', sure: 1, said: true },
      { t: 1.0, kind: 'kick', sure: 0.95, said: false },
      { t: 1.51, kind: 'snare', sure: 0.4, said: false },
      { t: 2.0, kind: 'hihat', sure: 0.8, said: false },
      { t: 3.0, kind: 'kick', sure: 0.9, said: false },
      { t: 3.5, kind: 'snare', sure: 0.85, said: false },
    ]);
  });

  it('resolves undo and undo of undo', () => {
    const hits: Hit[] = [[1.0, 'kick', 0.9, 0.9]];
    const addSnare = mark('m1', 100, [0, 2], { say: 'is', t: 1.5, kind: 'snare' });
    const undoAdd = mark('m2', 200, [0, 2], { say: 'undo', of: 'm1' });
    const undoUndo = mark('m3', 300, [0, 2], { say: 'undo', of: 'm2' });

    expect(withMarks(hits, [addSnare, undoAdd])).toEqual([
      { t: 1.0, kind: 'kick', sure: 0.9, said: false },
    ]);
    expect(withMarks(hits, [addSnare, undoAdd, undoUndo])).toEqual([
      { t: 1.0, kind: 'kick', sure: 0.9, said: false },
      { t: 1.5, kind: 'snare', sure: 1, said: true },
    ]);
  });

  it('gives the same result for two phones in either order, including equal timestamps', () => {
    const hits: Hit[] = [
      [1.0, 'snare', 0.8, 0.8],
      [2.0, 'hihat', 0.7, 0.7],
    ];
    const phoneA = [
      mark('a1', 100, [0, 4], { say: 'not', t: 1.0, kind: 'snare' }),
      mark('a2', 200, [0, 4], { say: 'is', t: 2.0, kind: 'hihat' }),
    ];
    const phoneB = [
      mark('b1', 150, [0, 4], { say: 'is', t: 1.0, kind: 'snare' }),
      mark('b2', 200, [0, 4], { say: 'not', t: 2.0, kind: 'hihat' }),
    ];

    const ab = withMarks(hits, [...phoneA, ...phoneB]);
    const ba = withMarks(hits, [...phoneB, ...phoneA]);
    expect(ab).toEqual(ba);
    // At t=1.0, b1 (at=150) beats a1 (at=100); at t=2.0, b2 (id='b2') beats a2 (id='a2').
    expect(ab).toEqual([{ t: 1.0, kind: 'snare', sure: 1, said: true }]);
  });

  it('keeps finer model details on family-only is, overrides with explicit detail, and removes by family', () => {
    const finerModelHits: Hit[] = [
      [1.0, 'cymbal.ride', 0.8, 0.5],
      [2.0, 'cymbal.ride', 0.8, 0.5],
      [3.0, 'hihat.open', 0.7, 0.9],
      [5.0, 'tom.high', 0.8, 0.9],
    ];
    const oldModelMarks: SheetMark[] = [
      // Person only confirmed 'cymbal' -> keeps 'cymbal.ride' from finer model.
      mark('m1', 100, [0, 4], { say: 'is', t: 1.01, kind: 'cymbal' }, 'run-old'),
      // Person explicitly said 'cymbal.crash' -> person wins over 'cymbal.ride'.
      mark('m2', 200, [0, 4], { say: 'is', t: 2.0, kind: 'cymbal.crash' }, 'run-old'),
      // Person removed family 'hihat' -> removes 'hihat.open'.
      mark('m3', 300, [0, 4], { say: 'not', t: 3.02, kind: 'hihat' }, 'run-old'),
      // Person confirmed bar [4, 6] as right -> stays exactly as confirmed.
      mark('m4', 400, [4, 6], { say: 'right', notes: [[5.0, 'tom']] }, 'run-old'),
    ];

    expect(withMarks(finerModelHits, oldModelMarks)).toEqual([
      { t: 1.0, kind: 'cymbal.ride', sure: 1, said: true },
      { t: 2.0, kind: 'cymbal.crash', sure: 1, said: true },
      { t: 5.0, kind: 'tom', sure: 1, said: true },
    ]);
  });

  it('ignores not marks whose note is gone and adds is marks when no hit exists', () => {
    const hits: Hit[] = [[1.0, 'kick', 0.9, 0.9]];
    const marks: SheetMark[] = [
      mark('m1', 100, [0, 4], { say: 'not', t: 2.5, kind: 'snare' }),
      mark('m2', 200, [0, 4], { say: 'is', t: 3.0, kind: 'snare' }),
    ];

    expect(withMarks(hits, marks)).toEqual([
      { t: 1.0, kind: 'kick', sure: 0.9, said: false },
      { t: 3.0, kind: 'snare', sure: 1, said: true },
    ]);
  });
});

describe('notes played a little before the bar line', () => {
  const hits: Hit[] = [
    [1.98, 'kick', 1, 0.9],
    [2.98, 'snare', 1, 0.9],
    [3.98, 'kick', 1, 0.9],
  ];

  it('belong to the bar after it: calling a bar right replaces its own first note and leaves the next bar alone', () => {
    const right = mark('m1', 100, [2, 4], { say: 'right', notes: [[2.5, 'tom']] });
    expect(withMarks(hits, [right]).map(({ t, kind }) => [t, kind])).toEqual([
      [2.5, 'tom'],
      [3.98, 'kick'],
    ]);
  });

  it('go back to the draft with their own bar', () => {
    const early = mark('m1', 100, [2, 4], { say: 'not', t: 1.98, kind: 'kick' });
    expect(withMarks(hits, [early])).toHaveLength(2);
    expect(withMarks(hits, [early, mark('m2', 200, [0, 2], { say: 'draft' })])).toHaveLength(2);
    expect(withMarks(hits, [early, mark('m2', 200, [2, 4], { say: 'draft' })])).toHaveLength(3);
  });
});

describe('lastMark', () => {
  it('returns the newest mark that has not been undone, stepping back across multiple undos', () => {
    expect(lastMark([])).toBeNull();

    const m1 = mark('m1', 100, [0, 2], { say: 'is', t: 0.5, kind: 'kick' });
    const m2 = mark('m2', 200, [0, 2], { say: 'is', t: 1.0, kind: 'snare' });
    const u2 = mark('u2', 300, [0, 2], { say: 'undo', of: 'm2' });
    const u1 = mark('u1', 400, [0, 2], { say: 'undo', of: 'm1' });
    const redo1 = mark('r1', 500, [0, 2], { say: 'undo', of: 'u1' });
    const d1 = mark('d1', 600, [0, 10], { say: 'draft' });

    expect(lastMark([m2, m1])).toEqual(m2);
    expect(lastMark([m1, m2, u2])).toEqual(m1);
    expect(lastMark([m1, m2, u2, u1])).toBeNull();
    expect(lastMark([m1, m2, u2, u1, redo1])).toEqual(m1);
    expect(lastMark([m1, d1])).toEqual(d1);
    expect(lastMark([m1, d1, mark('ud', 700, [0, 10], { say: 'undo', of: 'd1' })])).toEqual(m1);
  });
});
