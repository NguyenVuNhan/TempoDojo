import { steadyBars } from './bars';
import { changesIn, repeatIn } from './groove';
import { withMarks } from './marks';
import { buildSheet, correctionGrid } from './sheet';
import type { DrumSheet, Hit, SheetMark } from './types';

function timing(span: number, shift = 0) {
  const bars = steadyBars(
    Array.from({ length: 32 }, (_, i): [number, 0 | 1] => [
      +(1 + i * span + shift).toFixed(6),
      i % 4 ? 0 : 1,
    ]),
    2 + 32 * span,
  );
  if (!bars) throw new Error('Expected steady bars');
  return bars;
}

const shape = (sheet: DrumSheet) =>
  sheet.bars[2].beats[1].places
    .map(
      (place) =>
        place.notes
          .map((n) => [n.kind, ...(n.also ?? [])].join('+') + (n.sure ? '' : '?'))
          .join('/') || '.',
    )
    .join(' ');

const is = (t: number, kind: string, at = 1, also?: string[]): SheetMark => ({
  id: String(at),
  at,
  base: 'r',
  say: 'is',
  bar: [0, 99],
  t,
  kind,
  also,
});

describe.each([
  [0.48, [0, 0.18, 0.33]],
  [0.4, [0, 0.15, 0.27]],
])('a triplet of STEM hits, beat of %s s', (span, offsets) => {
  const bars = timing(span);
  const bar = bars.list[2];
  const hits = offsets.map((o): Hit => [+(bar.beats[1] + o).toFixed(3), 'snare', 1, 0.4]);
  const draft = shape(buildSheet(withMarks(hits, []), bars, hits)).replaceAll('?', '');
  const drawn = (marks: SheetMark[]) =>
    shape(buildSheet(withMarks(hits, marks), bars, hits)).replaceAll('?', '');

  it('stays a triplet after a tap on the grey middle note', () => {
    expect(draft).toBe('snare snare snare');
    expect(drawn([is(hits[1][0], 'snare')])).toBe(draft);
  });

  it('stays a triplet after "Bar is right", and after reading it again', () => {
    const right: SheetMark = {
      id: 'r',
      at: 1,
      base: 'r',
      say: 'right',
      bar: [bar.from, bar.to],
      notes: hits.map(([t, kind]) => [t, kind]),
      signs: [],
    };
    expect(drawn([right])).toBe(draft);
    expect(drawn(JSON.parse(JSON.stringify([right])))).toBe(draft);
  });
});

it('keeps a hand-placed 32nd when the bar is approved, and undoes back to it', () => {
  const bars = timing(0.48);
  const bar = bars.list[2];
  const t = bar.beats[1];
  const own = [is(t, 'snare', 1), is(t + 0.18, 'tom.high', 2), is(t + 0.36, 'kick', 3)];
  const hits: Hit[] = [];
  const notes = withMarks(hits, own);
  const before = shape(buildSheet(notes, bars, hits));
  expect(before).toBe('snare . . tom.high . . kick .');
  const right: SheetMark = {
    id: 'r',
    at: 9,
    base: 'r',
    say: 'right',
    bar: [bar.from, bar.to],
    notes: notes.map((n) => [n.t, n.kind]),
    signs: [],
  };
  const undo: SheetMark = { id: 'u', at: 10, base: 'r', say: 'undo', of: 'r', bar: [0, 99] };
  expect(shape(buildSheet(withMarks(hits, [...own, right]), bars, hits))).toBe(before);
  expect(shape(buildSheet(withMarks(hits, [...own, right, undo]), bars, hits))).toBe(before);
});

it('does not join a grey draft note to a hand-placed note of its family', () => {
  const bars = timing(1);
  const t = bars.list[2].beats[1];
  const hits: Hit[] = [[t + 0.43, 'hihat', 1, 0.4]];
  const notes = withMarks(hits, [is(t + 0.375, 'hihat.open')]);
  expect(shape(buildSheet(notes, bars, hits))).toBe('. . . hihat.open . . . .');
});

describe.each([60, 120, 180])('at %s bpm, when the beat map moves', (bpm) => {
  const span = 60 / bpm;
  const t = timing(span).list[2].beats[1];
  const drawn = (marks: SheetMark[], shift: number) =>
    shape(buildSheet(withMarks([], marks), timing(span, shift), []));

  it.each([0.001, 0.003, 0.005, -0.001, -0.003, -0.005])('by %s s', (shift) => {
    // Neighbours are different drums: one drum's hits this close are one note.
    const own = [[0, 'snare'], [2, 'kick'], [3, 'tom.high'], [4, 'snare'], [6, 'kick']] as const;
    const eight = own.map(([i, kind], at) => is(t + (i * span) / 8, kind, at + 1));
    expect(drawn(eight, shift)).toBe('snare . kick tom.high snare . kick .');
    const triplet = [0, 1, 2].map((i) => is(t + (i * span) / 3, 'snare', i + 1));
    expect(drawn(triplet, shift)).toBe('snare snare snare');
    // Triplets beside a 32nd are still recognised, so they are not forced onto eight places.
    const moved = [0, 1 / 8, 1 / 3, 2 / 3].map((x) => x - shift / span);
    expect(correctionGrid(moved)).toBe('mixed');
  });
});

it('keeps a triplet a triplet when a confirmed tap is copied to a similar bar', () => {
  const bars = timing(0.48);
  const hits = [2, 3].flatMap((bar) =>
    [0, 0.18, 0.33].map((o): Hit => [+(bars.list[bar].beats[1] + o).toFixed(3), 'snare', 1, 0.4]),
  );
  const draw = (marks: SheetMark[]) => buildSheet(withMarks(hits, marks), bars, hits);
  const tapped = [is(hits[1][0], 'snare')];
  const changes = changesIn(draw([]).bars[2], draw(tapped).bars[2]);
  const copies = repeatIn(draw(tapped), [3], changes).marks.map(
    (mark, i) => ({ ...mark, id: `c${i}`, at: 2, base: 'r' }) as SheetMark,
  );
  expect(copies).toMatchObject([{ say: 'is', t: hits[4][0] }]);
  const places = draw([...tapped, ...copies]).bars[3].beats[1].places;
  expect(places.map((place) => place.notes.map((n) => n.sure))).toEqual([[false], [true], [false]]);
});
