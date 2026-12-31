import { describe, expect, it } from 'vitest';
import {
  changesIn,
  repeatIn,
  setSwell,
  swellsOf,
  withMarks,
  type DrumSheet,
  type SheetMark,
  type SheetNote,
  type Sign,
  type Swell,
} from './index';

const base = { base: '', bar: [2, 4] as [number, number] };
function is(at: number, t: number, kind: string, signs?: Sign[], also?: string[]): SheetMark {
  return { ...base, at, id: String(at), say: 'is', t, kind, signs, also };
}
function right(at: number, notes: [number, string][]): SheetMark {
  return { ...base, at, id: String(at), say: 'right', notes };
}

describe('the edge of the merge window', () => {
  // 1.05 - 1 is a hair over 0.05, while 1 + 0.05 is exactly 1.05.
  it('measures the distance as before, so an old correction does not move to another note', () => {
    expect(withMarks([[1.05, 'snare', 1, 1]], [is(1, 1, 'snare')])).toHaveLength(2);
    const not: SheetMark = { ...base, id: 'n', at: 1, say: 'not', t: 1, kind: 'snare' };
    expect(withMarks([[1.05, 'snare', 1, 1]], [not])).toHaveLength(1);
  });

  it('lets wedges overlap by exactly 50 ms, whatever the rounding of their times', () => {
    for (let ms = 1000; ms < 200_000; ms += 777) {
      const from = ms / 1000;
      const to = (ms + 50) / 1000;
      const a = { ...base, id: 'a', at: 1, say: 'swell', t: from - 1, to } as const;
      const b = { ...base, id: 'b', at: 2, say: 'swell', t: from, to: from + 1 } as const;
      expect(
        swellsOf([
          { ...a, way: 'louder' },
          { ...b, way: 'softer' },
        ]),
      ).toHaveLength(2);
    }
  });
});

it('turns and removes a wedge between two notes less than 50 ms apart', () => {
  const short: Swell = { from: 2, to: 2.045, way: 'louder' };
  const step = (at: number, old: Swell | null, next: Swell | null): SheetMark[] =>
    setSwell(old, next, () => [2, 4]).map((m, i) => ({ ...m, at, id: `${at}-${i}`, base: '' }));
  const first = step(1, null, short);
  const turned: Swell = { ...short, way: 'softer' };
  expect(swellsOf([...first, ...step(2, short, turned)])).toEqual([turned]);
  expect(swellsOf([...first, ...step(2, short, null)])).toEqual([]);
});

describe('Bar is right with a note played just outside the bar', () => {
  // The sheet rounds 1.94 to beat 1 of the bar that starts at 2.
  const flam = is(1, 1.94, 'tom.low', ['flam']);

  it('keeps its stroke from an older phone, and later choices still find it', () => {
    const marks = [flam, right(2, [[1.94, 'tom.low']])];
    const note = { t: 1.94, kind: 'tom.low', sure: 1, said: true };
    expect(withMarks([], marks)).toStrictEqual([{ ...note, signs: ['flam'] }]);
    expect(withMarks([], [...marks, is(3, 1.94, 'tom.mid', [])])).toStrictEqual([
      { ...note, kind: 'tom.mid' },
    ]);
  });

  it('keeps the notes in time order, so a later removal still finds its note', () => {
    const remove: SheetMark = { ...base, id: 'n', at: 2, say: 'not', t: 1.98, kind: 'snare' };
    const marks = [right(1, [[1.92, 'kick']]), remove];
    expect(withMarks([[1.95, 'snare', 1, 1]], marks).map(({ kind }) => kind)).toEqual(['kick']);
  });
});

it('keeps the second drum of a note that an older phone approves, but never names a drum twice', () => {
  const toms = is(1, 3, 'tom.mid', ['flam'], ['tom.low']);
  const note = { t: 3, sure: 1, said: true, signs: ['flam'] };
  expect(withMarks([], [toms, right(2, [[3, 'tom.low']])])).toStrictEqual([
    { ...note, kind: 'tom.low', also: ['tom.mid'] },
  ]);
  expect(withMarks([], [toms, right(2, [[3, 'tom.high']])])).toStrictEqual([
    { ...note, kind: 'tom.high' },
  ]);
});

describe('similar bars', () => {
  const note: SheetNote = { t: 0, kind: 'tom.mid', sure: true, also: ['tom.low'], signs: ['flam'] };
  const barWith = (from: number, notes: SheetNote[]) => ({
    number: from,
    from,
    to: from + 2,
    steady: true,
    beats: [{ t: from, places: [{ notes }] }],
  });

  it('gives an added note its strokes, also when only the drum changed in the first bar', () => {
    const sheet: DrumSheet = { unit: 4, bars: [barWith(0, [note]), barWith(2, [])] };
    const before = barWith(0, [{ ...note, kind: 'tom.high', also: undefined }]);
    expect(repeatIn(sheet, [1], changesIn(before, sheet.bars[0])).marks).toStrictEqual([
      { say: 'is', bar: [2, 4], t: 2, kind: 'tom.mid', also: ['tom.low'], signs: ['flam'] },
    ]);
  });

  it('sees the same drums in another order as no change', () => {
    const swapped = { ...note, kind: 'tom.low', also: ['tom.mid'] };
    expect(changesIn(barWith(0, [note]), barWith(0, [swapped]))).toEqual([]);
  });
});
