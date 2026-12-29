import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { DEFAULT_MIX, type Song, type SongMix, type SongStem } from '@tempodojo/core-songlab';
import type { StemSong } from '@tempodojo/stem-player';
import { FakeEngine } from '../metronome/test-utils';
import { StemSongScreen } from '../stem/StemSongScreen';
import { FakeSplitPlayer, fakeStem, fakeStemApi, stemSong } from '../stem/test-utils';
import { fakeFactories, songRow } from './test-utils';
import type { SongLibrary, StemLibrary } from './types';
import { YoutubePlayerScreen } from './YoutubePlayerScreen';

const fakeLibrary = (song: Song): SongLibrary => ({
  loaded: true,
  songs: [song],
  importFile: vi.fn(),
  addYoutube: vi.fn(),
  rename: vi.fn(async () => undefined),
  update: vi.fn(async () => undefined),
  remove: vi.fn(),
  touch: vi.fn(async () => undefined),
  file: vi.fn(async () => undefined),
});

interface SetupOptions {
  song?: Partial<Song>;
  drums?: boolean;
  hasBeats?: boolean | 'omit';
  withSplit?: boolean;
  player?: FakeSplitPlayer;
  waitReady?: boolean;
  pollMs?: number;
}

const setup = async (opts: SetupOptions = {}) => {
  const song = songRow('y', {
    title: 'Rosanna',
    kind: 'youtube',
    fileId: null,
    fileName: null,
    youtubeId: 'dQw4w9WgXcQ',
    ...opts.song,
  });
  const library = fakeLibrary(song);
  const f = fakeFactories();
  const engine = new FakeEngine();
  const player = opts.player ?? new FakeSplitPlayer();
  const split =
    opts.withSplit === false
      ? undefined
      : {
          open: vi.fn(() => player),
          drums: opts.drums ?? false,
          ...(opts.hasBeats === 'omit' ? {} : { hasBeats: opts.hasBeats ?? true }),
          onDrums: vi.fn(),
          onNormal: vi.fn(),
          onLost: vi.fn(),
          onEnterCode: vi.fn(),
        };

  const view = render(
    <YoutubePlayerScreen
      song={song}
      library={library}
      players={f.factories}
      engine={engine}
      exercises={[]}
      onBack={vi.fn()}
      onOpenExercise={vi.fn()}
      pollMs={opts.pollMs ?? 10}
      split={split}
    />,
  );

  if (opts.waitReady !== false) {
    await act(async () => undefined);
    await waitFor(() =>
      expect(screen.getByRole('slider', { name: 'Loop end B' }).getAttribute('aria-valuemax')).toBe('240'),
    );
  }

  return { ...f, song, library, engine, player, split, unmount: view.unmount };
};

const looks = () => act(() => new Promise<void>((r) => setTimeout(r, 40)));

const playTo = async (player: FakeSplitPlayer, to: number) => {
  while (player.t < to) {
    player.t = Math.min(to, player.t + 1);
    await looks();
  }
};

const slider = (name: string) => screen.getByRole('slider', { name }) as HTMLInputElement;

