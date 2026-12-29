import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Song, SongStem } from '@tempodojo/core-songlab';
import { AWAY, StemError, type StemSong } from '@tempodojo/stem-player';
import { FakeEngine } from '../metronome/test-utils';
import { fakeFactories, memorySongRepos, songRow } from '../songs/test-utils';
import type { StemLibrary } from '../songs/types';
import { useSongs } from '../songs/useSongs';
import { FakeSplitPlayer, fakeStem, fakeStemApi, stemSong } from './test-utils';
import { StemSongScreen } from './StemSongScreen';
import type { Stem } from './types';

function makeYoutubeSong(patch: Partial<Song> = {}): Song {
  return songRow('y', {
    title: 'Rosanna',
    kind: 'youtube',
    fileId: null,
    fileName: null,
    youtubeId: 'dQw4w9WgXcQ',
    stem: { id: 'stem-1', drums: false, ready: true },
    ...patch,
  });
}

function makeLibrary(initialSong: Song) {
  let songs = [initialSong];
  const library: StemLibrary = {
    loaded: true,
    get songs() {
      return songs;
    },
    importFile: vi.fn(),
    addYoutube: vi.fn(),
    fill: vi.fn().mockResolvedValue(undefined),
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
  return library;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

interface SetupOptions {
  song?: Partial<Song>;
  stem?: Partial<Stem>;
  api?: ReturnType<typeof fakeStemApi>;
  splitPlayers?: FakeSplitPlayer[];
  library?: StemLibrary;
}

function setup(opts: SetupOptions = {}) {
  const song = makeYoutubeSong(opts.song);
  const library = opts.library ?? makeLibrary(song);
  const api = opts.api ?? fakeStemApi(stemSong({ id: song.stem?.id ?? 'stem-1' }));
  const stem = fakeStem({ api, ...opts.stem });
  const engine = new FakeEngine();
  const f = fakeFactories();
  const playersList = opts.splitPlayers ?? [new FakeSplitPlayer()];
  let splitIndex = 0;
  const splitFactory = vi.fn(() => {
    const p = playersList[Math.min(splitIndex, playersList.length - 1)];
    splitIndex += 1;
    return p;
  });
  f.factories.split = splitFactory;
  const onBack = vi.fn();
  const onOpenExercise = vi.fn();

  const renderTree = (override?: { song?: Song; stem?: Stem; library?: StemLibrary }) => (
    <StemSongScreen
      song={override?.song ?? song}
      library={override?.library ?? library}
      stem={override?.stem ?? stem}
      players={f.factories}
      engine={engine}
      exercises={[]}
      onBack={onBack}
      onOpenExercise={onOpenExercise}
      pollMs={10}
    />
  );

  const view = render(renderTree());

  return {
    ...f,
    song,
    library,
    api,
    stem,
    engine,
    splitFactory,
    splitPlayer: playersList[0],
    onBack,
    rerenderWith: (override?: { song?: Song; stem?: Stem; library?: StemLibrary }) =>
      view.rerender(renderTree(override)),
    unmount: view.unmount,
    container: view.container,
  };
}

function noteEl(): HTMLElement | null {
  return document.querySelector('.stem-note');
}

afterEach(() => {
  vi.useRealTimers();
});

describe('StemSongScreen', () => {
  it('rule 1: opens normal video with no message and no request when access is not on', async () => {
    for (const access of [
      { kind: 'loading' as const },
      { kind: 'off' as const },
      { kind: 'signed-out' as const },
    ]) {
      const { api, factories, splitFactory, unmount } = setup({ stem: { access } });
      await act(async () => undefined);

      expect(api.song).not.toHaveBeenCalled();
      expect(api.add).not.toHaveBeenCalled();
      expect(factories.video).toHaveBeenCalledWith(expect.any(HTMLElement), 'dQw4w9WgXcQ');
      expect(splitFactory).not.toHaveBeenCalled();
      expect(noteEl()).toBeNull();
      unmount();
    }
  });

  it('rule 1: opens normal video with no message and no request when song has no stem, and decides once', async () => {
    const { api, factories, splitFactory, stem, rerenderWith } = setup({
      song: { stem: null },
      stem: { access: { kind: 'on', name: 'Max' } },
    });
    await act(async () => undefined);

    expect(api.song).not.toHaveBeenCalled();
    expect(factories.video).toHaveBeenCalledTimes(1);
    expect(splitFactory).not.toHaveBeenCalled();
    expect(noteEl()).toBeNull();

    rerenderWith({ stem: { ...stem, access: { kind: 'on', name: 'Max' } } });
    await act(async () => undefined);
    expect(api.song).not.toHaveBeenCalled();
  });

  it('rule 2: shows Back, title, status, and Play the normal video while waiting; clicking it opens normal video without a message', async () => {
    const pending = deferred<StemSong>();
    const api = fakeStemApi();
    api.song.mockReturnValue(pending.promise);

    const { factories, splitFactory, library, onBack } = setup({
      api,
      song: { title: 'Africa', stem: { id: 'stem-1', drums: false, ready: false } },
    });

    expect(screen.getByRole('button', { name: 'Back' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Africa' })).toBeTruthy();
    expect(screen.getByRole('status').textContent).toBe('Getting the song without drums…');
    const normalBtn = screen.getByRole('button', { name: 'Play the normal video' });
    expect(normalBtn).toBeTruthy();
    expect(factories.video).not.toHaveBeenCalled();
    expect(splitFactory).not.toHaveBeenCalled();
    expect(onBack).not.toHaveBeenCalled();

    fireEvent.click(normalBtn);
    await act(async () => undefined);

    expect(factories.video).toHaveBeenCalledTimes(1);
    expect(splitFactory).not.toHaveBeenCalled();
    expect(noteEl()).toBeNull();

    // Late resolution after switching to normal does nothing.
    await act(async () => {
      pending.resolve(stemSong({ id: 'stem-1', status: 'ready' }));
      await Promise.resolve();
    });
    expect(splitFactory).not.toHaveBeenCalled();
    expect(library.setStem).not.toHaveBeenCalled();
  });

  it('rule 2 + 3: retries 502 (away) for 20 s then opens split without a message when ready', async () => {
    vi.useFakeTimers();
    const start = Date.now();
    const readySong = stemSong({ id: 'stem-1', status: 'ready' });
    const api = fakeStemApi(readySong);
    api.song.mockImplementation(async () => {
      if (Date.now() - start < 20_000) {
        throw new StemError('away', AWAY);
      }
      return readySong;
    });

    const { splitFactory, factories, library } = setup({
      api,
      song: { stem: { id: 'stem-1', drums: false, ready: false } },
    });

    expect(screen.getByRole('status').textContent).toBe('Getting the song without drums…');

    await act(async () => {
      await vi.advanceTimersByTimeAsync(25_000);
    });

    expect(splitFactory).toHaveBeenCalledTimes(1);
    expect(splitFactory).toHaveBeenCalledWith(expect.any(HTMLElement), readySong, false, api);
    expect(factories.video).not.toHaveBeenCalled();
    expect(noteEl()).toBeNull();
    expect(library.setStem).toHaveBeenCalledWith('y', { id: 'stem-1', drums: false, ready: true });
  });

  it('rule 3: ready with frames > 0 does not call setStem when ready is already true', async () => {
    const readySong = stemSong({ id: 'stem-1', status: 'ready', frames: 44100 * 10 });
    const api = fakeStemApi(readySong);
    const { splitFactory, library } = setup({
      api,
      song: { stem: { id: 'stem-1', drums: false, ready: true } },
    });

    await waitFor(() => expect(splitFactory).toHaveBeenCalledTimes(1));
    expect(library.setStem).not.toHaveBeenCalled();
    expect(noteEl()).toBeNull();
  });

  it('rule 3: ready with frames === 0 shows the failed note and does not store ready: true', async () => {
    const emptySong = stemSong({ id: 'stem-1', status: 'ready', frames: 0 });
    const api = fakeStemApi(emptySong);
    const { splitFactory, factories, library } = setup({
      api,
      song: { stem: { id: 'stem-1', drums: false, ready: false } },
    });

    await waitFor(() => expect(factories.video).toHaveBeenCalledTimes(1));
    expect(splitFactory).not.toHaveBeenCalled();
    expect(library.setStem).not.toHaveBeenCalled();
    const note = noteEl();
    expect(note).not.toBeNull();
    expect(note?.querySelector('p')?.textContent).toBe(
      'Taking out the drums failed. This is the normal video.',
    );
    expect(note?.querySelectorAll('button').length).toBe(0);
  });

  it.each(['waiting', 'downloading', 'splitting'] as const)(
    'table row %s: opens normal video with in-progress note and no buttons',
    async (status) => {
      const api = fakeStemApi(stemSong({ id: 'stem-1', status, frames: 0 }));
      const { factories, splitFactory } = setup({ api });

      await waitFor(() => expect(factories.video).toHaveBeenCalledTimes(1));
      expect(splitFactory).not.toHaveBeenCalled();
      const note = noteEl();
      expect(note?.querySelector('p')?.textContent).toBe(
        'The drums are still being taken out. This is the normal video.',
      );
      expect(note?.querySelectorAll('button').length).toBe(0);
    },
  );

  it('table row failed: opens normal video with failed note and no buttons', async () => {
    const api = fakeStemApi(stemSong({ id: 'stem-1', status: 'failed', frames: 0 }));
    const { factories, splitFactory } = setup({ api });

    await waitFor(() => expect(factories.video).toHaveBeenCalledTimes(1));
    expect(splitFactory).not.toHaveBeenCalled();
    const note = noteEl();
    expect(note?.querySelector('p')?.textContent).toBe(
      'Taking out the drums failed. This is the normal video.',
    );
    expect(note?.querySelectorAll('button').length).toBe(0);
  });

  it('table row away: opens normal video with away note, Try again, and Enter a code', async () => {
    vi.useFakeTimers();
    const api = fakeStemApi();
    api.song.mockRejectedValue(new StemError('away', AWAY));
    const { factories, splitFactory } = setup({ api });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(35_000);
    });

    expect(factories.video).toHaveBeenCalledTimes(1);
    expect(splitFactory).not.toHaveBeenCalled();
    const note = noteEl();
    expect(note?.querySelector('p')?.textContent).toBe(
      "STEM can't be reached right now. This is the normal video, with drums.",
    );
    const buttons = [...(note?.querySelectorAll('button') ?? [])].map((b) => b.textContent);
    expect(buttons).toEqual(['Try again', 'Enter a code']);
  });

  it('table row signed-out (on open): calls stem.signedOut() and shows signed-out note with Enter a code', async () => {
    const api = fakeStemApi();
    api.song.mockRejectedValue(new StemError('signed-out', 'Expired'));
    const { factories, splitFactory, stem } = setup({ api });

    await waitFor(() => expect(factories.video).toHaveBeenCalledTimes(1));
    expect(splitFactory).not.toHaveBeenCalled();
    expect(stem.signedOut).toHaveBeenCalledTimes(1);
    const note = noteEl();
    expect(note?.querySelector('p')?.textContent).toBe(
      'This device is no longer active. This is the normal video, with drums.',
    );
    const buttons = [...(note?.querySelectorAll('button') ?? [])].map((b) => b.textContent);
    expect(buttons).toEqual(['Enter a code']);
  });

  it('table row refused: shows STEM message plus suffix and Try again', async () => {
    const api = fakeStemApi();
    api.song.mockRejectedValue(new StemError('refused', 'This song is too long.'));
    const { factories, splitFactory } = setup({ api });

    await waitFor(() => expect(factories.video).toHaveBeenCalledTimes(1));
    expect(splitFactory).not.toHaveBeenCalled();
    const note = noteEl();
    expect(note?.querySelector('p')?.textContent).toBe(
      'This song is too long. This is the normal video.',
    );
    const buttons = [...(note?.querySelectorAll('button') ?? [])].map((b) => b.textContent);
    expect(buttons).toEqual(['Try again']);
  });

  it('table row broken: player lost broken switches to normal video with broken note and no buttons', async () => {
    const { splitPlayer, factories, splitFactory } = setup();
    await waitFor(() => expect(splitFactory).toHaveBeenCalledTimes(1));

    act(() => splitPlayer.emitState({ lost: 'broken' }));

    await waitFor(() => expect(factories.video).toHaveBeenCalledTimes(1));
    expect(splitPlayer.destroy).toHaveBeenCalledTimes(1);
    const note = noteEl();
    expect(note?.querySelector('p')?.textContent).toBe(
      "This device can't play the song without drums. This is the normal video.",
    );
    expect(note?.querySelectorAll('button').length).toBe(0);
  });

  it('rule 4: restored backup whose id STEM does not know gets a new one with loop and sections kept', async () => {
    const backupSong = makeYoutubeSong({
      id: 'backup-1',
      youtubeId: 'abc123XYZ90',
      loop: { kind: 'time', startSec: 12, endSec: 28 },
      sections: [
        {
          id: 'sec-1',
          name: 'Chorus',
          range: { kind: 'time', startSec: 12, endSec: 28 },
          bestCleanPercent: 90,
          exerciseId: null,
          fromFile: false,
        },
      ],
      stem: { id: 'old-backup-id', drums: true, ready: true },
    });

    const { repos, songs: songRepo } = memorySongRepos([backupSong]);
    const replacement = stemSong({
      id: 'fresh-stem-id',
      video: 'abc123XYZ90',
      status: 'ready',
      frames: 44100 * 180,
    });
    const api = fakeStemApi(replacement);
    api.song.mockRejectedValueOnce(new StemError('gone', 'Not found'));
    api.add.mockResolvedValueOnce(replacement);
    const stem = fakeStem({ api });
    const f = fakeFactories();
    const splitPlayer = new FakeSplitPlayer();
    const splitFactory = vi.fn(() => splitPlayer);
    f.factories.split = splitFactory;
    const engine = new FakeEngine();

    function Harness() {
      const library = useSongs(repos, f.factories.probeScore);
      if (!library.loaded) return null;
      return (
        <StemSongScreen
          song={backupSong}
          library={library}
          stem={stem}
          players={f.factories}
          engine={engine}
          exercises={[]}
          onBack={vi.fn()}
          onOpenExercise={vi.fn()}
          pollMs={10}
        />
      );
    }

    render(<Harness />);

    await waitFor(() => expect(splitFactory).toHaveBeenCalledTimes(1));
    expect(api.song).toHaveBeenCalledWith('old-backup-id');
    expect(api.add).toHaveBeenCalledTimes(1);
    expect(api.add).toHaveBeenCalledWith('abc123XYZ90');
    expect(splitFactory).toHaveBeenCalledWith(expect.any(HTMLElement), replacement, true, api);

    const saved = await songRepo.get('backup-1');
    expect(saved?.stem).toEqual({ id: 'fresh-stem-id', drums: true, ready: true });
    expect(saved?.loop).toEqual({ kind: 'time', startSec: 12, endSec: 28 });
    expect(saved?.sections).toEqual(backupSong.sections);
    expect(screen.getByText('A 0:12 · B 0:28')).toBeTruthy();
    expect(screen.getByRole('checkbox', { name: 'Drums' })).toHaveProperty('checked', true);
  });

  it('rule 4: a second gone counts as away', async () => {
    const api = fakeStemApi();
    api.song.mockRejectedValueOnce(new StemError('gone', 'Missing'));
    api.add.mockRejectedValueOnce(new StemError('gone', 'Still missing'));

    const { factories, splitFactory } = setup({ api });

    await waitFor(() => expect(factories.video).toHaveBeenCalledTimes(1));
    expect(api.add).toHaveBeenCalledTimes(1);
    expect(splitFactory).not.toHaveBeenCalled();
    expect(noteEl()?.querySelector('p')?.textContent).toBe(
      "STEM can't be reached right now. This is the normal video, with drums.",
    );
  });

  it('rule 5: a 401 in the middle of a song calls signedOut, switches to normal video with note, and keeps newest song record', async () => {
    const song = makeYoutubeSong({
      title: 'Rosanna',
      bpm: 100,
      stem: { id: 'stem-1', drums: false, ready: true },
    });
    const library = makeLibrary(song);
    const { splitPlayer, factories, splitFactory, stem, rerenderWith } = setup({ song, library });

    await waitFor(() => expect(splitFactory).toHaveBeenCalledTimes(1));

    // User updates song loop in library before 401 arrives.
    const updatedSong: Song = { ...song, loop: { kind: 'time', startSec: 30, endSec: 60 } };
    await library.update(updatedSong);
    rerenderWith({ library });

    act(() => splitPlayer.emitState({ lost: 'signed-out' }));

    await waitFor(() => expect(factories.video).toHaveBeenCalledTimes(1));
    expect(splitPlayer.destroy).toHaveBeenCalledTimes(1);
    expect(stem.signedOut).toHaveBeenCalledTimes(1);

    // Parent updating stem.access to signed-out must not wipe out the note.
    rerenderWith({ stem: { ...stem, access: { kind: 'signed-out' } } });
    expect(noteEl()?.querySelector('p')?.textContent).toBe(
      'This device is no longer active. This is the normal video, with drums.',
    );
    expect(screen.getByRole('button', { name: 'Enter a code' })).toBeTruthy();
    expect(screen.getByText('A 0:30 · B 1:00')).toBeTruthy();
  });

  it('rule 6: onNormal opens normal video without a message', async () => {
    const { splitPlayer, factories, splitFactory } = setup();
    await waitFor(() => expect(splitFactory).toHaveBeenCalledTimes(1));

    act(() => splitPlayer.emitState({ waiting: 'sound', long: true }));
    fireEvent.click(screen.getByRole('button', { name: 'Play the normal video' }));

    await waitFor(() => expect(factories.video).toHaveBeenCalledTimes(1));
    expect(splitPlayer.destroy).toHaveBeenCalledTimes(1);
    expect(noteEl()).toBeNull();
  });

  it('rule 6: onLost(gone) calls api.add at most once in a visit, then counts as away', async () => {
    const firstPlayer = new FakeSplitPlayer();
    const secondPlayer = new FakeSplitPlayer();
    const readded = stemSong({ id: 'stem-2', status: 'ready' });
    const api = fakeStemApi(stemSong({ id: 'stem-1', status: 'ready' }));
    api.add.mockResolvedValue(readded);

    const { factories, splitFactory, library } = setup({
      api,
      splitPlayers: [firstPlayer, secondPlayer],
      song: { stem: { id: 'stem-1', drums: true, ready: true } },
    });

    await waitFor(() => expect(splitFactory).toHaveBeenCalledTimes(1));

    // First lost: gone -> retries at rule 4 (api.add) and reopens split.
    act(() => firstPlayer.emitState({ lost: 'gone' }));
    await waitFor(() => expect(splitFactory).toHaveBeenCalledTimes(2));
    expect(firstPlayer.destroy).toHaveBeenCalledTimes(1);
    expect(api.add).toHaveBeenCalledTimes(1);
    expect(api.add).toHaveBeenCalledWith('dQw4w9WgXcQ');
    expect(library.setStem).toHaveBeenCalledWith('y', { id: 'stem-2', drums: true, ready: true });
    expect(splitFactory).toHaveBeenLastCalledWith(expect.any(HTMLElement), readded, true, api);

    // Second lost: gone in same visit -> counts as away, does not call api.add again.
    act(() => secondPlayer.emitState({ lost: 'gone' }));
    await waitFor(() => expect(factories.video).toHaveBeenCalledTimes(1));
    expect(secondPlayer.destroy).toHaveBeenCalledTimes(1);
    expect(api.add).toHaveBeenCalledTimes(1);
    expect(noteEl()?.querySelector('p')?.textContent).toBe(
      "STEM can't be reached right now. This is the normal video, with drums.",
    );
  });

  it('rule 6: onDrums stores drums choice with setStem, and drums: true is passed on at the next opening', async () => {
    const song = makeYoutubeSong({ stem: { id: 'stem-1', drums: false, ready: true } });
    const library = makeLibrary(song);
    const readySong = stemSong({ id: 'stem-1', status: 'ready' });
    const api = fakeStemApi(readySong);

    const first = setup({ song, library, api });
    await waitFor(() => expect(first.splitFactory).toHaveBeenCalledTimes(1));

    const drumsToggle = screen.getByRole('checkbox', { name: 'Drums' });
    expect(drumsToggle).toHaveProperty('checked', false);
    fireEvent.click(drumsToggle);

    expect(library.setStem).toHaveBeenCalledWith('y', { id: 'stem-1', drums: true, ready: true });
    first.unmount();

    // Next opening with the updated record from the library.
    const nextSong = library.songs[0];
    const second = setup({ song: nextSong, library, api });
    await waitFor(() => expect(second.splitFactory).toHaveBeenCalledTimes(1));
    expect(second.splitFactory).toHaveBeenCalledWith(expect.any(HTMLElement), readySong, true, api);
    expect(screen.getByRole('checkbox', { name: 'Drums' })).toHaveProperty('checked', true);
  });

  it('rule 7: Try again starts again at step 2', async () => {
    const readySong = stemSong({ id: 'stem-1', status: 'ready' });
    const api = fakeStemApi(readySong);
    api.song
      .mockRejectedValueOnce(new StemError('refused', 'Busy right now.'))
      .mockResolvedValueOnce(readySong);

    const { factories, splitFactory } = setup({ api });
    await waitFor(() => expect(factories.video).toHaveBeenCalledTimes(1));
    expect(noteEl()?.querySelector('p')?.textContent).toBe('Busy right now. This is the normal video.');

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

    await waitFor(() => expect(splitFactory).toHaveBeenCalledTimes(1));
    expect(api.song).toHaveBeenCalledTimes(2);
    expect(noteEl()).toBeNull();
  });

  it('rule 7: Enter a code opens CodeSheet and after activating starts again at step 2', async () => {
    const readySong = stemSong({ id: 'stem-1', status: 'ready' });
    const api = fakeStemApi(readySong);
    api.song
      .mockRejectedValueOnce(new StemError('signed-out', 'Expired'))
      .mockResolvedValueOnce(readySong);

    const { factories, splitFactory, stem } = setup({ api });
    await waitFor(() => expect(factories.video).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole('button', { name: 'Enter a code' }));
    expect(screen.getByRole('dialog', { name: 'Activation code' })).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Code'), { target: { value: 'DRUM-42' } });
    fireEvent.click(screen.getByRole('button', { name: 'Activate' }));

    await waitFor(() => expect(stem.activate).toHaveBeenCalledWith('DRUM-42'));
    await waitFor(() => expect(splitFactory).toHaveBeenCalledTimes(1));
    expect(api.song).toHaveBeenCalledTimes(2);
    expect(noteEl()).toBeNull();
  });

  it('rule 8: leaving during the request aborts and never calls setStem, update, or signedOut afterwards', async () => {
    const pending = deferred<StemSong>();
    const api = fakeStemApi();
    api.song.mockReturnValue(pending.promise);

    const { library, stem, splitFactory, unmount } = setup({
      api,
      song: { stem: { id: 'stem-1', drums: false, ready: false } },
    });

    expect(screen.getByRole('status').textContent).toBe('Getting the song without drums…');
    unmount();

    await act(async () => {
      pending.resolve(stemSong({ id: 'stem-1', status: 'ready' }));
      await Promise.resolve();
    });

    expect(library.setStem).not.toHaveBeenCalled();
    expect(library.update).not.toHaveBeenCalled();
    expect(stem.signedOut).not.toHaveBeenCalled();
    expect(splitFactory).not.toHaveBeenCalled();
  });

  it('rule 4: gone followed by non-ready add stores new id with ready: false and shows its note', async () => {
    const splittingSong = stemSong({ id: 'new-id', status: 'splitting', frames: 0 });
    const api = fakeStemApi(splittingSong);
    api.song.mockRejectedValueOnce(new StemError('gone', 'Missing'));
    api.add.mockResolvedValueOnce(splittingSong);

    const { factories, splitFactory, library } = setup({
      api,
      song: { stem: { id: 'old-id', drums: true, ready: true } },
    });

    await waitFor(() => expect(factories.video).toHaveBeenCalledTimes(1));
    expect(splitFactory).not.toHaveBeenCalled();
    expect(library.setStem).toHaveBeenCalledWith('y', { id: 'new-id', drums: true, ready: false });
    expect(noteEl()?.querySelector('p')?.textContent).toBe(
      'The drums are still being taken out. This is the normal video.',
    );
  });

  it('rule 7: Enter a code from inside the split player opens CodeSheet and restarts at step 2 after activating', async () => {
    const readySong = stemSong({ id: 'stem-1', status: 'ready' });
    const api = fakeStemApi(readySong);
    const firstPlayer = new FakeSplitPlayer();
    const secondPlayer = new FakeSplitPlayer();

    const { splitFactory, stem } = setup({
      api,
      splitPlayers: [firstPlayer, secondPlayer],
    });
    await waitFor(() => expect(splitFactory).toHaveBeenCalledTimes(1));

    act(() => firstPlayer.emitState({ waiting: 'sound', long: true }));
    fireEvent.click(screen.getByRole('button', { name: 'Enter a code' }));
    expect(screen.getByRole('dialog', { name: 'Activation code' })).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Code'), { target: { value: 'NEW-99' } });
    fireEvent.click(screen.getByRole('button', { name: 'Activate' }));

    await waitFor(() => expect(stem.activate).toHaveBeenCalledWith('NEW-99'));
    await waitFor(() => expect(splitFactory).toHaveBeenCalledTimes(2));
    expect(firstPlayer.destroy).toHaveBeenCalledTimes(1);
    expect(api.song).toHaveBeenCalledTimes(2);
  });

  it('rule 8: clicking Back during the request calls onBack and aborts so nothing is stored afterwards', async () => {
    const pending = deferred<StemSong>();
    const api = fakeStemApi();
    api.song.mockReturnValue(pending.promise);

    const { library, stem, onBack } = setup({
      api,
      song: { stem: { id: 'stem-1', drums: false, ready: false } },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(onBack).toHaveBeenCalledTimes(1);

    await act(async () => {
      pending.resolve(stemSong({ id: 'stem-1', status: 'ready' }));
      await Promise.resolve();
    });

    expect(library.setStem).not.toHaveBeenCalled();
    expect(library.update).not.toHaveBeenCalled();
    expect(stem.signedOut).not.toHaveBeenCalled();
  });

  it('rule 8: leaving during the player loading calls destroy and does not call update or setStem', async () => {
    const player = new FakeSplitPlayer();
    player.ready = new Promise<void>(() => undefined);
    const { splitFactory, library, unmount } = setup({
      splitPlayers: [player],
      song: { stem: { id: 'stem-1', drums: false, ready: true } },
    });

    await waitFor(() => expect(splitFactory).toHaveBeenCalledTimes(1));
    expect(screen.getByRole('status').textContent).toBe('Getting the song without drums…');

    unmount();

    expect(player.destroy).toHaveBeenCalledTimes(1);
    expect(library.update).not.toHaveBeenCalled();
    expect(library.setStem).not.toHaveBeenCalled();
  });
});
