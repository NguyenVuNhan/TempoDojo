import {
  changesIn,
  repeatIn,
  buildSheet,
  steadyBars,
  withMarks,
  type SheetMark,
} from '@tempodojo/core-drumsheet';
import { buildSheetScore } from './sheet-score';

const timing = steadyBars(
  Array.from({ length: 96 }, (_, i): [number, 0 | 1] => [i / 2, i % 4 === 0 ? 1 : 0]),
  48,
);
if (!timing) throw new Error('Expected 24 steady bars');
const bars = timing;

function tap(slot: number, kind = 'snare', also?: string[]): Extract<SheetMark, { say: 'is' }> {
  return {
    id: String(slot),
    at: slot,
    base: 'run',
    bar: [46, 48],
    say: 'is',
    t: 47 + slot / 16,
    kind,
    also,
  };
}

it('engraves the extra high tom between e and the paired toms in bar 24', () => {
  const marks = [
    tap(0),
    tap(2, 'tom.high'),
    tap(3, 'tom.high'),
    tap(4, 'tom.high', ['tom.low']),
    tap(6, 'kick'),
  ];
  const notes = withMarks([], JSON.parse(JSON.stringify(marks)));
  expect(notes.map((note) => note.t)).toEqual([47, 47.125, 47.1875, 47.25, 47.375]);
  const sheet = buildSheet(notes, bars);
  const { barBeats, beatMap } = buildSheetScore(sheet, '#858585');
  const beat = barBeats[23][2];
  expect(beat.map((b) => beatMap.get(b)?.startTime)).toEqual(notes.map((n) => n.t));
  expect(beat.map((b) => [b.duration, b.notes.length])).toEqual([
    [16, 1],
    [32, 1],
    [32, 1],
    [16, 2],
    [16, 1],
  ]);
});

it.each([false, true])(
  'preserves every eight-place pattern with adjacent triplet = %s',
  (triplet) => {
    const oneBar = { unit: bars.unit, list: [bars.list[23]] };
    for (let mask = 0; mask < 256; mask++) {
      const slots = Array.from({ length: 8 }, (_, i) => i).filter((i) => mask & (1 << i));
      const marks = slots.map((i) => tap(i));
      const notes = withMarks(
        triplet ? [0, 1, 2].map((i) => [46.5 + i / 6, 'kick', 1, 1]) : [],
        marks,
      );
      const sheet = buildSheet(notes, oneBar);
      const [, previous, beat] = buildSheetScore(sheet, '#858585').barBeats[0];
      if (triplet) expect(previous.map((b) => b.playbackDuration)).toEqual([320, 320, 320]);
      let ticks = 0;
      const attacks: number[] = [];
      for (const slice of beat) {
        if (slice.notes.length) attacks.push(ticks / 120);
        ticks += slice.playbackDuration;
      }
      expect(attacks, `mask ${mask}`).toEqual(slots);
      expect(ticks).toBe(960);
    }
  },
);

it('copies a 32nd next to a flam and keeps the long gap before it', () => {
  const marks: SheetMark[] = [{ ...tap(0), signs: ['flam'] }, tap(6, 'kick'), tap(7, 'tom.high')];
  const sheet = buildSheet(withMarks([], marks), bars);
  const changes = changesIn(sheet.bars[22], sheet.bars[23]);
  const copy = repeatIn(sheet, [22], changes);
  expect(copy.left).toEqual([]);
  const replay = copy.marks.map((mark, i) => ({
    ...mark,
    id: String(i),
    base: 'run',
    at: i,
  }));
  const copied = buildSheet(withMarks([], replay), bars);
  const { barBeats, beatMap } = buildSheetScore(copied, '#858585');
  const beat = barBeats[22][2];
  expect(beat.map((b) => beatMap.get(b)?.startTime)).toEqual([45, 45.375, 45.4375]);
  expect(beat.map((b) => [b.duration, b.dots])).toEqual([
    [8, 1],
    [32, 0],
    [32, 0],
  ]);
  expect(copied.bars[22].beats[2].places[0].notes[0].signs).toEqual(['flam']);
});

it('uses the corrected 32nd over draft triplets, but retains inference for two hand-made grids', () => {
  const hits: [number, string, number, number][] = [0, 1, 2].map((i) => [
    47 + i / 6,
    'snare',
    1,
    1,
  ]);
  const extra = tap(3, 'tom.high');
  const draft = buildSheet(withMarks(hits, [extra]), bars);
  const handmade = buildSheet(withMarks([], [tap(0), tap(8 / 3), tap(16 / 3), extra]), bars);
  expect(draft.bars[23].beats[2].places).toHaveLength(8);
  expect(handmade.bars[23].beats[2].places).toHaveLength(3);
  for (const sheet of [draft, handmade]) {
    const beat = buildSheetScore(sheet, '#858585').barBeats[23][2];
    expect(beat.map((b) => b.notes.length)).toEqual([1, 2, 1]);
  }
});

it('draws distinct toms together when a stored bar rounds both onto one place', () => {
  const sheet = buildSheet(
    withMarks(
      [],
      [
        {
          id: 'r',
          base: 'run',
          at: 1,
          bar: [46, 48],
          say: 'right',
          notes: [
            [47.18, 'tom.low'],
            [47.1875, 'tom.high'],
          ],
        },
      ],
    ),
    bars,
  );
  expect(sheet.bars[23].beats[2].places[3].notes[0].also).toEqual(['tom.low']);
  const beat = buildSheetScore(sheet, '#858585').barBeats[23][2];
  expect(beat.flatMap((b) => b.notes)).toHaveLength(2);
});
