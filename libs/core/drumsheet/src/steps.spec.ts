import { expect, it } from 'vitest';
import {
  buildSheet,
  changeAgain,
  putBack,
  sharedSteps,
  withMarks,
  type SheetMark,
  type RepeatMark,
} from './index';

const sheet = buildSheet([], {
  unit: 4,
  list: [1, 2, 3].map((from) => ({
    from,
    to: from + 1,
    steady: true,
    beats: [from],
  })),
});
const base = { base: '', at: 1, bar: [1, 2] as [number, number] };
function append(marks: SheetMark[], additions: RepeatMark[], at: number) {
  additions.forEach((mark, i) => marks.push({ ...mark, base: '', at, id: at + '-' + i }));
}

it('groups by early note time, protects later right bars and leaves later edits after repeated undo', () => {
  const marks: SheetMark[] = [1, 2, 3].map((t) => ({
    ...base,
    say: 'is',
    id: String(t),
    kind: 'kick',
    t: t - 0.045,
  }));
  marks.push(
    { ...base, id: 'later', at: 2, say: 'is', kind: 'tom', t: 2.5 },
    { ...base, id: 'r', at: 3, say: 'right', bar: [3, 4], notes: [] },
  );
  const states = () => sharedSteps(sheet, marks);
  expect(states()).toEqual([
    {
      at: 1,
      bars: [
        { bar: 0, state: 'on' },
        { bar: 1, state: 'on' },
        { bar: 2, state: 'right' },
      ],
    },
  ]);
  const undo = () => putBack(sheet, marks, 1, [1, 2]);
  expect(undo()).toEqual([{ say: 'undo', of: '2', bar: [2, 3] }]);
  append(marks, undo(), 4);
  expect(states()[0].bars[1].state).toBe('back');
  append(marks, changeAgain(sheet, marks, 1, [1, 2]), 5);
  expect(states()[0].bars[1].state).toBe('on');
  append(marks, undo(), 6);
  expect(states()[0].bars[1].state).toBe('back');
  expect(withMarks([], marks).map((n) => n.kind)).toEqual(['kick', 'tom']);
});

it('counts only note marks and keeps a partially undone bar on', () => {
  const marks: SheetMark[] = [
    { ...base, id: 'a', say: 'not', kind: 'kick', t: 1 },
    { ...base, id: 'b', say: 'is', kind: 'tom', t: 1 },
    { ...base, id: 'c', say: 'right', bar: [2, 3], notes: [] },
    { ...base, id: 'd', say: 'undo', of: 'a', at: 2 },
  ];
  expect(sharedSteps(sheet, marks)).toEqual([]);
  marks.push({ ...base, id: 'e', say: 'not', kind: 'snare', t: 3 });
  expect(sharedSteps(sheet, marks)[0].bars[0].state).toBe('on');
  expect(putBack(sheet, marks, 1, [0])).toEqual([{ say: 'undo', of: 'b', bar: [1, 2] }]);
});

it('respects undo of right and a later draft when deciding what still counts', () => {
  const marks: SheetMark[] = [
    { ...base, id: 'a', say: 'is', kind: 'kick', t: 1 },
    { ...base, id: 'b', say: 'is', kind: 'kick', t: 2 },
    { ...base, id: 'r', say: 'right', at: 2, notes: [] },
    { ...base, id: 'u', say: 'undo', at: 3, of: 'r' },
  ];
  expect(sharedSteps(sheet, marks)[0].bars[0].state).toBe('on');
  marks.push({ ...base, id: 'd', say: 'draft', at: 4 });
  expect(sharedSteps(sheet, marks)[0].bars[0].state).toBe('back');
  expect(putBack(sheet, marks, 1, [0, 1])).toEqual([{ say: 'undo', of: 'b', bar: [2, 3] }]);
});
