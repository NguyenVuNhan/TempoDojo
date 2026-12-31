import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Song, SongStem } from '@tempodojo/core-songlab';
import type { StemSong } from '@tempodojo/stem-player';
import { FakeEngine } from '../metronome/test-utils';
import { StemSongScreen } from '../stem/StemSongScreen';
import { FakeSplitPlayer, fakeStem, fakeStemApi, stemSong } from '../stem/test-utils';
import { fakeFactories, songRow } from './test-utils';
import type { SongLibrary, StemLibrary } from './types';
import { YoutubePlayerScreen } from './YoutubePlayerScreen';

type Beats = [t: number, down: 0 | 1][];

/** Beats on a 0.02 s grid, like STEM returns. */
function makeBeats(...parts: { bpm: number; beats: number; bar?: number }[]): Beats {
  const beats: Beats = [];
  let t = 1;
  for (const { bpm, beats: count, bar = 4 } of parts) {
    for (let i = 0; i < count; i++) {
      beats.push([Math.round(t * 50) / 50, i % bar === 0 ? 1 : 0]);
      t += 60 / bpm;
    }
  }
  return beats;
}

const twoTempoBeats = makeBeats(
  { bpm: 75, beats: 60 },
  { bpm: 150, beats: 60 },
  { bpm: 194, beats: 400 },
);

const doubledBeats = makeBeats({ bpm: 200, beats: 240, bar: 6 });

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
  beats?: StemSong['beats'];
  shift?: number;
  player?: FakeSplitPlayer;
  pollMs?: number;
}

