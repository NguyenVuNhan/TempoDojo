import { DEFAULT_SETTINGS, pulsesPerBar, type AccentLevel, type MetronomeSettings } from '@tempodojo/core-metronome';
import { exerciseById } from './catalogue';
import { emptyProgress, exerciseSettings, rankTestSettings } from './rules';

describe('Drill settings ignore per-note between patterns', () => {
  const ex = exerciseById('pas-16')!;
  const n = pulsesPerBar(ex.meter) * (ex.subdivision - 1);
  const base: MetronomeSettings = {
    ...DEFAULT_SETTINGS,
    between: Array<AccentLevel>(n).fill('accent'),
  };

  it('clears between in exerciseSettings', () => {
    expect(exerciseSettings(ex, emptyProgress(ex.id), base).between).toBeNull();
  });

  it('clears between in rankTestSettings', () => {
    expect(rankTestSettings(ex, 95, base).between).toBeNull();
  });
});
