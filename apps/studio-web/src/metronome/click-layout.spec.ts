import { clickMode, layoutBar, layoutOpenBeat, splitOpen } from './click-layout';

const boxes = {
  '390x844': [353, 228],
  '412x800': [372, 204],
  '360x640': [324, 135],
  '844x390': [780, 84],
  '1180x820': [1116, 287],
} as const;

const bars = {
  eighths: [4, 2, false],
  triplets: [4, 3, true],
  sixteenths: [4, 4, false],
  quintuplets: [4, 5, true],
  'eight in fives': [8, 5, true],
} as const;

describe('click-layout', () => {
  it.each([
    ['eighths', 'AAAAA'],
    ['triplets', 'AAAAA'],
    ['sixteenths', 'AAAAA'],
    ['quintuplets', 'BABAA'],
    ['eight in fives', 'BBBBA'],
  ] as const)('%s: A or B on each screen', (name, expected) => {
    const [beats, notes, tuplet] = bars[name];
    const got = Object.values(boxes).map(([width, height]) =>
      clickMode({ beats, notes, tuplet }, { width, height }) === 'notes' ? 'A' : 'B',
    );
    expect(got.join('')).toBe(expected);
  });

  it('spreads the notes over the width without leaving the box', () => {
    for (const [width, height] of Object.values(boxes)) {
      for (const [beats, notes, tuplet] of Object.values(bars)) {
        const g = layoutBar({ beats, notes, tuplet }, { width, height });
        const lines = Math.ceil(beats / g.beatsPerLine);
        expect((g.beatsPerLine * g.beatWidth + 2 * g.margin) * g.scale).toBeLessThanOrEqual(width + 0.01);
        expect((lines * (g.height + 8) - 8) * g.scale).toBeLessThanOrEqual(height + 0.01);
      }
    }
  });

  it('is direct until measured', () => {
    expect(clickMode({ beats: 8, notes: 5, tuplet: true }, { width: 0, height: 0 })).toBe('notes');
  });

  it.each([
    [324, 158],
    [353, 137],
    [372, 122],
    [382, 84],
    [346, 54],
  ])('an open beat has 48 px notes in %i×%i', (width, height) => {
    const g = layoutOpenBeat({ notes: 6, tuplet: true }, { width, height });
    expect(g.notePx).toBeGreaterThanOrEqual(48);
    expect(g.height * g.scale).toBeLessThanOrEqual(height + 0.01);
    expect((g.beatWidth + 2 * g.margin) * g.scale).toBeLessThanOrEqual(width + 0.01);
  });

  it('stacks upright and sits side by side in a sideways phone', () => {
    expect(splitOpen({ width: 353, height: 228 })).toMatchObject({ side: false, beat: { width: 353 } });
    expect(splitOpen({ width: 324, height: 135 }).beat.height).toBe(88);
    expect(splitOpen({ width: 780, height: 84 })).toEqual({
      side: true,
      bar: { width: 382, height: 84 },
      beat: { width: 382, height: 84 },
    });
  });
});