const setup = async (opts: SetupOptions = {}) => {
  const song = songRow('y', {
    title: 'Tempo Song',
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
  const split = {
    open: vi.fn(() => player),
    drums: false,
    hasBeats: Boolean(opts.beats?.length),
    beats: opts.beats,
    shift: opts.shift,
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

  await act(async () => undefined);
  await waitFor(() =>
    expect(screen.getByRole('slider', { name: 'Loop end B' }).getAttribute('aria-valuemax')).toBe('240'),
  );

  return { ...f, song, library, engine, player, split, unmount: view.unmount };
};

const looks = () => act(() => new Promise<void>((r) => setTimeout(r, 40)));

const playTo = async (player: FakeSplitPlayer, to: number) => {
  while (player.t < to) {
    player.t = Math.min(to, player.t + 1);
    await looks();
  }
};

const headBpm = () => document.querySelector('.song-bpm-value')?.textContent ?? null;

const openSheet = (name: 'Speed' | 'Song options') =>
  fireEvent.click(screen.getByRole('button', { name: name === 'Speed' ? /^Speed/ : name }));

describe('YoutubePlayerScreen following tempo', () => {
  it('looks up the tempo in the time of the sound when the video starts later', async () => {
    // The slow part lasts until 73 s of the sound, which is 103 s of the video.
    const { player } = await setup({ beats: twoTempoBeats, shift: 30, song: { bpm: null } });
    player.t = 95;
    await looks();
    expect(headBpm()).toBe('75');
    player.t = 160;
    await looks();
    expect(headBpm()).toBe('97');
  });

  it('typing the BPM as it is felt takes the doubling back', async () => {
    const { library } = await setup({ beats: doubledBeats, song: { bpm: 100, doubleBeats: true } });
    expect(headBpm()).toBe('200');
    openSheet('Song options');
    const field = screen.getByLabelText('Song BPM');
    fireEvent.change(field, { target: { value: '100' } });
    fireEvent.blur(field);
    expect(headBpm()).toBe('100');
    expect(library.update).toHaveBeenLastCalledWith(expect.objectContaining({ bpm: 100, doubleBeats: false }));
  });

  it('changes the head BPM when the song moves from a 75 BPM part to a 97 BPM part, and with the speed', async () => {
    const { player } = await setup({ beats: twoTempoBeats, song: { bpm: null } });

    player.t = 20;
    await looks();
    expect(headBpm()).toBe('75');

    player.t = 130;
    await looks();
    expect(headBpm()).toBe('97');

    openSheet('Speed');
    fireEvent.keyDown(screen.getByRole('slider', { name: 'Speed' }), { key: 'Home' });
    expect(headBpm()).toBe('49');

    player.t = 20;
    await looks();
    expect(headBpm()).toBe('38');
  });

  it('doubles head, Song BPM field and split player when Count twice as fast is checked, and applies stored doubleBeats on open', async () => {
    const { player, library, unmount } = await setup({
      beats: doubledBeats,
      song: { bpm: 100 },
    });

    player.t = 20;
    await looks();

    expect(player.setDouble).toHaveBeenCalledTimes(1);
    expect(player.setDouble).toHaveBeenLastCalledWith(false);
    expect(headBpm()).toBe('100');

    openSheet('Song options');
    const bpmField = screen.getByRole('spinbutton', { name: 'Song BPM' }) as HTMLInputElement;
    expect(bpmField.value).toBe('100');
    expect(screen.getByText('Follows the music.')).toBeTruthy();

    const doubleCheck = screen.getByRole('checkbox', { name: 'Count twice as fast' });
    expect(doubleCheck).toHaveProperty('checked', false);

    fireEvent.click(doubleCheck);
    expect(doubleCheck).toHaveProperty('checked', true);
    expect(player.setDouble).toHaveBeenLastCalledWith(true);
    expect(library.update).toHaveBeenLastCalledWith(expect.objectContaining({ doubleBeats: true }));
    expect(headBpm()).toBe('200');
    expect(bpmField.value).toBe('200');

    // Leaving the doubled field without changing the number stays following.
    vi.mocked(library.update).mockClear();
    fireEvent.blur(bpmField);
    expect(library.update).not.toHaveBeenCalled();
    expect(screen.getByText('Follows the music.')).toBeTruthy();

    fireEvent.click(doubleCheck);
    expect(doubleCheck).toHaveProperty('checked', false);
    expect(player.setDouble).toHaveBeenLastCalledWith(false);
    expect(library.update).toHaveBeenLastCalledWith(expect.objectContaining({ doubleBeats: false }));
    expect(headBpm()).toBe('100');
    expect(bpmField.value).toBe('100');
    unmount();

    // Opening with stored doubleBeats: true passes true to setDouble on open.
    const reopened = await setup({
      beats: doubledBeats,
      song: { bpm: 100, doubleBeats: true },
    });
    reopened.player.t = 20;
    await looks();
    expect(reopened.player.setDouble).toHaveBeenCalledWith(true);
    expect(headBpm()).toBe('200');
    openSheet('Song options');
    expect((screen.getByRole('spinbutton', { name: 'Song BPM' }) as HTMLInputElement).value).toBe('200');
    expect(screen.getByRole('checkbox', { name: 'Count twice as fast' })).toHaveProperty('checked', true);
  });

  it('typing a number fixes the BPM, emptying follows again, and tap tempo fixes the BPM', async () => {
    const { player, library } = await setup({ beats: twoTempoBeats, song: { bpm: 97 } });

    player.t = 20;
    await looks();
    expect(headBpm()).toBe('75');

    openSheet('Song options');
    const bpmField = screen.getByRole('spinbutton', { name: 'Song BPM' }) as HTMLInputElement;
    expect(bpmField.value).toBe('97');
    expect(screen.getByText('Follows the music.')).toBeTruthy();
    expect(screen.getByRole('checkbox', { name: 'Count twice as fast' })).toBeTruthy();

    fireEvent.change(bpmField, { target: { value: '130' } });
    fireEvent.blur(bpmField);
    expect(library.update).toHaveBeenLastCalledWith(expect.objectContaining({ bpm: 130 }));
    expect(screen.getByText('Fixed. Empty the field to follow the music.')).toBeTruthy();
    expect(screen.queryByRole('checkbox', { name: 'Count twice as fast' })).toBeNull();
    expect(headBpm()).toBe('130');

    // Emptying and leaving makes the song follow again and stores the not-doubled feltBpm.
    fireEvent.change(bpmField, { target: { value: '' } });
    fireEvent.blur(bpmField);
    expect(library.update).toHaveBeenLastCalledWith(expect.objectContaining({ bpm: 97 }));
    expect(screen.getByText('Follows the music.')).toBeTruthy();
    expect(screen.getByRole('checkbox', { name: 'Count twice as fast' })).toBeTruthy();
    expect(bpmField.value).toBe('97');
    expect(headBpm()).toBe('75');

    // Tap tempo fixes the BPM.
    const tapBtn = screen.getByRole('button', { name: /Tap/i });
    const now = vi.spyOn(performance, 'now');
    now.mockReturnValue(1000);
    fireEvent.pointerDown(tapBtn);
    now.mockReturnValue(1500);
    fireEvent.pointerDown(tapBtn);
    now.mockRestore();
    expect(library.update).toHaveBeenLastCalledWith(expect.objectContaining({ bpm: 120 }));
    expect(screen.getByText('Fixed. Empty the field to follow the music.')).toBeTruthy();
    expect(headBpm()).toBe('120');
  });

  it('count-in uses the tempo at loop A times speed and is allowed when song.bpm is null', async () => {
    const { player, engine } = await setup({
      beats: twoTempoBeats,
      song: {
        bpm: null,
        lastPercent: 50,
        loop: { kind: 'time', startSec: 20, endSec: 22 },
      },
    });

    openSheet('Song options');
    const countIn = screen.getByRole('checkbox', { name: 'Count-in' });
    expect(countIn).toHaveProperty('disabled', false);
    expect(screen.queryByText("Add the song's BPM to count in.")).toBeNull();
    fireEvent.click(countIn);
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));

    fireEvent.click(screen.getByRole('checkbox', { name: 'Loop' }));
    expect(player.setLoop).toHaveBeenLastCalledWith(null);

    player.t = 20;
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    await looks();
    await playTo(player, 21.9);

    player.t = 22.1;
    await waitFor(() => expect(engine.start).toHaveBeenCalledTimes(1));
    expect(engine.start).toHaveBeenLastCalledWith(expect.objectContaining({ bpm: 38 }));
    act(() => engine.emit({ bar: 1, pulse: 0, sub: 0 }));
  });

  it('count-in uses 97 BPM when loop A is in the 97 BPM part', async () => {
    const { player, engine } = await setup({
      beats: twoTempoBeats,
      song: {
        bpm: null,
        lastPercent: 100,
        loop: { kind: 'time', startSec: 130, endSec: 132 },
      },
    });

    openSheet('Song options');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Count-in' }));
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Loop' }));

    player.t = 130;
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    await looks();
    await playTo(player, 131.9);

    player.t = 132.1;
    await waitFor(() => expect(engine.start).toHaveBeenCalledTimes(1));
    expect(engine.start).toHaveBeenLastCalledWith(expect.objectContaining({ bpm: 97 }));
  });
});

describe('StemSongScreen passes beats to YoutubePlayerScreen', () => {
  it('follows the music from StemSong.beats', async () => {
    const song = songRow('y', {
      title: 'Tempo Song',
      kind: 'youtube',
      fileId: null,
      fileName: null,
      youtubeId: 'dQw4w9WgXcQ',
      bpm: null,
      stem: { id: 'stem-1', drums: false, ready: true },
    });
    let songs = [song];
    const library: StemLibrary = {
      loaded: true,
      get songs() {
        return songs;
      },
      importFile: vi.fn(),
      addYoutube: vi.fn(),
      fill: vi.fn(async (songId, found) => {
        songs = songs.map((s) => (s.id === songId ? { ...s, bpm: found.bpm ?? s.bpm } : s));
      }),
      rename: vi.fn(async (songId: string, title: string) => {
        songs = songs.map((s) => (s.id === songId ? { ...s, title } : s));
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
    const api = fakeStemApi(stemSong({ id: 'stem-1', beats: twoTempoBeats }));
    const stem = fakeStem({ api });
    const f = fakeFactories();
    const splitPlayer = new FakeSplitPlayer();
    f.factories.split = vi.fn(() => splitPlayer);

    render(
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
    splitPlayer.t = 20;
    await looks();
    expect(headBpm()).toBe('75');

    splitPlayer.t = 130;
    await looks();
    expect(headBpm()).toBe('97');
  });
});
