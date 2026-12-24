import { cycleNote, DEFAULT_SETTINGS, normalizeSettings, noteLevel, withMeter } from './meter';
import { ClickTimeline } from './timeline';
import type { AccentLevel, MetronomeSettings } from './types';

const four = (patch: Partial<MetronomeSettings> = {}) =>
  normalizeSettings({ ...DEFAULT_SETTINGS, subdivision: 2, ...patch }); // 4 notes between beats, ghost
const mixed: AccentLevel[] = ['accent', 'ghost', 'normal', 'mute'];

it('puts broken stored levels right', () => {
  const s = four({ accents: ['accent', 'loud', undefined, 'mute'], subdivisionLevel: 'accent', automator: undefined } as never);
  expect(s.accents).toEqual(['accent', 'normal', 'normal', 'mute']);
  expect(s.subdivisionLevel).toBe('ghost');
  expect(s.automator).toEqual({ speedUp: null, gap: null });
});

it('counts in at the tempo of the first bar', () => {
  const speedUp = { startBpm: 60, targetBpm: 120, stepBpm: 5, everyBars: 4, pyramid: false };
  const events = new ClickTimeline(normalizeSettings({ ...DEFAULT_SETTINGS, bpm: 120, countInBars: 1, automator: { speedUp, gap: null } }), 0).take(5);
  expect(events.map((e) => [e.time, e.bpm, e.countIn])).toEqual([[0, 60, true], [1, 60, true], [2, 60, true], [3, 60, true], [4, 60, false]]);
});

describe('normalizeSettings: between', () => {
  it('keeps a mixed pattern', () => expect(four({ between: mixed }).between).toEqual(mixed));
  it.each([
    ['missing', undefined],
    ['wrong length', ['accent', 'ghost']],
    ['unknown level', ['accent', 'ghost', 'loud', 'mute']],
    ['not an array', 'accent'],
  ])('%s reads as null', (_, between) => {
    const s = four({ between } as never);
    expect(s.between).toBeNull();
    expect(s.subdivisionLevel).toBe('ghost');
  });
  it('is null without subdivision', () => expect(four({ subdivision: 1, between: mixed }).between).toBeNull());
  it('stores one level as the subdivision level', () => {
    expect(four({ between: Array(4).fill('mute') })).toMatchObject({ between: null, subdivisionLevel: 'mute' });
    expect(four({ between: Array(4).fill('accent') }).between).toEqual(Array(4).fill('accent'));
  });
  it('gives the same result twice', () => {
    const once = four({ between: mixed });
    expect(normalizeSettings(once)).toEqual(once);
  });
});

it('noteLevel reads the beat, the pattern, or the shared level', () => {
  const s = four({ between: mixed });
  expect([noteLevel(s, 0, 0), noteLevel(s, 0, 1), noteLevel(s, 3, 1)]).toEqual(['accent', 'accent', 'mute']);
  expect(noteLevel(four(), 2, 1)).toBe('ghost');
  expect(noteLevel({ ...four(), between: undefined } as never, 2, 1)).toBe('ghost');
});

it('cycleNote changes one note and returns to the same settings after four taps', () => {
  const start = four();
  const tap = (s: MetronomeSettings) => normalizeSettings({ ...s, ...cycleNote(s, 1, 1) });
  expect(tap(start).between).toEqual(['ghost', 'mute', 'ghost', 'ghost']);
  expect(tap(tap(start)).between).toEqual(['ghost', 'accent', 'ghost', 'ghost']);
  expect(tap(tap(tap(tap(start))))).toEqual(start);
  expect(cycleNote(start, 0, 0)).toEqual({ accents: ['normal', 'normal', 'normal', 'normal'] });
});

it('withMeter keeps the notes of the beats that stay', () => {
  const quarters = (beatsPerBar: number) => ({ beatsPerBar, denominator: 4, beatUnit: 'quarter' }) as const;
  const s = four({ between: mixed });
  expect(withMeter(s, quarters(3)).between).toEqual(['accent', 'ghost', 'normal']);
  expect(withMeter(s, quarters(5)).between).toEqual([...mixed, 'ghost']);
  expect(withMeter(s, quarters(5)).accents).toEqual(['accent', 'normal', 'normal', 'normal', 'normal']);
  expect(withMeter(four(), quarters(5))).not.toHaveProperty('between');
});

it('plays each note at its own level', () => {
  const levels = new ClickTimeline(four({ bpm: 60, between: mixed }), 0).take(4).map((e) => e.level);
  expect(levels).toEqual(['accent', 'accent', 'normal', 'ghost', 'normal', 'normal', 'normal', 'mute']);
});
