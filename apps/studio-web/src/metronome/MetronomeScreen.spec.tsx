import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { DEFAULT_SETTINGS, type MetronomeSettings } from '@tempodojo/core-metronome';
import { MetronomeScreen } from './MetronomeScreen';
import { FakeEngine, MemoryRepo } from './test-utils';

const renderScreen = async (last: MetronomeSettings | null = null) => {
  const engine = new FakeEngine();
  const repo = new MemoryRepo();
  repo.last = last;
  render(<MetronomeScreen deps={{ engine, repo }} />);
  await waitFor(() => expect(screen.getByTestId('bpm-readout')).toBeTruthy());
  return { engine, repo };
};

const bpm = () => screen.getByTestId('bpm-readout').textContent?.replace(/\D/g, '');

describe('MetronomeScreen', () => {
  it('shows the default tempo', async () => {
    await renderScreen();
    expect(bpm()).toBe('120');
  });

  it('restores the last settings on mount', async () => {
    await renderScreen({ ...DEFAULT_SETTINGS, bpm: 90 });
    await waitFor(() => expect(bpm()).toBe('90'));
  });

  it('nudges tempo with the ± pads and clamps at 20', async () => {
    await renderScreen({ ...DEFAULT_SETTINGS, bpm: 22 });
    await waitFor(() => expect(bpm()).toBe('22'));
    fireEvent.click(screen.getByRole('button', { name: 'Increase tempo by 1' }));
    expect(bpm()).toBe('23');
    fireEvent.click(screen.getByRole('button', { name: 'Decrease tempo by 5' }));
    expect(bpm()).toBe('20');
    fireEvent.click(screen.getByRole('button', { name: 'Increase tempo by 5' }));
    fireEvent.click(screen.getByRole('button', { name: 'Decrease tempo by 1' }));
    expect(bpm()).toBe('24');
  });

  it('changes tempo by dragging the readout up (1 BPM per 8 px)', async () => {
    await renderScreen();
    const readout = screen.getByTestId('bpm-readout');
    fireEvent.pointerDown(readout, { clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(readout, { clientY: 84, pointerId: 1 });
    fireEvent.pointerUp(readout, { clientY: 84, pointerId: 1 });
    expect(bpm()).toBe('122');
  });

  it('starts and stops the engine', async () => {
    const { engine } = await renderScreen();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    });
    expect(engine.start).toHaveBeenCalledTimes(1);
    expect(engine.start.mock.calls[0][0].bpm).toBe(120);
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    expect(engine.stop).toHaveBeenCalledTimes(1);
  });

  it('pushes tempo changes to the engine while playing', async () => {
    const { engine } = await renderScreen();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    });
    fireEvent.click(screen.getByRole('button', { name: 'Increase tempo by 1' }));
    expect(engine.update).toHaveBeenLastCalledWith(expect.objectContaining({ bpm: 121 }));
  });

  it('cycles a beat accent on the staff', async () => {
    await renderScreen();
    const beat2 = screen.getByRole('button', { name: 'Beat 2: normal' });
    fireEvent.click(beat2);
    expect(screen.getByRole('button', { name: 'Beat 2: ghost' })).toBeTruthy();
  });

  it('names the silent bars of the gap trainer', async () => {
    const { engine } = await renderScreen({
      ...DEFAULT_SETTINGS,
      automator: { speedUp: null, gap: { barsOn: 1, barsOff: 1 } },
    });
    await waitFor(() => expect(screen.getByRole('button', { name: /^Trainer: gap/ })).toBeTruthy());
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    });
    for (const [bar, text] of [[0, 'Bar 1'], [1, 'Bar 2 silent']] as const) {
      await act(async () => {
        engine.emit({ bar, pulse: 0, sub: 0 });
        await new Promise((r) => setTimeout(r, 0));
      });
      expect(screen.getByText(text)).toBeTruthy();
    }
  });

  it('sets tempo from taps', async () => {
    const now = vi.spyOn(performance, 'now');
    await renderScreen();
    const tap = screen.getByRole('button', { name: 'Tap tempo' });
    now.mockReturnValue(1000);
    fireEvent.click(tap);
    now.mockReturnValue(1600);
    fireEvent.click(tap);
    expect(bpm()).toBe('100');
    now.mockRestore();
  });

  it('saves settings for next time (debounced)', async () => {
    const { repo } = await renderScreen();
    fireEvent.click(screen.getByRole('button', { name: 'Increase tempo by 1' }));
    await waitFor(() => expect(repo.saveLast).toHaveBeenLastCalledWith(expect.objectContaining({ bpm: 121 })), {
      timeout: 1500,
    });
  });
  it('opens meter settings from the tempo line and applies a new meter', async () => {
    await renderScreen();
    fireEvent.click(screen.getByRole('button', { name: /^Edit meter:/ }));
    fireEvent.click(screen.getByRole('radio', { name: '8' }));
    for (let i = 0; i < 3; i++) fireEvent.click(screen.getByRole('button', { name: 'More beats' }));
    expect(screen.getAllByRole('button', { name: /^Beat \d+:/ })).toHaveLength(7);
    expect(screen.getByRole('button', { name: 'Beat 1: accent' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('button', { name: /^Edit meter:/ }).textContent).toContain('7/8');
  });

  it('loads a preset and shows its name in the running head', async () => {
    const engine = new FakeEngine();
    const repo = new MemoryRepo();
    repo.presets = [{ id: 'x', name: 'Swing 140', updatedAt: 1, settings: { ...DEFAULT_SETTINGS, bpm: 140 } }];
    render(<MetronomeScreen deps={{ engine, repo }} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Presets' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Load Swing 140' }));
    expect(bpm()).toBe('140');
    expect(screen.getByRole('banner').textContent).toContain('Swing 140');
  });

  it('summarizes the trainer on the screen', async () => {
    await renderScreen();
    fireEvent.click(screen.getByRole('button', { name: /^Trainer:/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Gap click' }));
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.getByRole('button', { name: /^Trainer:/ }).textContent).toBe('Trainer: gap 3 on / 1 off');
  });

  it('mutes the click without stopping it or touching the accents', async () => {
    const { engine, repo } = await renderScreen();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    });
    const mute = screen.getByRole('button', { name: 'Mute click' });
    fireEvent.click(mute);
    expect(mute.getAttribute('aria-pressed')).toBe('true');
    expect(engine.update).toHaveBeenLastCalledWith(
      expect.objectContaining({ accents: ['mute', 'mute', 'mute', 'mute'], subdivisionLevel: 'mute', bpm: 120 }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Increase tempo by 1' }));
    expect(engine.update.mock.lastCall?.[0]).toMatchObject({ bpm: 121, subdivisionLevel: 'mute' });
    fireEvent.click(mute);
    expect(engine.update.mock.lastCall?.[0]).toMatchObject({ accents: ['accent', 'normal', 'normal', 'normal'] });
    expect(engine.stop).not.toHaveBeenCalled();
    await waitFor(() => expect(repo.last?.accents[0]).toBe('accent'), { timeout: 1500 });
  });

  it('counts a touch on the tap bar once, on the way down', async () => {
    const now = vi.spyOn(performance, 'now');
    await renderScreen();
    const tap = screen.getByRole('button', { name: 'Tap tempo' });
    for (const t of [1000, 1500]) {
      now.mockReturnValue(t);
      fireEvent.pointerDown(tap, { button: 0 });
      now.mockReturnValue(t + 90);
      fireEvent.click(tap, { detail: 1 });
    }
    expect(bpm()).toBe('120');
    now.mockReturnValue(2250);
    fireEvent.keyDown(window, { key: 't' });
    expect(bpm()).toBe('96');
    now.mockRestore();
  });
});

