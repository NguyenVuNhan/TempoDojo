import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { DEFAULT_SETTINGS, normalizeSettings, type MetronomeSettings } from '@tempodojo/core-metronome';
import { noteName } from './click-notation';
import { MetronomeScreen } from './MetronomeScreen';
import { FakeEngine, MemoryRepo } from './test-utils';

const setup = async (last: Partial<MetronomeSettings> = {}, setupRepo?: (repo: MemoryRepo) => void) => {
  const settings = normalizeSettings({ ...DEFAULT_SETTINGS, ...last });
  const engine = new FakeEngine();
  const repo = new MemoryRepo();
  repo.last = settings;
  setupRepo?.(repo);
  render(<MetronomeScreen deps={{ engine, repo }} />);
  await waitFor(() =>
    expect(screen.getByRole('button', { name: /^Edit meter:/ }).textContent).toContain(
      noteName(settings.meter.beatUnit, settings.subdivision),
    ),
  );
  await act(async () => undefined);
  return { engine, repo };
};

const note = (name: string) => screen.getByRole('button', { name });
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const play = async () => {
  await act(async () => {
    press('Play');
  });
};
const staffButtons = () => within(screen.getByRole('group', { name: /^Bar of / })).getAllByRole('button');

describe('MetronomeScreen: tap a note', () => {
  it('moves the accent through a beat of sixteenths', async () => {
    await setup({ subdivision: 4 });
    press('Beat 1, note 2: ghost');
    press('Beat 1, note 2: mute');
    expect(note('Beat 1, note 2: accent')).toBeTruthy();
    expect(note('Beat 1, note 3: ghost')).toBeTruthy();
  });

  it('mutes a note and brings it back', async () => {
    await setup({});
    press('Beat 2: normal');
    press('Beat 2: ghost');
    press('Beat 2: mute');
    expect(note('Beat 2: accent')).toBeTruthy();
  });

  it('sends the change to the running click', async () => {
    const { engine } = await setup({ subdivision: 2 });
    await play();
    press('Beat 1, note 2: ghost');
    expect(engine.update.mock.lastCall![0].between).toEqual(['mute', 'ghost', 'ghost', 'ghost']);
    expect(engine.stop).not.toHaveBeenCalled();
  });

  it('stays silent while muted, and plays the edit after', async () => {
    const { engine } = await setup({ subdivision: 2 });
    await play();
    press('Mute click');
    press('Beat 1, note 2: ghost');
    expect(engine.update.mock.lastCall![0]).toMatchObject({ between: null, subdivisionLevel: 'mute' });
    press('Mute click');
    expect(engine.update.mock.lastCall![0].between).toEqual(['mute', 'ghost', 'ghost', 'ghost']);
  });

  it('a full round leaves a loaded preset unedited', async () => {
    await setup({}, (repo) => {
      repo.presets = [
        {
          id: 'p',
          name: 'P',
          updatedAt: 1,
          settings: normalizeSettings({ ...DEFAULT_SETTINGS, subdivision: 2 }),
        },
      ];
    });
    press('Presets');
    fireEvent.click(await screen.findByRole('button', { name: 'Load P' }));

    press('Beat 1, note 2: ghost');
    expect(screen.getByText('P (edited)')).toBeTruthy();

    press('Beat 1, note 2: mute');
    press('Beat 1, note 2: accent');
    press('Beat 1, note 2: normal');
    expect(screen.getByText('P')).toBeTruthy();
    expect(screen.queryByText(/\(edited\)/)).toBeNull();
  });

  it('is one tab stop: arrows move, and Space then presses the note', async () => {
    await setup({ subdivision: 2 });
    const first = note('Beat 1, note 1: accent');
    first.focus();
    fireEvent.keyDown(first, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(note('Beat 1, note 2: ghost'));
    expect(staffButtons().filter((b) => b.tabIndex === 0)).toHaveLength(1);
    // The browser presses the button itself, as long as neither key event is prevented.
    const second = document.activeElement!;
    expect(fireEvent.keyDown(second, { key: ' ' })).toBe(true);
    expect(fireEvent.keyUp(second, { key: ' ' })).toBe(true);
    expect(note('Play')).toBeTruthy();
  });

  it('leaves Space to Play after a tap', async () => {
    const { engine } = await setup({ subdivision: 2 });
    fireEvent.pointerDown(note('Beat 2, note 1: normal'));
    await act(async () => {
      expect(fireEvent.keyDown(note('Beat 2, note 1: normal'), { key: ' ' })).toBe(false);
    });
    expect(engine.start).toHaveBeenCalledTimes(1);
    expect(fireEvent.keyUp(note('Beat 2, note 1: normal'), { key: ' ' })).toBe(false);
  });
});
