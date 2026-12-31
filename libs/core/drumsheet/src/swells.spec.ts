import { expect, it } from 'vitest';
import {
  activeMarks,
  lastMark,
  setSwell,
  swellsOf,
  withMarks,
  type SheetMark,
  type Swell,
} from './index';

const up: Swell = { from: 1, to: 3, way: 'louder' };
const down: Swell = { from: 3, to: 4, way: 'softer' };
function barAt(t: number): [number, number] {
  const from = Math.floor(t / 2) * 2;
  return [from, from + 2];
}
function step(at: number, old: Swell | null, next: Swell | null): SheetMark[] {
  return setSwell(old, next, barAt).map((mark, i) => ({ ...mark, at, id: at + '-' + i, base: '' }));
}
function undone(marks: SheetMark[]): SheetMark[] {
  return marks.map(({ id, bar, at }) => ({
    id: 'u' + id,
    bar,
    at: at + 1,
    base: '',
    say: 'undo',
    of: id,
  }));
}

it('places a wedge across a bar line and moves it in one step, clearing its old range first', () => {
  const moved = { ...up, from: 4, to: 5 };
  const copy = structuredClone({ up, moved });
  expect(setSwell(null, up, barAt)).toStrictEqual([
    { say: 'swell', bar: [0, 2], t: 1, to: 3, way: 'louder' },
  ]);
  expect(setSwell(up, moved, barAt)).toStrictEqual([
    { say: 'swell', bar: [0, 2], t: 1, to: 3, way: 'none' },
    { say: 'swell', bar: [4, 6], t: 4, to: 5, way: 'louder' },
  ]);
  expect({ up, moved }).toStrictEqual(copy);
  expect(setSwell(null, null, barAt)).toEqual([]);
});

it('turns, moves and removes a wedge, each reversible even with the same time and repeated deliveries', () => {
  const original = step(1, null, up);
  expect(swellsOf([...original, ...undone(original)])).toEqual([]);
  for (const next of [down, { ...up, way: 'softer' as const }, { ...up, to: 4 }, null]) {
    const edit = step(2, up, next);
    const marks = [...edit].reverse().concat(original, edit);
    const copy = structuredClone(marks);
    expect(swellsOf(marks)).toEqual(next ? [next] : []);
    expect(lastMark(marks)).toEqual(edit.at(-1));
    const back = [...marks, ...undone(edit)];
    expect(swellsOf(back)).toEqual([up]);
    expect(activeMarks(back)).toEqual(original);
    expect(marks).toStrictEqual(copy);
  }
});

it('sorts by start, allows touching or 50 ms of overlap, and drops a covered wedge in full', () => {
  for (const from of [3, 2.99, 2.95, 2.949]) {
    const other = { ...down, from };
    expect(swellsOf([...step(1, null, other), ...step(2, null, up)])).toEqual(
      from < 2.95 ? [up] : [up, other],
    );
  }
  const edge = { ...up, to: 1.05 };
  expect(swellsOf([...step(1, null, edge), ...step(2, null, up)])).toEqual([edge, up]);
});

it('takes back a wedge that replaced two touching wedges and restores both', () => {
  const first = [...step(1, null, up), ...step(2, null, down)];
  const cover = { from: 2.5, to: 3.5, way: 'louder' } as const;
  const replace = step(3, null, cover);
  expect(swellsOf([...first, ...replace])).toEqual([cover]);
  expect(swellsOf([...first, ...replace, ...undone(replace)])).toEqual([up, down]);
  expect(swellsOf([...first, ...step(3, cover, null)])).toEqual([]);
});

it('resets only wedges starting in the draft bar, including early starts, and undoes that draft', () => {
  const early = { ...down, from: 1.98, to: 2.5 };
  const before = [...step(1, null, up), ...step(2, null, early)];
  const draft: SheetMark = { say: 'draft', at: 3, id: 'd', bar: [2, 4], base: '' };
  expect(swellsOf(before)).toEqual([early]);
  expect(swellsOf([...before, draft])).toEqual([up]);
  expect(swellsOf([...before, draft, ...undone([draft])])).toEqual([early]);
  expect(swellsOf([...before, { ...draft, bar: [0, 2] }])).toEqual([early]);
  expect(swellsOf([...before, { ...draft, bar: [0, 6] }, ...step(4, null, down)])).toEqual([down]);
});

it('keeps whole-kit wedges independent of hits, removed notes and approved bars', () => {
  const base = { base: '', bar: barAt(1), at: 2 };
  const wedge = step(1, null, up);
  const marks: SheetMark[] = [
    ...wedge,
    { ...base, id: 'n', say: 'not', t: 1, kind: 'kick' },
    { ...base, id: 'r', say: 'right', notes: [] },
  ];
  expect(withMarks([], wedge)).toEqual([]);
  expect(withMarks([[1, 'kick', 1, 1]], marks)).toEqual([]);
  expect(swellsOf(marks)).toEqual([up]);
});
