import { DEFAULT_SETTINGS } from '@tempodojo/core-metronome';
import { clickBar, describeClickBar, noteName, noteValue } from './click-notation';

describe('noteValue', () => {
  it.each([
    ['quarter', 1, 0, null],
    ['quarter', 2, 1, null],
    ['quarter', 3, 1, 3],
    ['quarter', 4, 2, null],
    ['quarter', 5, 2, 5],
    ['quarter', 6, 2, 6],
    ['eighth', 1, 1, null],
    ['eighth', 4, 3, null],
    ['half', 2, 0, null],
    ['half', 3, 0, 3],
    ['half', 4, 1, null],
    ['dotted-quarter', 3, 1, null],
    ['dotted-quarter', 5, 2, 5],
    ['dotted-quarter', 6, 2, null],
  ] as const)('%s beat in %i: %i beams, tuplet %s', (unit, sub, beams, tuplet) => {
    expect(noteValue(unit, sub)).toMatchObject({ beams, tuplet, open: false });
  });

  it('opens the head of a half note and dots a compound beat', () => {
    expect(noteValue('half', 1)).toMatchObject({ open: true, beams: 0 });
    expect(noteValue('dotted-quarter', 1)).toMatchObject({ dotted: true, beams: 0 });
    expect(noteValue('dotted-quarter', 2)).toMatchObject({ dotted: true, beams: 1 });
  });
});

describe('noteName', () => {
  it.each([
    ['quarter', ['quarters', 'eighths', 'triplets', 'sixteenths', 'quintuplets', 'sextuplets']],
    ['eighth', ['eighths', 'sixteenths', 'triplets', 'thirty-seconds', 'quintuplets', 'sextuplets']],
    ['half', ['halves', 'quarters', 'triplets', 'eighths', 'quintuplets', 'sextuplets']],
    ['dotted-quarter', ['dotted quarters', 'dotted eighths', 'eighths', 'dotted sixteenths', 'quintuplets', 'sixteenths']],
  ] as const)('names every division of a %s beat', (unit, names) => {
    expect(([1, 2, 3, 4, 5, 6] as const).map((sub) => noteName(unit, sub))).toEqual(names);
  });
});

describe('clickBar', () => {
  it('puts the accents on the beats and the between-beat level on the rest', () => {
    const bar = clickBar({ ...DEFAULT_SETTINGS, subdivision: 3, accents: ['accent', 'normal', 'mute', 'ghost'] });
    expect(bar.map((b) => b.notes)).toEqual([
      ['accent', 'ghost', 'ghost'],
      ['normal', 'ghost', 'ghost'],
      ['mute', 'ghost', 'ghost'],
      ['ghost', 'ghost', 'ghost'],
    ]);
    expect(describeClickBar(bar)).toBe('Bar of 4, in threes: accent ghost ghost, normal ghost ghost, rest ghost ghost, ghost ghost ghost');
  });

  it('keeps muted notes in the bar so they can be brought back', () => {
    const bar = clickBar({ ...DEFAULT_SETTINGS, subdivision: 5, subdivisionLevel: 'mute' });
    expect(bar[0]).toEqual({ value: noteValue('quarter', 5), notes: ['accent', 'mute', 'mute', 'mute', 'mute'] });
  });

  it('describes every note', () => {
    const bar = clickBar({ ...DEFAULT_SETTINGS, subdivision: 2, between: ['accent', 'ghost', 'normal', 'mute'] });
    expect(describeClickBar(bar)).toBe('Bar of 4, in twos: accent accent, normal ghost, normal normal, normal rest');
  });
});
