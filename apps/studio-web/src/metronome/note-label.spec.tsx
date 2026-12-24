import { fireEvent, render, screen } from '@testing-library/react';
import { DEFAULT_SETTINGS, normalizeSettings, type MetronomeSettings } from '@tempodojo/core-metronome';
import { MetronomeScreen } from './MetronomeScreen';
import { FakeEngine, MemoryRepo } from './test-utils';

const label = async (patch: Partial<MetronomeSettings>, name: RegExp) => {
  const repo = new MemoryRepo();
  repo.last = normalizeSettings({ ...DEFAULT_SETTINGS, ...patch });
  render(<MetronomeScreen deps={{ engine: new FakeEngine(), repo }} />);
  return screen.findByRole('button', { name });
};

describe('note name under the meter', () => {
  it('follows the beat unit, on the screen and in the sheet', async () => {
    const button = await label({ meter: { beatsPerBar: 7, denominator: 8, beatUnit: 'eighth' } }, /7\/8\s*eighths$/);
    fireEvent.click(button);
    expect((screen.getByRole('radio', { name: 'Eighths' }) as HTMLInputElement).checked).toBe(true);
    expect(screen.queryByRole('radio', { name: 'Quarters' })).toBeNull();
  });

  it('names the plain beat when the clicks between beats are off', async () => {
    expect(await label({ subdivision: 5, subdivisionLevel: 'mute' }, /4\/4\s*quarters$/)).toBeTruthy();
  });
});
