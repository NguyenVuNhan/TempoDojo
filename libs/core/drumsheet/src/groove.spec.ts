import { expect, it } from 'vitest';
import {
  buildSheet,
  changesIn,
  likeBars,
  repeatIn,
  withMarks,
  type Bars,
  type Hit,
  type SheetMark,
} from './index';

function timing(...lengths: number[]): Bars {
  let start = 1;
  return {
    unit: 4,
    list: lengths.map((span) => {
      const from = start;
      start += span * 4;
      return {
        from,
        to: start,
        steady: true,
        beats: [from, from + span, from + 2 * span, from + 3 * span],
      };
    }),
  };
}

function song(...patterns: string[]) {
  const bars = timing(...patterns.map(() => 0.5));
  const hits: Hit[] = [];
  patterns.forEach((pattern, i) =>
    [...pattern].forEach((drum, j) => {
      if (drum !== '-')
        hits.push([bars.list[i].from + j / 4, drum === 'k' ? 'kick' : 'snare', 1, 1]);
    }),
  );
  return buildSheet(withMarks(hits, []), bars);
}

const tom = {
  beat: 0,
  share: 0,
  before: null,
  after: { kind: 'tom', sure: true, t: 1 },
};

it('offers the alternating groove before editing, skipping right bars and counting differences over the union', () => {
  const a = 'ksksksks';
  const sheet = song(a, 'sksksksk', a, '-sksksks', '--ksksks', '---sksks', a);
  const before = sheet.bars[0];
  sheet.bars[0] = sheet.bars[1];
  const right: SheetMark = {
    id: 'r',
    base: '',
    at: 1,
    say: 'right',
    bar: [13, 15],
    notes: [],
  };
  expect(likeBars(sheet, [right], 0, before, [tom])).toEqual([
    { bar: 2, chosen: true },
    { bar: 3, chosen: true },
    { bar: 4, chosen: false },
  ]);
  const sparse = song('ksk', 'ks', 'ksks', '');
  expect(likeBars(sparse, [], 0, sparse.bars[0], [tom])).toEqual([{ bar: 2, chosen: true }]);
  expect(
    likeBars(sparse, [], 0, sparse.bars[0], [{ ...tom, after: null, before: tom.after }]),
  ).toEqual([]);
});

it('preselects through 16 bars but still offers 17', () => {
  const sheet = song(...Array(18).fill('k'));
  expect(likeBars(sheet, [], 0, sheet.bars[0], [tom]).slice(-2)).toEqual([
    { bar: 16, chosen: true },
    { bar: 17, chosen: false },
  ]);
});

it('compares shares across divisions and changes one family once', () => {
  const bars = timing(0.5);
  const before = buildSheet(withMarks([[1.25, 'hihat', 1, 1]], []), bars);
  const after = buildSheet(
    withMarks(
      [
        [1.125, 'kick', 1, 1],
        [1.25, 'hihat.open', 1, 1],
      ],
      [],
    ),
    bars,
  );
  const changes = changesIn(before.bars[0], after.bars[0]);
  expect(changes).toHaveLength(2);
  expect(changes).toContainEqual(
    expect.objectContaining({
      beat: 0,
      share: 0.5,
      before: expect.objectContaining({ kind: 'hihat' }),
      after: expect.objectContaining({ kind: 'hihat.open' }),
    }),
  );
});

it('rebuilds early removals and confirmations, a new note and an untouched fill at each tempo', () => {
  const bars = timing(0.5, 0.75, 0.625);
  const hits: Hit[] = bars.list.flatMap(({ from, to }): Hit[] => [
    [from - 0.045, 'kick', 1, 1],
    [from - 0.04, 'snare', 1, 0.3],
    [to - 0.15, 'tom.low', 1, 1],
  ]);
  const sheet = buildSheet(withMarks(hits, []), bars);
  const after = buildSheet(
    withMarks(
      [
        [1, 'snare', 1, 1],
        [1.875, 'tom', 1, 1],
      ],
      [],
    ),
    bars,
  );
  const changes = changesIn(sheet.bars[0], after.bars[0]).filter((c) => c.beat < 2);
  expect(changes).toHaveLength(3);
  const result = repeatIn(sheet, [1, 2], [...changes, { ...tom, beat: 2, share: 1 / 8 }]);
  expect(result.left).toEqual([]);
  const marks: SheetMark[] = result.marks.map((m, i) => ({
    ...m,
    id: String(i),
    base: '',
    at: 1,
  }));
  const rebuilt = buildSheet(withMarks(hits, marks), bars);
  for (const bar of rebuilt.bars.slice(1)) {
    const notes = bar.beats.flatMap((b) => b.places.flatMap((p) => p.notes));
    expect(notes).toEqual([
      { kind: 'snare', t: bar.from - 0.04, sure: true },
      {
        kind: 'tom',
        t: bar.beats[1].t + 0.75 * (bar.beats[2].t - bar.beats[1].t),
        sure: true,
      },
      {
        kind: 'tom',
        t: bar.beats[2].t + (bar.beats[3].t - bar.beats[2].t) / 8,
        sure: true,
      },
      { kind: 'tom.low', t: bar.to - 0.15, sure: true },
    ]);
  }
});

it('reports mixed grids once, applies what fits and hides an entirely incompatible offer', () => {
  const bars = timing(0.6, 0.6, 0.6);
  const sheet = buildSheet(
    withMarks(
      [
        [1, 'kick', 1, 1],
        [3.4, 'kick', 1, 1],
        [3.6, 'tom', 1, 1],
        [5.8, 'kick', 1, 1],
      ],
      [],
    ),
    bars,
  );
  const quarter = { ...tom, share: 0.25 };
  expect(likeBars(sheet, [], 0, sheet.bars[0], [quarter])).toEqual([
    { bar: 1, chosen: false },
    { bar: 2, chosen: true },
  ]);
  sheet.bars.pop();
  expect(likeBars(sheet, [], 0, sheet.bars[0], [quarter])).toEqual([]);
  const result = repeatIn(
    sheet,
    [1],
    [quarter, { ...tom, share: 0.75 }, { ...tom, share: 0.5000001 }],
  );
  expect(result.left).toEqual([{ bar: 1, why: 'triplets' }]);
  expect(result.marks).toHaveLength(1);
  expect(repeatIn(sheet, [0], [{ ...tom, share: 1 / 3 }]).left).toHaveLength(1);
});

it('copies an articulation once and never adds a missing note for a confirmation', () => {
  const bars = timing(0.5, 0.5);
  const hits: Hit[] = [
    [1, 'hihat', 1, 1],
    [2.98, 'hihat.closed', 1, 1],
  ];
  const sheet = buildSheet(withMarks(hits, []), bars);
  const before = { kind: 'hihat', sure: true, t: 1 };
  const change = { beat: 0, share: 0, before, after: { ...before, kind: 'hihat.open' } };
  const { marks } = repeatIn(sheet, [1], [change]);
  expect(marks).toEqual([{ say: 'is', bar: [3, 5], kind: 'hihat.open', t: 2.98 }]);
  const rebuilt = buildSheet(
    withMarks(
      hits,
      marks.map((mark) => ({ ...mark, id: 'a', base: '', at: 1 })),
    ),
    bars,
  );
  expect(rebuilt.bars[1].beats[0].places[0].notes).toEqual([
    { kind: 'hihat.open', t: 2.98, sure: true },
  ]);
  expect(
    repeatIn(
      sheet,
      [1],
      [{ ...change, beat: 1, before: { ...before, sure: false }, after: before }],
    ),
  ).toEqual({ marks: [], left: [] });
});