describe('MetronomeScreen: nothing lost, nothing dead', () => {
  const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));

  it('another subdivision and back keeps the notes that were set', async () => {
    await renderScreen({ ...DEFAULT_SETTINGS, subdivision: 2 });
    press('Beat 1, note 2: ghost');
    expect(screen.getByRole('button', { name: 'Beat 1, note 2: mute' })).toBeTruthy();
    press(/^Edit meter/);
    fireEvent.click(screen.getByRole('radio', { name: /16th|Sixteenth/i }));
    expect(screen.queryByRole('button', { name: 'Beat 1, note 2: mute' })).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: /8th|Eighth/i }));
    expect(screen.getByRole('button', { name: 'Beat 1, note 2: mute' })).toBeTruthy();
  });

  it('Plain bar can be undone', async () => {
    await renderScreen();
    press('Beat 2: normal');
    press(/^Edit meter/);
    press('Plain bar');
    expect(screen.getByRole('button', { name: 'Beat 2: normal' })).toBeTruthy();
    press('Undo');
    expect(screen.getByRole('button', { name: 'Beat 2: ghost' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
  });

  it('the speed-up trainer owns the tempo: its start is shown and the pads are off', async () => {
    await renderScreen({
      ...DEFAULT_SETTINGS,
      automator: { speedUp: { startBpm: 70, targetBpm: 100, stepBpm: 5, everyBars: 4, pyramid: false }, gap: null },
    });
    await waitFor(() => expect(bpm()).toBe('70'));
    expect(screen.getByRole('button', { name: 'Increase tempo by 5' })).toHaveProperty('disabled', true);
    fireEvent.keyDown(document.body, { key: 'ArrowUp' });
    expect(bpm()).toBe('70');
  });

  it('shows which beat of the count-in it is', async () => {
    const { engine } = await renderScreen({ ...DEFAULT_SETTINGS, countInBars: 1 });
    await act(async () => press('Play'));
    act(() => engine.emit({ bar: -1, pulse: 2, sub: 0, countIn: true }));
    expect(await screen.findByText('Count-in 3')).toBeTruthy();
  });

  it('updates the loaded preset with the changes made since', async () => {
    const { repo } = await renderScreen();
    repo.presets = [{ id: 'x', name: 'Swing', updatedAt: 1, settings: DEFAULT_SETTINGS }];
    press('Presets');
    fireEvent.click(await screen.findByRole('button', { name: 'Load Swing' }));
    press('Increase tempo by 5');
    expect(screen.getByText('Swing (edited)')).toBeTruthy();
    press('Presets');
    fireEvent.click(await screen.findByRole('button', { name: 'Update Swing' }));
    await waitFor(() => expect(screen.queryByText('Swing (edited)')).toBeNull());
    expect(repo.presets).toHaveLength(1);
    expect(repo.presets[0].settings.bpm).toBe(125);
  });
});
