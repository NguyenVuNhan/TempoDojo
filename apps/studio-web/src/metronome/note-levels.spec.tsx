import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { DEFAULT_SETTINGS, type AccentLevel, type MetronomeSettings } from '@tempodojo/core-metronome';
import { MetronomeScreen } from './MetronomeScreen';
import { FakeEngine, MemoryRepo } from './test-utils';

const mixed: AccentLevel[] = ['accent', 'ghost', 'normal', 'mute'];
const mixedSettings: MetronomeSettings = {
  ...DEFAULT_SETTINGS,
  subdivision: 2,
  between: mixed,
};

const renderWithMixed = async (setupRepo?: (repo: MemoryRepo) => void) => {
  const engine = new FakeEngine();
  const repo = new MemoryRepo();
  repo.last = mixedSettings;
  setupRepo?.(repo);
  render(<MetronomeScreen deps={{ engine, repo }} />);
  await waitFor(() =>
    expect(screen.getByRole('button', { name: /^Edit meter:/ }).textContent).toContain('eighths'),
  );
  return { engine, repo };
};

describe('MetronomeScreen: per-note levels', () => {
  it('an old preset replaces the pattern on screen instead of inheriting it', async () => {
    const oldSettings: Partial<MetronomeSettings> = { ...DEFAULT_SETTINGS, subdivision: 2 };
    delete oldSettings.between;

    const { engine } = await renderWithMixed((repo) => {
      repo.presets = [
        {
          id: 'old',
          name: 'Old',
          updatedAt: 1,
          settings: oldSettings as MetronomeSettings,
        },
      ];
    });

    fireEvent.click(screen.getByRole('button', { name: 'Presets' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Load Old' }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    });

    expect(engine.start.mock.lastCall![0].between).toBeNull();
    expect(screen.queryByText(/\(edited\)/)).toBeNull();
  });

  it('Mute click silences a mixed pattern and gives it back', async () => {
    const { engine } = await renderWithMixed();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    });

    const mute = screen.getByRole('button', { name: 'Mute click' });
    fireEvent.click(mute);
    expect(engine.update.mock.lastCall![0]).toMatchObject({ between: null, subdivisionLevel: 'mute' });

    fireEvent.click(mute);
    expect(engine.update.mock.lastCall![0].between).toEqual(['accent', 'ghost', 'normal', 'mute']);
  });
});