describe('YoutubePlayerScreen click and sounds', () => {
  it('applies default mix on open when song.mix is missing', async () => {
    const { player } = await setup();

    expect(player.setLevels).toHaveBeenCalledTimes(1);
    expect(player.setLevels).toHaveBeenCalledWith(DEFAULT_MIX.levels);
    expect(player.setClick).toHaveBeenCalledTimes(1);
    expect(player.setClick).toHaveBeenCalledWith(0);
  });

  it('applies stored song.mix levels and click on open, and silences click without beats', async () => {
    const mix: SongMix = {
      levels: { vocals: 75, bass: 50 },
      click: true,
      clickLevel: 80,
    };

    const withBeats = await setup({ song: { mix }, hasBeats: true });
    expect(withBeats.player.setLevels).toHaveBeenLastCalledWith(mix.levels);
    expect(withBeats.player.setClick).toHaveBeenLastCalledWith(80);
    expect(screen.getByRole('button', { name: 'Click' }).getAttribute('aria-pressed')).toBe('true');
    withBeats.unmount();

    const withoutBeats = await setup({ song: { mix }, hasBeats: false });
    expect(withoutBeats.player.setLevels).toHaveBeenLastCalledWith(mix.levels);
    expect(withoutBeats.player.setClick).toHaveBeenLastCalledWith(0);
    expect(screen.queryByRole('button', { name: 'Click' })).toBeNull();
  });

  it('reapplies stored and updated mix after Try again', async () => {
    let rejectFirst!: (err: Error) => void;
    const first = new FakeSplitPlayer();
    first.ready = new Promise<void>((_, rej) => {
      rejectFirst = rej;
    });
    const second = new FakeSplitPlayer();
    const initialMix: SongMix = {
      levels: { vocals: 70, guitar: 40 },
      click: false,
      clickLevel: 75,
    };

    const { split } = await setup({
      player: first,
      song: { mix: initialMix },
      hasBeats: true,
      waitReady: false,
    });
    await act(async () => {
      rejectFirst(new Error('unavailable'));
      await Promise.resolve();
    });
    expect(first.setLevels).toHaveBeenLastCalledWith(initialMix.levels);
    expect(first.setClick).toHaveBeenLastCalledWith(0);
    expect(screen.getByRole('alert').textContent).toContain("can't play here");

    // Toggle Click on before retrying; the reopened player receives the updated mix.
    fireEvent.click(screen.getByRole('button', { name: 'Click' }));
    split?.open.mockReturnValue(second);

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await act(async () => undefined);
    await waitFor(() =>
      expect(screen.getByRole('slider', { name: 'Loop end B' }).getAttribute('aria-valuemax')).toBe('240'),
    );

    expect(second.setLevels).toHaveBeenCalledWith(initialMix.levels);
    expect(second.setClick).toHaveBeenCalledWith(75);
  });

  it('hides Click and Sounds without split, and hides Click when hasBeats is false or omitted', async () => {
    const normal = await setup({ withSplit: false });
    expect(screen.queryByRole('button', { name: 'Click' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Sounds' })).toBeNull();
    normal.unmount();

    for (const hasBeats of [false, 'omit'] as const) {
      const noBeats = await setup({ hasBeats });
      expect(screen.queryByRole('button', { name: 'Click' })).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Sounds' }));
      expect(screen.getByRole('dialog', { name: 'Sounds' })).toBeTruthy();
      expect(screen.getByText('STEM found no beats in this song, so there is no click.')).toBeTruthy();
      expect(screen.queryByRole('slider', { name: 'Click' })).toBeNull();
      noBeats.unmount();
    }
  });

  it('toggles Click from the bar, updates player, persists mix, and restores click level if 0', async () => {
    const { player, library } = await setup({
      song: { mix: { levels: { vocals: 85 }, click: false, clickLevel: 70 } },
      hasBeats: true,
    });
    const clickBtn = screen.getByRole('button', { name: 'Click' });
    expect(clickBtn.getAttribute('aria-pressed')).toBe('false');

    fireEvent.click(clickBtn);
    expect(clickBtn.getAttribute('aria-pressed')).toBe('true');
    expect(player.setClick).toHaveBeenLastCalledWith(70);
    expect(library.update).toHaveBeenLastCalledWith(
      expect.objectContaining({
        mix: { levels: { vocals: 85 }, click: true, clickLevel: 70 },
      }),
    );

    fireEvent.click(clickBtn);
    expect(clickBtn.getAttribute('aria-pressed')).toBe('false');
    expect(player.setClick).toHaveBeenLastCalledWith(0);
    expect(library.update).toHaveBeenLastCalledWith(
      expect.objectContaining({
        mix: { levels: { vocals: 85 }, click: false, clickLevel: 70 },
      }),
    );
  });

  it('restores default clickLevel when toggling Click on from clickLevel 0', async () => {
    const { player, library } = await setup({
      song: { mix: { levels: {}, click: true, clickLevel: 0 } },
      hasBeats: true,
    });
    const clickBtn = screen.getByRole('button', { name: 'Click' });
    expect(clickBtn.getAttribute('aria-pressed')).toBe('false');

    fireEvent.click(clickBtn);
    expect(clickBtn.getAttribute('aria-pressed')).toBe('true');
    expect(player.setClick).toHaveBeenLastCalledWith(DEFAULT_MIX.clickLevel);
    expect(library.update).toHaveBeenLastCalledWith(
      expect.objectContaining({
        mix: { levels: {}, click: true, clickLevel: DEFAULT_MIX.clickLevel },
      }),
    );
  });

  it('previews sliders on the player only, commits once on release, and keeps slider in motion across poll ticks when song.mix is missing', async () => {
    const { player, library } = await setup({ hasBeats: true, pollMs: 10 });
    (library.update as ReturnType<typeof vi.fn>).mockClear();

    fireEvent.click(screen.getByRole('button', { name: 'Sounds' }));
    expect(screen.getByRole('dialog', { name: 'Sounds' })).toBeTruthy();

    const vocals = slider('Vocals');
    fireEvent.input(vocals, { target: { value: '45' } });
    expect(player.setLevels).toHaveBeenLastCalledWith({ vocals: 45 });
    expect(library.update).not.toHaveBeenCalled();

    // Advance playback clock so YoutubePlayerScreen re-renders while song.mix is still missing.
    player.t = 12;
    await looks();
    player.t = 13;
    await looks();

    // Passing DEFAULT_MIX itself keeps SoundsSheet's draft slider intact.
    expect(slider('Vocals').value).toBe('45');
    expect(library.update).not.toHaveBeenCalled();

    fireEvent.pointerUp(vocals);
    expect(library.update).toHaveBeenCalledTimes(1);
    expect(library.update).toHaveBeenLastCalledWith(
      expect.objectContaining({
        mix: { levels: { vocals: 45 }, click: false, clickLevel: DEFAULT_MIX.clickLevel },
      }),
    );

    // Click slider in SoundsSheet previews to player.setClick, commits once, and syncs the bar button.
    const clickSlider = slider('Click');
    fireEvent.input(clickSlider, { target: { value: '85' } });
    expect(player.setClick).toHaveBeenLastCalledWith(85);
    expect(library.update).toHaveBeenCalledTimes(1);

    fireEvent.pointerUp(clickSlider);
    expect(library.update).toHaveBeenCalledTimes(2);
    expect(library.update).toHaveBeenLastCalledWith(
      expect.objectContaining({
        mix: { levels: { vocals: 45 }, click: true, clickLevel: 85 },
      }),
    );
    expect(screen.getByRole('button', { name: 'Click' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('restores persisted mix on player if Sounds sheet closes with an uncommitted preview', async () => {
    const stored: SongMix = { levels: { vocals: 90 }, click: true, clickLevel: 65 };
    const { player, library } = await setup({ song: { mix: stored }, hasBeats: true });
    (library.update as ReturnType<typeof vi.fn>).mockClear();

    fireEvent.click(screen.getByRole('button', { name: 'Sounds' }));
    const vocals = slider('Vocals');
    fireEvent.input(vocals, { target: { value: '20' } });
    expect(player.setLevels).toHaveBeenLastCalledWith({ vocals: 20 });
    expect(library.update).not.toHaveBeenCalled();

    fireEvent.keyDown(screen.getByRole('dialog', { name: 'Sounds' }), { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Sounds' })).toBeNull();
    expect(library.update).not.toHaveBeenCalled();
    expect(player.setLevels).toHaveBeenLastCalledWith({ vocals: 90 });
    expect(player.setClick).toHaveBeenLastCalledWith(65);
  });

  it('shares the Drums switch between the bar and SoundsSheet, and resets mix without touching drums', async () => {
    const { player, split, library } = await setup({ drums: false, hasBeats: true });
    const barDrums = screen.getByRole('checkbox', { name: 'Drums' });
    expect(barDrums).toHaveProperty('checked', false);

    fireEvent.click(screen.getByRole('button', { name: 'Sounds' }));
    expect(screen.getByRole('button', { name: 'Mute Drums' }).getAttribute('aria-pressed')).toBe('true');

    // Dragging Drums slider above 0 while drums are off turns Drums on and preserves the drag.
    const drumsSlider = slider('Drums');
    fireEvent.input(drumsSlider, { target: { value: '55' } });
    expect(barDrums).toHaveProperty('checked', true);
    expect(player.setDrums).toHaveBeenLastCalledWith(true);
    expect(split?.onDrums).toHaveBeenLastCalledWith(true);
    expect(slider('Drums').value).toBe('55');
    expect(library.update).not.toHaveBeenCalled();

    fireEvent.pointerUp(drumsSlider);
    expect(library.update).toHaveBeenLastCalledWith(
      expect.objectContaining({
        mix: { levels: { drums: 55 }, click: false, clickLevel: DEFAULT_MIX.clickLevel },
      }),
    );

    // Muting Drums in SoundsSheet turns off the bar switch.
    fireEvent.click(screen.getByRole('button', { name: 'Mute Drums' }));
    expect(barDrums).toHaveProperty('checked', false);
    expect(player.setDrums).toHaveBeenLastCalledWith(false);
    expect(split?.onDrums).toHaveBeenLastCalledWith(false);

    // Toggling Drums in the bar updates the sheet.
    fireEvent.click(barDrums);
    expect(barDrums).toHaveProperty('checked', true);
    expect(screen.getByRole('button', { name: 'Mute Drums' }).getAttribute('aria-pressed')).toBe('false');

    // Reset restores DEFAULT_MIX and leaves drums on.
    split?.onDrums.mockClear();
    player.setDrums.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
    expect(player.setLevels).toHaveBeenLastCalledWith(DEFAULT_MIX.levels);
    expect(player.setClick).toHaveBeenLastCalledWith(0);
    expect(library.update).toHaveBeenLastCalledWith(expect.objectContaining({ mix: DEFAULT_MIX }));
    expect(split?.onDrums).not.toHaveBeenCalled();
    expect(player.setDrums).not.toHaveBeenCalled();
    expect(barDrums).toHaveProperty('checked', true);
  });

  it('closes only SoundsSheet on Escape while in fill screen', async () => {
    await setup({ hasBeats: true });
    const main = screen.getByRole('main');

    fireEvent.click(screen.getByRole('button', { name: 'Fill screen' }));
    expect(main.getAttribute('data-fill')).toBe('true');

    fireEvent.click(screen.getByRole('button', { name: 'All settings' }));
    fireEvent.click(screen.getByRole('button', { name: 'Sounds' }));
    const dialog = screen.getByRole('dialog', { name: 'Sounds' });
    fireEvent.keyDown(dialog, { key: 'Escape' });

    expect(screen.queryByRole('dialog', { name: 'Sounds' })).toBeNull();
    expect(main.getAttribute('data-fill')).toBe('true');
  });

  it('with Count-in on, counts with the metronome while the split player is paused, then resumes the song with its click', async () => {
    const { player, engine } = await setup({
      hasBeats: true,
      song: {
        bpm: 100,
        lastPercent: 50,
        loop: { kind: 'time', startSec: 10, endSec: 12 },
        mix: { levels: { vocals: 80 }, click: true, clickLevel: 65 },
      },
    });

    expect(player.setClick).toHaveBeenLastCalledWith(65);

    fireEvent.click(screen.getByRole('checkbox', { name: 'Loop' }));
    fireEvent.click(screen.getByRole('button', { name: 'Song options' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Count-in' }));
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));

    expect(player.setLoop).toHaveBeenLastCalledWith(null);

    player.t = 10;
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    await looks();
    await playTo(player, 11.9);

    player.play.mockClear();
    player.pause.mockClear();
    player.setClick.mockClear();
    player.t = 12.1;

    await waitFor(() => expect(engine.start).toHaveBeenCalledTimes(1));
    expect(engine.start).toHaveBeenCalledWith(expect.objectContaining({ bpm: 50 }));
    expect(player.seek).toHaveBeenLastCalledWith(10);
    expect(player.pause).toHaveBeenCalled();
    expect(player.play).not.toHaveBeenCalled();
    expect(player.setClick).not.toHaveBeenCalled();

    act(() => engine.emit({ bar: 0, pulse: 2, sub: 0 }));
    expect(document.querySelector('.stage-count')?.textContent).toBe('3');
    expect(player.play).not.toHaveBeenCalled();

    act(() => engine.emit({ bar: 1, pulse: 0, sub: 0 }));
    expect(engine.stop).toHaveBeenCalled();
    expect(player.play).toHaveBeenCalledTimes(1);
    expect(player.setClick).not.toHaveBeenCalledWith(0);
  });
});

describe('StemSongScreen passes hasBeats from StemSong.beats', () => {
  const makeStemLibrary = (initial: Song): StemLibrary => {
    let songs = [initial];
    return {
      loaded: true,
      get songs() {
        return songs;
      },
      importFile: vi.fn(),
      addYoutube: vi.fn(),
      fill: vi.fn(async () => undefined),
      rename: vi.fn(async (id: string, title: string) => {
        songs = songs.map((s) => (s.id === id ? { ...s, title } : s));
      }),
      update: vi.fn(async (next: Song) => {
        songs = songs.map((s) => (s.id === next.id ? next : s));
      }),
      setFound: vi.fn(async () => undefined),
      setStem: vi.fn(async (songId: string, stem: SongStem | null) => {
        songs = songs.map((s) => (s.id === songId ? { ...s, stem } : s));
      }),
      remove: vi.fn(),
      touch: vi.fn(async () => undefined),
      file: vi.fn(async () => undefined),
    };
  };

  const renderStemScreen = async (beats: StemSong['beats']) => {
    const song = songRow('y', {
      title: 'Rosanna',
      kind: 'youtube',
      fileId: null,
      fileName: null,
      youtubeId: 'dQw4w9WgXcQ',
      stem: { id: 'stem-1', drums: false, ready: true },
    });
    const library = makeStemLibrary(song);
    const api = fakeStemApi(stemSong({ id: 'stem-1', beats }));
    const stem = fakeStem({ api });
    const f = fakeFactories();
    const splitPlayer = new FakeSplitPlayer();
    f.factories.split = vi.fn(() => splitPlayer);

    const view = render(
      <StemSongScreen
        song={song}
        library={library}
        stem={stem}
        players={f.factories}
        engine={new FakeEngine()}
        exercises={[]}
        onBack={vi.fn()}
        onOpenExercise={vi.fn()}
        pollMs={10}
      />,
    );

    await waitFor(() => expect(f.factories.split).toHaveBeenCalledTimes(1));
    await act(async () => undefined);
    return { library, splitPlayer, unmount: view.unmount };
  };

  it('enables Click in the bar and SoundsSheet when StemSong has beats', async () => {
    const { splitPlayer, library, unmount } = await renderStemScreen([
      [0.5, 1],
      [1.0, 0],
    ]);

    const clickBtn = screen.getByRole('button', { name: 'Click' });
    expect(clickBtn.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(clickBtn);
    expect(splitPlayer.setClick).toHaveBeenLastCalledWith(DEFAULT_MIX.clickLevel);
    expect(library.update).toHaveBeenLastCalledWith(
      expect.objectContaining({
        mix: { levels: {}, click: true, clickLevel: DEFAULT_MIX.clickLevel },
      }),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Sounds' }));
    expect(screen.getByRole('slider', { name: 'Click' })).toBeTruthy();
    unmount();
  });

  it('omits Click when StemSong.beats is empty or missing', async () => {
    const cases: StemSong['beats'][] = [[], undefined];
    for (const beats of cases) {
      const { unmount } = await renderStemScreen(beats);
      expect(screen.queryByRole('button', { name: 'Click' })).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Sounds' }));
      expect(screen.getByText('STEM found no beats in this song, so there is no click.')).toBeTruthy();
      expect(screen.queryByRole('slider', { name: 'Click' })).toBeNull();
      unmount();
    }
  });
});
