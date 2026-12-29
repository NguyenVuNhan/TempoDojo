import { act, cleanup, renderHook } from '@testing-library/react';
import type { Song, SongStem } from '@tempodojo/core-songlab';
import { AWAY, StemError } from '@tempodojo/stem-player';
import { songRow } from '../songs/test-utils';
import type { StemLibrary } from '../songs/types';
import { fakeStem, fakeStemApi, stemSong } from './test-utils';
import type { Stem } from './types';
import { useSplits } from './useSplits';

function ytSong(id: string, patch: Partial<Song> = {}): Song {
  return songRow(id, {
    kind: 'youtube',
    fileId: null,
    fileName: null,
    youtubeId: `vid-${id}`,
    ...patch,
  });
}

function makeLibrary(initialSongs: Song[] = []) {
  let songs = [...initialSongs];
  const setStem = vi.fn(async (songId: string, stem: SongStem | null) => {
    songs = songs.map((s) => (s.id === songId ? { ...s, stem } : s));
  });

  const library: StemLibrary = {
    loaded: true,
    get songs() {
      return songs;
    },
    importFile: vi.fn(),
    addYoutube: vi.fn(),
    fill: vi.fn().mockResolvedValue(undefined),
    rename: vi.fn().mockResolvedValue(undefined),
    update: vi.fn().mockResolvedValue(undefined),
    setStem,
    setFound: vi.fn(async () => undefined),
    remove: vi.fn(async (id: string) => {
      songs = songs.filter((s) => s.id !== id);
    }),
    touch: vi.fn().mockResolvedValue(undefined),
    file: vi.fn().mockResolvedValue(undefined),
  };

  return {
    library,
    setStem,
    setSongs(next: Song[]) {
      songs = [...next];
    },
  };
}

function setVisibility(state: DocumentVisibilityState): void {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    value: state,
  });
  document.dispatchEvent(new Event('visibilitychange'));
}

async function flushMicrotasks(times = 5): Promise<void> {
  for (let i = 0; i < times; i += 1) {
    await Promise.resolve();
  }
}

