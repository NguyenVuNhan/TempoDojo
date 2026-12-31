import { describe, expect, it } from 'vitest';
import {
  buildSheet,
  changesIn,
  likeBars,
  repeatIn,
  sharedSteps,
  withMarks,
  type Bars,
  type Hit,
  type SheetMark,
  type SheetNote,
  type Sign,
} from './index';

const bars: Bars = {
  unit: 4,
  list: [0, 2, 4].map((from) => ({
    from,
    to: from + 2,
    steady: true,
    beats: [from, from + 0.5, from + 1, from + 1.5],
  })),
};
const base = { bar: [0, 2] as [number, number], base: 'old' };
function choice(at: number, kind: string, signs?: Sign[], also?: string[]): SheetMark {
  return { ...base, at, id: String(at), say: 'is', t: 1, kind, signs, also };
}

function checkStep(previous: SheetMark[], next: SheetMark, expected: object[], hits: Hit[] = []) {
  const marks = [...previous, next];
  const undo: SheetMark = { ...base, say: 'undo', at: next.at + 1, id: 'undo', of: next.id };
  expect(withMarks(hits, marks)).toStrictEqual(expected);
  expect(withMarks(hits, [...marks, undo])).toStrictEqual(withMarks(hits, previous));
}

const toms = choice(1, 'tom.mid', ['flam'], ['tom.low']);
const mid = { t: 1, kind: 'tom.mid', sure: 1, said: true };
const pair = { ...mid, also: ['tom.low'], signs: ['flam'] };

describe('one choice for one family', () => {
  it('keeps detail on a plain tap and replaces the drums on a detailed tap from an older phone', () => {
    checkStep([], toms, [pair]);
    checkStep([toms], choice(2, 'tom'), [pair]);
    checkStep([toms], choice(2, 'tom.mid'), [{ ...mid, signs: ['flam'] }]);
    checkStep([toms], choice(2, 'tom.high'), [{ ...mid, kind: 'tom.high', signs: ['flam'] }]);
    checkStep([toms], choice(2, 'tom', ['buzz']), [{ ...pair, signs: ['buzz'] }]);
    checkStep([toms], choice(2, 'tom', []), [{ ...mid, also: ['tom.low'] }]);
    checkStep([toms], choice(2, 'tom.mid', []), [mid]);
  });

  it('makes an unsure hit sure, retains its time and honors an explicit return from rimshot to normal', () => {
    const hits: Hit[] = [[1.01, 'snare.rim', 1, 0.2]];
    const stroke = choice(1, 'snare', ['ghost']);
    const rim = { t: 1.01, kind: 'snare.rim', said: true, sure: 1, signs: ['ghost'] };
    checkStep([], stroke, [rim], hits);
    checkStep([stroke], choice(2, 'snare'), [rim], hits);
    checkStep([stroke], choice(2, 'snare.normal'), [{ ...rim, kind: 'snare.normal' }], hits);
  });

  it('removes every drum and stroke in the field, even when the old phone adds the note again', () => {
    const remove: SheetMark = { ...base, at: 2, id: 'r', say: 'not', kind: 'tom', t: 1 };
    checkStep([toms], remove, []);
    checkStep([toms, remove], choice(3, 'tom.mid'), [mid]);
  });

  it('takes the newest complete choice from two phones in either order, breaking ties by id', () => {
    const other = { ...choice(1, 'tom.high', ['drag'], ['tom.mid']), id: 'b' };
    for (const marks of [
      [toms, other],
      [other, toms],
    ]) {
      expect(withMarks([], marks)).toStrictEqual([
        { ...mid, kind: 'tom.high', also: ['tom.mid'], signs: ['drag'] },
      ]);
    }
    checkStep([other], { ...toms, at: 2 }, [pair]);
  });

  it('keeps unknown words and only the last stroke in each exclusive group', () => {
    const future = 'stroke' as Sign;
    checkStep([], choice(1, 'snare', ['accent', 'ghost', 'buzz', 'drag']), [
      { ...mid, kind: 'snare', signs: ['ghost', 'drag'] },
    ]);
    checkStep([], choice(1, 'snare', ['drag', future, 'flam', 'buzz']), [
      { ...mid, kind: 'snare', signs: [future, 'buzz'] },
    ]);
  });

  it('groups simultaneous hits of the same family, never just nearby hits, without changing inputs', () => {
    const hits: Hit[] = [
      [1, 'tom.mid', 1, 1],
      [1, 'kick', 1, 1],
      [1, 'tom.low', 1, 1],
      [1.01, 'tom.high', 1, 1],
    ];
    const marks = [choice(1, 'tom', ['flam'])];
    const copy = structuredClone({ hits, marks, bars });
    const notes = withMarks(hits, marks);
    expect(notes).toStrictEqual([
      { t: 1, kind: 'kick', sure: 1, said: false },
      pair,
      { t: 1.01, kind: 'tom.high', sure: 1, said: false },
    ]);
    const sheet = buildSheet(notes, bars);
    expect(sheet.bars[0].beats[2].places[0].notes).toStrictEqual([
      { t: 1, kind: 'kick', sure: true },
      { t: 1, kind: 'tom.mid', sure: true, also: ['tom.low'], signs: ['flam'] },
    ]);
    expect(sheet).not.toHaveProperty('swells');
    expect({ hits, marks, bars }).toStrictEqual(copy);
    expect(
      buildSheet([{ ...mid, signs: [], also: [] }], bars).bars[0].beats[2].places[0].notes,
    ).toStrictEqual([{ t: 1, kind: 'tom.mid', sure: true }]);
  });

  it('keeps the surer hit when STEM repeats the same drum at exactly the same time', () => {
    const notes = withMarks(
      [
        [1, 'kick', 1, 0.4],
        [1, 'kick', 1, 0.9],
      ],
      [],
    );
    expect(buildSheet(notes, bars).bars[0].beats[2].places[0].notes).toStrictEqual([
      { t: 1, kind: 'kick', sure: true },
    ]);
  });
});