describe('useSplits', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    setVisibility('visible');
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    setVisibility('visible');
  });

  it('maps each STEM status answer to its SplitView and stops polling on failed', async () => {
    const song = ytSong('s1', { stem: { id: 'stem-1', drums: true, ready: false } });
    const { library, setStem } = makeLibrary([song]);
    const api = fakeStemApi();
    const stem = fakeStem({ api });

    const answers = [
      stemSong({ id: 'stem-1', status: 'waiting', worker: 'ok' }),
      stemSong({ id: 'stem-1', status: 'waiting', worker: 'away' }),
      stemSong({ id: 'stem-1', status: 'waiting', worker: 'outdated' }),
      stemSong({ id: 'stem-1', status: 'downloading', worker: 'ok' }),
      stemSong({ id: 'stem-1', status: 'splitting', progress: 42, worker: 'ok' }),
      stemSong({ id: 'stem-1', status: 'failed', error: 'Video is private.', worker: 'ok' }),
    ];
    let idx = 0;
    api.song.mockImplementation(async () => answers[Math.min(idx++, answers.length - 1)]);

    let result!: ReturnType<typeof renderHook<ReturnType<typeof useSplits>, unknown>>['result'];
    await act(async () => {
      ({ result } = renderHook(() => useSplits(library, stem, true, 5_000)));
      await flushMicrotasks();
    });
    expect(result.current.view(song)).toEqual({ kind: 'waiting', forPc: false });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    expect(result.current.view(song)).toEqual({ kind: 'waiting', forPc: true });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    expect(result.current.view(song)).toEqual({ kind: 'waiting', forPc: true });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    expect(result.current.view(song)).toEqual({ kind: 'downloading' });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    expect(result.current.view(song)).toEqual({ kind: 'splitting', percent: 42 });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    expect(result.current.view(song)).toEqual({ kind: 'failed', error: 'Video is private.' });
    expect(setStem).not.toHaveBeenCalled();

    const callsAfterFailed = api.song.mock.calls.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(api.song).toHaveBeenCalledTimes(callsAfterFailed);
  });

  it('stores ready when STEM reports ready and stops polling', async () => {
    const song = ytSong('s1', { stem: { id: 'stem-1', drums: true, ready: false } });
    const { library, setStem } = makeLibrary([song]);
    const api = fakeStemApi(stemSong({ id: 'stem-1', status: 'ready', progress: 100 }));
    const stem = fakeStem({ api });

    let rendered!: ReturnType<typeof renderHook<ReturnType<typeof useSplits>, unknown>>;
    await act(async () => {
      rendered = renderHook(() => useSplits(library, stem, true, 5_000));
      await flushMicrotasks();
    });
    const { result, rerender } = rendered;

    expect(setStem).toHaveBeenCalledWith('s1', { id: 'stem-1', drums: true, ready: true });
    rerender();
    expect(result.current.view(library.songs[0])).toEqual({ kind: 'ready' });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });
    expect(api.song).toHaveBeenCalledTimes(1);
  });

  it('returns none for non-YouTube songs or when stem access is not on', () => {
    const gp = songRow('gp1', { kind: 'gp' });
    const pdfWithYt = songRow('pdf1', { kind: 'pdf', youtubeId: 'abc12345678' });
    const yt = ytSong('yt1');
    const { library } = makeLibrary([gp, pdfWithYt, yt]);

    const onStem = fakeStem();
    const { result, rerender } = renderHook(
      ({ s }: { s: Stem | null }) => useSplits(library, s, true),
      { initialProps: { s: onStem as Stem | null } },
    );

    expect(result.current.view(gp)).toEqual({ kind: 'none' });
    expect(result.current.view(pdfWithYt)).toEqual({ kind: 'none' });
    expect(result.current.view(yt)).toEqual({ kind: 'offer', error: null });

    rerender({ s: null });
    expect(result.current.view(yt)).toEqual({ kind: 'none' });

    rerender({ s: fakeStem({ access: { kind: 'loading' } }) });
    expect(result.current.view(yt)).toEqual({ kind: 'none' });

    rerender({ s: fakeStem({ access: { kind: 'off' } }) });
    expect(result.current.view(yt)).toEqual({ kind: 'none' });

    rerender({ s: fakeStem({ access: { kind: 'signed-out' } }) });
    expect(result.current.view(yt)).toEqual({ kind: 'none' });
  });

  it('handles a new song that is ready at once and ignores a second ask while running', async () => {
    const song = ytSong('s1');
    const { library, setStem } = makeLibrary([song]);
    const api = fakeStemApi();
    let resolveAdd!: (value: ReturnType<typeof stemSong>) => void;
    api.add.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveAdd = resolve;
        }),
    );
    const stem = fakeStem({ api });

    const { result, rerender } = renderHook(() => useSplits(library, stem, true));

    expect(result.current.view(song)).toEqual({ kind: 'offer', error: null });

    let firstAsk!: Promise<void>;
    let secondAsk!: Promise<void>;
    act(() => {
      firstAsk = result.current.ask(song);
      secondAsk = result.current.ask(song);
    });

    expect(result.current.view(song)).toEqual({ kind: 'checking' });
    expect(api.add).toHaveBeenCalledTimes(1);
    expect(api.add).toHaveBeenCalledWith('vid-s1');

    await act(async () => {
      await secondAsk;
    });
    expect(api.add).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveAdd(stemSong({ id: 'stem-ready', status: 'ready', progress: 100 }));
      await firstAsk;
    });

    expect(setStem).toHaveBeenCalledWith('s1', { id: 'stem-ready', drums: false, ready: true });
    rerender();
    expect(result.current.view(library.songs[0])).toEqual({ kind: 'ready' });
    expect(api.song).not.toHaveBeenCalled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });
    expect(api.song).not.toHaveBeenCalled();
  });

  it('retries ask patiently on transient away errors within 30 s', async () => {
    const song = ytSong('s1');
    const { library, setStem } = makeLibrary([song]);
    const api = fakeStemApi();
    api.add
      .mockRejectedValueOnce(new StemError('away', AWAY))
      .mockRejectedValueOnce(new StemError('away', AWAY))
      .mockResolvedValueOnce(stemSong({ id: 'stem-1', status: 'waiting', worker: 'ok' }));
    const stem = fakeStem({ api });

    const { result, rerender } = renderHook(() => useSplits(library, stem, true));

    let askPromise!: Promise<void>;
    act(() => {
      askPromise = result.current.ask(song);
    });
    expect(result.current.view(song)).toEqual({ kind: 'checking' });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
      await vi.advanceTimersByTimeAsync(2_000);
      await askPromise;
    });

    expect(api.add).toHaveBeenCalledTimes(3);
    expect(setStem).toHaveBeenCalledWith('s1', { id: 'stem-1', drums: false, ready: false });
    rerender();
    expect(result.current.view(library.songs[0])).toEqual({ kind: 'waiting', forPc: false });
  });

  it('gives up after 30 s of away on ask and keeps stored state', async () => {
    const song = ytSong('s1');
    const { library, setStem } = makeLibrary([song]);
    const api = fakeStemApi();
    api.add.mockRejectedValue(new StemError('away', AWAY));
    const stem = fakeStem({ api });

    const { result } = renderHook(() => useSplits(library, stem, false));

    let askPromise!: Promise<void>;
    act(() => {
      askPromise = result.current.ask(song);
    });
    expect(result.current.view(song)).toEqual({ kind: 'checking' });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(35_000);
      await askPromise;
    });

    expect(setStem).not.toHaveBeenCalled();
    expect(result.current.view(song)).toEqual({ kind: 'offer', error: AWAY });
  });

  it('calls signedOut when ask fails with signed-out', async () => {
    const song = ytSong('s1');
    const { library, setStem } = makeLibrary([song]);
    const api = fakeStemApi();
    api.add.mockRejectedValue(new StemError('signed-out', 'Device revoked'));
    const stem = fakeStem({ api });

    const { result } = renderHook(() => useSplits(library, stem, false));

    await act(async () => {
      await result.current.ask(song);
    });

    expect(stem.signedOut).toHaveBeenCalledTimes(1);
    expect(setStem).not.toHaveBeenCalled();
  });

  it('shows offer for an old song without stem and sends nothing, and shows ready without requests when stem.ready is true', async () => {
    const oldSong = ytSong('old');
    const readySong = ytSong('ready', { stem: { id: 'stem-ready', drums: false, ready: true } });
    const { library } = makeLibrary([oldSong, readySong]);
    const api = fakeStemApi();
    const stem = fakeStem({ api });

    const { result } = renderHook(() => useSplits(library, stem, true, 5_000));

    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });

    expect(result.current.view(oldSong)).toEqual({ kind: 'offer', error: null });
    expect(result.current.view(readySong)).toEqual({ kind: 'ready' });
    expect(api.song).not.toHaveBeenCalled();
    expect(api.add).not.toHaveBeenCalled();
  });

  it('hides 502 for 20 s, shows away after 60 s, backs off 5/10/20/30 s, and recovers by itself', async () => {
    const song = ytSong('s1', { stem: { id: 'stem-1', drums: false, ready: false } });
    const { library } = makeLibrary([song]);
    const api = fakeStemApi();
    api.song.mockResolvedValueOnce(stemSong({ id: 'stem-1', status: 'splitting', progress: 35 }));
    const stem = fakeStem({ api });

    let result!: ReturnType<typeof renderHook<ReturnType<typeof useSplits>, unknown>>['result'];

    // t = 0: initial poll answers with splitting 35%
    await act(async () => {
      ({ result } = renderHook(() => useSplits(library, stem, true, 5_000)));
      await flushMicrotasks();
    });
    expect(result.current.view(song)).toEqual({ kind: 'splitting', percent: 35 });
    expect(api.song).toHaveBeenCalledTimes(1);

    // STEM goes down (502 -> away)
    api.song.mockRejectedValue(new StemError('away', AWAY));

    // t = 5s: poll fails (#1), next retry in 5s (t = 10s)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    expect(api.song).toHaveBeenCalledTimes(2);
    expect(result.current.view(song)).toEqual({ kind: 'splitting', percent: 35 });

    // t = 10s: retry fails (#2), next retry in 10s (t = 20s)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    expect(api.song).toHaveBeenCalledTimes(3);
    expect(result.current.view(song)).toEqual({ kind: 'splitting', percent: 35 });

    // t = 20s: retry fails (#3), next retry in 20s (t = 40s); still no change after 20s
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(api.song).toHaveBeenCalledTimes(4);
    expect(result.current.view(song)).toEqual({ kind: 'splitting', percent: 35 });

    // t = 40s: retry fails (#4), next retry in 30s (t = 70s)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });
    expect(api.song).toHaveBeenCalledTimes(5);
    expect(result.current.view(song)).toEqual({ kind: 'splitting', percent: 35 });

    // t = 60s: 60s without an answer -> view becomes away
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });
    expect(result.current.view(song)).toEqual({ kind: 'away' });

    // Still down at t = 70s -> stays away and retries again at t = 100s (every 30s)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(api.song).toHaveBeenCalledTimes(6);
    expect(result.current.view(song)).toEqual({ kind: 'away' });

    // STEM comes back before t = 100s
    api.song.mockResolvedValue(stemSong({ id: 'stem-1', status: 'splitting', progress: 80 }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(29_000);
    });
    expect(api.song).toHaveBeenCalledTimes(6);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });
    expect(api.song).toHaveBeenCalledTimes(7);
    expect(result.current.view(song)).toEqual({ kind: 'splitting', percent: 80 });

    // Normal 5s polling resumes
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    expect(api.song).toHaveBeenCalledTimes(8);
  });

  it('re-adds once on gone and keeps drums', async () => {
    const song = ytSong('s1', { stem: { id: 'old-id', drums: true, ready: false } });
    const { library, setStem } = makeLibrary([song]);
    const api = fakeStemApi();
    api.song
      .mockRejectedValueOnce(new StemError('gone', 'Song not found'))
      .mockResolvedValue(stemSong({ id: 'new-id', status: 'splitting', progress: 55 }));
    api.add.mockResolvedValueOnce(stemSong({ id: 'new-id', status: 'waiting', worker: 'ok' }));
    const stem = fakeStem({ api });

    let rendered!: ReturnType<typeof renderHook<ReturnType<typeof useSplits>, unknown>>;
    await act(async () => {
      rendered = renderHook(() => useSplits(library, stem, true, 5_000));
      await flushMicrotasks();
    });
    const { result, rerender } = rendered;

    expect(api.song).toHaveBeenCalledTimes(1);
    expect(api.song).toHaveBeenCalledWith('old-id');
    expect(api.add).toHaveBeenCalledTimes(1);
    expect(api.add).toHaveBeenCalledWith('vid-s1');
    expect(setStem).toHaveBeenCalledWith('s1', { id: 'new-id', drums: true, ready: false });
    rerender();
    expect(result.current.view(library.songs[0])).toEqual({ kind: 'waiting', forPc: false });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    expect(api.add).toHaveBeenCalledTimes(1);
    expect(api.song).toHaveBeenLastCalledWith('new-id');
    expect(result.current.view(library.songs[0])).toEqual({ kind: 'splitting', percent: 55 });
  });

  it('shows the 429 message as offer without a split, or failed with an existing split, keeping stored stem', async () => {
    const noSplit = ytSong('s1');
    const withSplit = ytSong('s2', { stem: { id: 'stem-2', drums: true, ready: false } });
    const { library, setStem } = makeLibrary([noSplit, withSplit]);
    const api = fakeStemApi();
    api.add.mockRejectedValue(new StemError('refused', 'Too many requests. Please wait a minute.'));
    api.song.mockResolvedValue(stemSong({ id: 'stem-2', status: 'failed', error: 'Old failure' }));
    const stem = fakeStem({ api });

    const { result } = renderHook(() => useSplits(library, stem, false));

    await act(async () => {
      await result.current.ask(noSplit);
    });
    expect(setStem).not.toHaveBeenCalled();
    expect(result.current.view(noSplit)).toEqual({
      kind: 'offer',
      error: 'Too many requests. Please wait a minute.',
    });

    await act(async () => {
      await result.current.ask(withSplit);
    });
    expect(setStem).not.toHaveBeenCalled();
    expect(result.current.view(withSplit)).toEqual({
      kind: 'failed',
      error: 'Too many requests. Please wait a minute.',
    });
  });

  it('does not call remove when another song shares the same stem id, and removes when last copy is gone', async () => {
    const s1 = ytSong('s1', { youtubeId: 'same-vid', stem: { id: 'shared-stem', drums: false, ready: true } });
    const s2 = ytSong('s2', { youtubeId: 'same-vid', stem: { id: 'shared-stem', drums: true, ready: true } });
    const { library } = makeLibrary([s1, s2]);
    const api = fakeStemApi();
    const stem = fakeStem({ api });

    const { result, rerender } = renderHook(
      ({ currentStem }: { currentStem: Stem }) => useSplits(library, currentStem, false),
      { initialProps: { currentStem: stem } },
    );

    // Remove s1 while s2 still has shared-stem
    await library.remove('s1');
    rerender({ currentStem: stem });
    await act(async () => {
      await result.current.forget(s1);
    });
    expect(api.remove).not.toHaveBeenCalled();

    // Remove s2 (no other song has shared-stem) while access is off -> no remove
    await library.remove('s2');
    const offStem = fakeStem({ api, access: { kind: 'off' } });
    rerender({ currentStem: offStem });
    await act(async () => {
      await result.current.forget(s2);
    });
    expect(api.remove).not.toHaveBeenCalled();

    // With access on -> calls remove, and ignores errors
    api.remove.mockRejectedValueOnce(new StemError('away', AWAY));
    rerender({ currentStem: stem });
    await act(async () => {
      await result.current.forget(s2);
    });
    expect(api.remove).toHaveBeenCalledTimes(1);
    expect(api.remove).toHaveBeenCalledWith('shared-stem');
  });

  it('sends no polling request while hidden, not watching, or with access off', async () => {
    const song = ytSong('s1', { stem: { id: 'stem-1', drums: false, ready: false } });
    const { library } = makeLibrary([song]);
    const api = fakeStemApi(stemSong({ id: 'stem-1', status: 'waiting', worker: 'ok' }));
    const offStem = fakeStem({ api, access: { kind: 'off' } });
    const onStem = fakeStem({ api, access: { kind: 'on', name: 'Max' } });

    setVisibility('hidden');
    const { result, rerender } = renderHook(
      ({ s, w }: { s: Stem | null; w: boolean }) => useSplits(library, s, w, 5_000),
      { initialProps: { s: onStem as Stem | null, w: true } },
    );

    // Hidden -> no requests
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000);
    });
    expect(api.song).not.toHaveBeenCalled();

    // Visible but not watching -> no requests
    rerender({ s: onStem, w: false });
    act(() => {
      setVisibility('visible');
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000);
    });
    expect(api.song).not.toHaveBeenCalled();

    // Watching and visible, but access off -> no requests
    rerender({ s: offStem, w: true });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000);
    });
    expect(api.song).not.toHaveBeenCalled();

    // All three true -> polls immediately
    await act(async () => {
      rerender({ s: onStem, w: true });
      await flushMicrotasks();
    });
    expect(api.song).toHaveBeenCalledTimes(1);
    expect(result.current.view(song)).toEqual({ kind: 'waiting', forPc: false });

    // Hiding stops further polls
    act(() => {
      setVisibility('hidden');
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000);
    });
    expect(api.song).toHaveBeenCalledTimes(1);
  });

  it('polls multiple songs one after the other and calls signedOut on signed-out', async () => {
    const s1 = ytSong('s1', { stem: { id: 'stem-1', drums: false, ready: false } });
    const s2 = ytSong('s2', { stem: { id: 'stem-2', drums: false, ready: false } });
    const { library } = makeLibrary([s1, s2]);
    const api = fakeStemApi();
    let resolveFirst!: (v: ReturnType<typeof stemSong>) => void;
    api.song
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFirst = resolve;
          }),
      )
      .mockRejectedValueOnce(new StemError('signed-out', 'Device revoked'));
    const stem = fakeStem({ api });

    await act(async () => {
      renderHook(() => useSplits(library, stem, true, 5_000));
      await flushMicrotasks();
    });
    // Only the first song is in flight; second waits until first finishes
    expect(api.song).toHaveBeenCalledTimes(1);
    expect(api.song).toHaveBeenCalledWith('stem-1');

    await act(async () => {
      resolveFirst(stemSong({ id: 'stem-1', status: 'downloading' }));
      await flushMicrotasks();
    });
    expect(api.song).toHaveBeenCalledTimes(2);
    expect(api.song).toHaveBeenNthCalledWith(2, 'stem-2');
    expect(stem.signedOut).toHaveBeenCalledTimes(1);

    // Stops polling after signed-out
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });
    expect(api.song).toHaveBeenCalledTimes(2);
  });

  it('writes and asks nothing after unmounting', async () => {
    const s1 = ytSong('s1', { stem: { id: 'stem-1', drums: false, ready: false } });
    const s2 = ytSong('s2');
    const { library, setStem } = makeLibrary([s1, s2]);
    const api = fakeStemApi();

    let resolvePoll!: (v: ReturnType<typeof stemSong>) => void;
    api.song.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolvePoll = resolve;
        }),
    );

    let resolveAdd!: (v: ReturnType<typeof stemSong>) => void;
    api.add.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveAdd = resolve;
        }),
    );

    const stem = fakeStem({ api });
    let rendered!: ReturnType<typeof renderHook<ReturnType<typeof useSplits>, unknown>>;
    await act(async () => {
      rendered = renderHook(() => useSplits(library, stem, true, 5_000));
      await flushMicrotasks();
    });
    const { result, unmount } = rendered;
    expect(api.song).toHaveBeenCalledTimes(1);

    let askPromise!: Promise<void>;
    act(() => {
      askPromise = result.current.ask(s2);
    });
    expect(api.add).toHaveBeenCalledTimes(1);

    unmount();

    await act(async () => {
      resolvePoll(stemSong({ id: 'stem-1', status: 'ready' }));
      resolveAdd(stemSong({ id: 'stem-2', status: 'ready' }));
      await askPromise;
      await vi.advanceTimersByTimeAsync(30_000);
    });

    expect(setStem).not.toHaveBeenCalled();
    expect(api.song).toHaveBeenCalledTimes(1);
    expect(api.add).toHaveBeenCalledTimes(1);

    await act(async () => {
      await result.current.ask(s2);
      await result.current.forget(s1);
    });
    expect(api.add).toHaveBeenCalledTimes(1);
    expect(api.remove).not.toHaveBeenCalled();
  });
});