describe('Bar is right', () => {
  const right: SheetMark = {
    ...base,
    say: 'right',
    at: 2,
    id: 'r',
    notes: [
      [1, 'tom.mid'],
      [1, 'snare.cross'],
      [1, 'tom.low'],
      [1.01, 'tom.high'],
    ],
    signs: [
      [0, ['flam']],
      [1, ['ghost', 'accent', 'drag', 'flam']],
    ],
  };
  it('groups by exact time and family and reads signs by the first original index on a new run', () => {
    const hits: Hit[] = [
      [1.2, 'kick', 1, 1],
      [1.01, 'cymbal', 1, 1],
    ];
    const expected = [
      { ...mid, kind: 'snare.cross', signs: ['accent', 'flam'] },
      pair,
      { ...mid, kind: 'tom.high', t: 1.01 },
    ];
    const copy = structuredClone(right);
    checkStep([choice(1, 'tom.mid', ['buzz'])], right, expected, hits);
    expect(withMarks([], [right])).toStrictEqual(expected);
    expect(right).toStrictEqual(copy);
  });

  it('keeps strokes and extra drums for surviving notes only if the older phone omitted signs', () => {
    const old: SheetMark = { ...base, id: 'old', at: 2, say: 'right', notes: [[1, 'tom.mid']] };
    checkStep([toms], old, [pair]);
    checkStep([toms], { ...old, signs: [] }, [mid]);
    checkStep(
      [toms],
      {
        ...old,
        notes: [
          [1, 'tom.mid'],
          [1, 'tom.low'],
        ],
        signs: [[0, []]],
      },
      [{ ...mid, also: ['tom.low'] }],
    );
    checkStep([toms], { ...old, notes: [] }, []);
  });

  it('returns to the new draft and restores the approved bar with Undo', () => {
    const hits: Hit[] = [[1, 'kick', 1, 0.3]];
    checkStep([toms, right], { ...base, say: 'draft', id: 'd', at: 3 }, withMarks(hits, []), hits);
  });
});

describe('similar bars', () => {
  const source: SheetNote = { t: 1, kind: 'tom.high', sure: true, signs: ['accent', 'drag'] };
  const target: SheetNote = {
    t: 3,
    kind: 'tom.mid',
    sure: true,
    also: ['tom.low'],
    signs: ['flam'],
  };
  const sheet = buildSheet(
    withMarks(
      [0, 2, 4].map((t) => [t, 'kick', 1, 1]),
      [],
    ),
    bars,
  );
  sheet.bars[1].beats[2].places[0].notes.push(target);
  function edited(note: SheetNote | null) {
    const bar = structuredClone(sheet.bars[0]);
    if (note) bar.beats[2].places[0].notes.push(note);
    return bar;
  }
  const before = edited(source);
  const mark = { say: 'is', bar: [2, 4], t: 3, kind: 'tom.mid' };
  const buzz = changesIn(before, edited({ ...source, signs: ['buzz'] }));

  it('ignores stroke order and repeats only changed signs, including clearing the last one', () => {
    const copy = structuredClone({ sheet, before, buzz });
    expect(changesIn(before, edited({ ...source, signs: ['drag', 'accent'] }))).toEqual([]);
    expect(buzz).toHaveLength(1);
    const result = repeatIn(sheet, [1], buzz);
    expect(result.marks).toStrictEqual([{ ...mark, also: ['tom.low'], signs: ['buzz'] }]);
    expect(
      withMarks(
        [],
        result.marks.map((m) => ({ ...m, at: 1, id: 'b', base: '' })),
      ),
    ).toStrictEqual([{ ...pair, t: 3, signs: ['buzz'] }]);
    const clear = changesIn(before, edited({ ...source, signs: undefined }));
    expect(repeatIn(sheet, [1], clear).marks).toStrictEqual([
      { ...mark, also: ['tom.low'], signs: [] },
    ]);
    expect({ sheet, before, buzz }).toStrictEqual(copy);
  });

  it('omits also for a single target drum and skips an already matching stroke', () => {
    const single = structuredClone(sheet);
    const note = single.bars[1].beats[2].places[0].notes[0];
    delete note.also;
    expect(repeatIn(single, [1], buzz).marks).toStrictEqual([{ ...mark, signs: ['buzz'] }]);
    note.signs = ['buzz'];
    expect(repeatIn(single, [1], buzz).marks).toEqual([]);
  });

  it('repeats a drum change alone, including adding and taking away a second drum', () => {
    const two = edited({ ...source, also: ['tom.low'] });
    const add = changesIn(before, two);
    expect(add).toHaveLength(1);
    expect(repeatIn(sheet, [1], add).marks).toStrictEqual([
      { ...mark, kind: 'tom.high', also: ['tom.low'] },
    ]);
    expect(repeatIn(sheet, [1], changesIn(two, before)).marks).toStrictEqual([
      { ...mark, kind: 'tom.high' },
    ]);
    const change = changesIn(before, edited({ ...source, kind: 'tom.mid' }));
    expect(repeatIn(sheet, [1], change).marks).toStrictEqual([mark]);
  });

  it('copies drums and signs together on a combined edit or an added note', () => {
    const next = edited({ ...source, kind: 'tom.low', also: ['tom.high'], signs: ['buzz'] });
    const all = { ...mark, kind: 'tom.low', also: ['tom.high'], signs: ['buzz'] };
    expect(repeatIn(sheet, [1], changesIn(before, next)).marks).toStrictEqual([all]);
    expect(repeatIn(sheet, [2], changesIn(edited(null), next)).marks).toStrictEqual([
      { ...all, bar: [4, 6], t: 5 },
    ]);
  });

  it('repeats at a triplet share and reports an incompatible straight grid', () => {
    const triplets = structuredClone(sheet);
    triplets.bars[1].beats[2].places = [{ notes: [] }, { notes: [target] }, { notes: [] }];
    expect(repeatIn(triplets, [1], [{ ...buzz[0], share: 1 / 3 }]).marks).toStrictEqual([
      { ...mark, also: ['tom.low'], signs: ['buzz'] },
    ]);
    const added = changesIn(edited(null), before);
    expect(repeatIn(triplets, [2], [{ ...added[0], share: 1 / 3 }])).toEqual({
      marks: [],
      left: [{ bar: 2, why: 'triplets' }],
    });
  });

  it('ignores wedges when offering similar bars or grouping steps', () => {
    const swell: SheetMark = { ...base, id: 's', at: 1, say: 'swell', t: 2, to: 5, way: 'softer' };
    expect(likeBars(sheet, [swell], 0, before, buzz)).toEqual([{ bar: 1, chosen: true }]);
    expect(sharedSteps(sheet, [toms, swell])).toEqual([]);
  });
});
