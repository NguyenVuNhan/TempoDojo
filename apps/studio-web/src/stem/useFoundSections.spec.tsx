import { act, render, renderHook, waitFor } from '@testing-library/react';
import {
  moveStart,
  rename,
  type FoundSection,
  type FoundSections,
  type MySections,
  type Section,
  type SectionChange,
  type SectionsAnswer,
  type Song,
} from '@tempodojo/core-songlab';
import { AWAY, StemError } from '@tempodojo/stem-player';
import { FakeEngine } from '../metronome/test-utils';
import { fakeFactories, memorySongRepos, songRow } from '../songs/test-utils';
import { useSongs } from '../songs/useSongs';
import { StemSongScreen } from './StemSongScreen';
import { FakeSplitPlayer, fakeStem, fakeStemApi, stemSong } from './test-utils';
import type { Stem } from './types';
import { mergeFound, useFoundSections } from './useFoundSections';
import { useSplits } from './useSplits';

const ownSection: Section = {
  id: 'own-1',
  name: 'My Chorus',
  range: { kind: 'time', startSec: 40, endSec: 70 },
  bestCleanPercent: 85,
  exerciseId: null,
  fromFile: false,
};

const baseList: FoundSection[] = [
  { id: 's1', start: 0, kind: 'intro' },
  { id: 's2', start: 20, kind: 'verse' },
  { id: 's3', start: 50, kind: 'chorus' },
];

function makeAnswer(patch: Partial<SectionsAnswer> = {}): SectionsAnswer {
  return {
    state: 'ready',
    run: 'run-1',
    list: baseList,
    drums: { changes: [20, 50], fills: [[18, 20]] },
    mine: null,
    ...patch,
  };
}

function makeFound(patch: Partial<FoundSections> = {}): FoundSections {
  return {
    ...makeAnswer(),
    shift: 0.5,
    duration: 210,
    beats: [
      [0, 1],
      [0.5, 0],
      [20, 1],
    ],
    unsent: [],
    undo: [],
    ...patch,
  };
}

function ytSong(id = 'song-1', patch: Partial<Song> = {}): Song {
  return songRow(id, {
    title: 'Rosanna',
    kind: 'youtube',
    fileId: null,
    fileName: null,
    youtubeId: 'dQw4w9WgXcQ',
    sections: [ownSection],
    stem: { id: 'stem-1', drums: false, ready: true },
    ...patch,
  });
}

function setVisibility(state: DocumentVisibilityState): void {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    value: state,
  });
  document.dispatchEvent(new Event('visibilitychange'));
}

async function setupWithSongs(initialSong: Song, stemOverride?: Partial<Stem>) {
  const seed = memorySongRepos([initialSong]);
  const f = fakeFactories();
  const api = fakeStemApi(stemSong({ id: initialSong.stem?.id ?? 'stem-1' }));
  const stem = fakeStem({ api, ...stemOverride });

  const hook = renderHook(
    ({ songProp, currentStem }: { songProp: Song; currentStem: Stem }) => {
      const library = useSongs(seed.repos, f.factories.probeScore);
      const tools = useFoundSections(songProp, library, currentStem);
      return { library, tools };
    },
    { initialProps: { songProp: initialSong, currentStem: stem } },
  );

  await waitFor(() => expect(hook.result.current.library.loaded).toBe(true));

  return { ...seed, ...f, api, stem, hook };
}

afterEach(() => {
  vi.useRealTimers();
  setVisibility('visible');
});

describe('mergeFound', () => {
  it('keeps the stored sections while STEM splits the song again', () => {
    const stored = makeFound();
    const again = stemSong({
      status: 'waiting',
      duration: 0,
      beats: [],
      sections: { state: 'waiting', run: null, list: [], drums: { changes: [], fills: [] }, mine: null },
    });
    expect(mergeFound(stored, again)).toBe(stored);
    expect(mergeFound(null, again)?.state).toBe('waiting');
  });

  it('stores sections with shift, duration and beats, and keeps stored data when sections is missing', () => {
    const incoming = stemSong({
      shift: -0.75,
      duration: 240,
      beats: [
        [0, 1],
        [1, 0],
      ],
      sections: makeAnswer(),
    });
    const stored = mergeFound(null, incoming);
    expect(stored).toEqual({
      ...makeAnswer(),
      shift: -0.75,
      duration: 240,
      beats: [
        [0, 1],
        [1, 0],
      ],
      unsent: [],
      undo: [],
    });

    // Older STEM without `sections` leaves what is stored intact.
    const olderStemAnswer = stemSong({ shift: 2, duration: 100 });
    expect(mergeFound(stored, olderStemAnswer)).toBe(stored);
    expect(mergeFound(null, olderStemAnswer)).toBeNull();
  });

  it('replaces mine only when STEM mine is later and nothing is unsent', () => {
    const undoChange: SectionChange = {
      id: 'c1',
      at: 1000,
      base: 'run-1',
      op: 'rename',
      before: [baseList[1]],
      after: [{ ...baseList[1], kind: 'bridge' }],
    };
    const localMine: MySections = {
      base: 'run-1',
      list: [baseList[0], { ...baseList[1], kind: 'bridge' }, baseList[2]],
      checked: false,
      changedAt: 1000,
    };
    const otherPhoneMine: MySections = {
      base: 'run-1',
      list: [baseList[0], { ...baseList[1], kind: 'solo' }, baseList[2]],
      checked: true,
      changedAt: 2000,
    };

    // With unsent changes, STEM's newer mine does not overwrite local mine.
    const withUnsent = makeFound({ mine: localMine, unsent: [undoChange], undo: [undoChange] });
    const keptLocal = mergeFound(
      withUnsent,
      stemSong({ sections: makeAnswer({ mine: otherPhoneMine }) }),
    );
    expect(keptLocal?.mine).toEqual(localMine);
    expect(keptLocal?.unsent).toEqual([undoChange]);
    expect(keptLocal?.undo).toEqual([undoChange]);

    // With nothing unsent and STEM's mine later, STEM's mine wins and stale undo clears.
    const synced = makeFound({ mine: localMine, unsent: [], undo: [undoChange] });
    const replaced = mergeFound(
      synced,
      stemSong({ sections: makeAnswer({ mine: otherPhoneMine }) }),
    );
    expect(replaced?.mine).toEqual(otherPhoneMine);
    expect(replaced?.undo).toEqual([]);

    // With nothing unsent and STEM's mine same or older, local mine and undo stay.
    const sameOrOlder = mergeFound(
      synced,
      stemSong({ sections: makeAnswer({ mine: { ...otherPhoneMine, changedAt: 1000 } }) }),
    );
    expect(sameOrOlder?.mine).toEqual(localMine);
    expect(sameOrOlder?.undo).toEqual([undoChange]);
  });
});

describe('useFoundSections', () => {
  it('sends the last press when the song is left within 2 s', async () => {
    const { hook, api } = await setupWithSongs(ytSong('song-1', { found: makeFound() }));
    act(() => hook.result.current.tools.right());
    expect(api.saveSections).not.toHaveBeenCalled();
    hook.unmount();
    expect(api.saveSections).toHaveBeenCalledTimes(1);
    expect(api.saveSections.mock.calls[0][1]).toMatchObject({ checked: true, changes: [{ op: 'right' }] });
  });

  it('stores changes at once, sets mine/undo/right properly, debounces 2 s, and leaves song.sections unchanged', async () => {
    const initial = ytSong('song-1', { found: makeFound() });
    const { hook, songs, api } = await setupWithSongs(initial);

    vi.useFakeTimers();
    vi.setSystemTime(10_000);

    const step1 = rename(baseList, 's2', 'bridge')!;
    act(() => {
      hook.result.current.tools.change(step1);
    });

    // Stored first and shown at once.
    const after1 = hook.result.current.tools.found!;
    expect(after1.mine).toEqual({
      base: 'run-1',
      list: [baseList[0], { ...baseList[1], kind: 'bridge' }, baseList[2]],
      checked: false,
      changedAt: 10_000,
    });
    expect(after1.unsent).toHaveLength(1);
    expect(after1.undo).toHaveLength(1);
    expect(songs.rows.get('song-1')?.found).toEqual(after1);
    expect(songs.rows.get('song-1')?.sections).toEqual([ownSection]);
    expect(api.saveSections).not.toHaveBeenCalled();

    // Another change 1 s later resets the 2 s timer.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });
    const step2 = moveStart(after1.mine!.list, 's3', 48, 210)!;
    act(() => {
      hook.result.current.tools.change(step2);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_500);
    });
    expect(api.saveSections).not.toHaveBeenCalled();

    // 2 s after the second change, both are sent together.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(api.saveSections).toHaveBeenCalledTimes(1);
    expect(api.saveSections.mock.calls[0][1].changes).toHaveLength(2);
    expect(hook.result.current.tools.found?.unsent).toEqual([]);
    expect(hook.result.current.tools.found?.undo).toHaveLength(2);

    // Pressing right sets checked and sends a 'right' change without pushing to undo.
    act(() => {
      hook.result.current.tools.right();
    });
    expect(hook.result.current.tools.found?.mine?.checked).toBe(true);
    expect(hook.result.current.tools.found?.undo).toHaveLength(2);
    expect(hook.result.current.tools.found?.unsent).toHaveLength(1);
    expect(hook.result.current.tools.found?.unsent[0].op).toBe('right');

    // Undo clears checked and adds an 'undo' change.
    act(() => {
      hook.result.current.tools.undo();
    });
    const afterUndo = hook.result.current.tools.found!;
    expect(afterUndo.mine?.checked).toBe(false);
    expect(afterUndo.mine?.list[2].start).toBe(50);
    expect(afterUndo.undo).toHaveLength(1);
    expect(afterUndo.unsent.map((c) => c.op)).toEqual(['right', 'undo']);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_000);
    });
    expect(api.saveSections).toHaveBeenCalledTimes(2);
    expect(hook.result.current.tools.found?.unsent).toEqual([]);
    expect(songs.rows.get('song-1')?.sections).toEqual([ownSection]);
  });

  it('caps undo at 20 steps while keeping all unsent changes and batching 10 at a time oldest first', async () => {
    const initial = ytSong('song-1', { found: makeFound() });
    const { hook, api } = await setupWithSongs(initial);

    vi.useFakeTimers();
    const sentOrders: string[][] = [];
    api.saveSections.mockImplementation(async (_id, body) => {
      sentOrders.push(body.changes.map((c) => c.id));
      return {
        mine: { base: body.base, list: body.list, checked: body.checked, changedAt: body.changedAt },
        kept: body.changes.map((c) => c.id),
      };
    });

    for (let i = 0; i < 22; i += 1) {
      const current = hook.result.current.tools.found!;
      const list = current.mine ? current.mine.list : current.list;
      const step = rename(list, 's2', 'other', `Part ${i}`)!;
      act(() => {
        hook.result.current.tools.change(step);
      });
    }

    const allIds = hook.result.current.tools.found!.unsent.map((c) => c.id);
    expect(allIds).toHaveLength(22);
    expect(hook.result.current.tools.found!.undo).toHaveLength(20);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_000);
    });

    expect(sentOrders).toEqual([
      allIds.slice(0, 10),
      allIds.slice(10, 20),
      allIds.slice(20, 22),
    ]);
    expect(hook.result.current.tools.found?.unsent).toEqual([]);
  });

  it('sends fewer than 10 changes per request when needed to stay under 15,000 bytes', async () => {
    const manyParts: FoundSection[] = Array.from({ length: 55 }, (_, i) => ({
      id: `p${i}`,
      start: i * 3,
      kind: 'other',
      name: `${'A'.repeat(35)} ${i}`,
    }));
    const initial = ytSong('song-1', {
      found: makeFound({ list: manyParts, duration: 200 }),
    });
    const { hook, api } = await setupWithSongs(initial);

    vi.useFakeTimers();
    const batchSizes: number[] = [];
    const byteLengths: number[] = [];
    api.saveSections.mockImplementation(async (_id, body) => {
      batchSizes.push(body.changes.length);
      byteLengths.push(new TextEncoder().encode(JSON.stringify(body)).length);
      return {
        mine: { base: body.base, list: body.list, checked: body.checked, changedAt: body.changedAt },
        kept: body.changes.map((c) => c.id),
      };
    });

    for (let i = 0; i < 12; i += 1) {
      const current = hook.result.current.tools.found!;
      const list = current.mine ? current.mine.list : current.list;
      // Big UTF-8 names in before/after push 10 changes + 55-part list over 15,000 bytes.
      const step = rename(list, `p${i + 1}`, 'other', `${'é'.repeat(35)} ${i}`)!;
      act(() => {
        hook.result.current.tools.change(step);
      });
    }

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_000);
    });

    expect(batchSizes.length).toBeGreaterThan(1);
    expect(batchSizes.every((n) => n >= 1 && n <= 10)).toBe(true);
    expect(byteLengths.every((n) => n < 15_000)).toBe(true);
    expect(batchSizes.reduce((a, b) => a + b, 0)).toBe(12);
    expect(hook.result.current.tools.found?.unsent).toEqual([]);
  });

  it('offline and back: keeps unsent on away, sends when online returns, and only removes kept ids', async () => {
    const initial = ytSong('song-1', { found: makeFound() });
    const { hook, songs, api } = await setupWithSongs(initial);

    vi.useFakeTimers();
    api.saveSections.mockRejectedValueOnce(new StemError('away', AWAY));

    act(() => {
      hook.result.current.tools.change(rename(baseList, 's2', 'bridge')!);
    });
    act(() => {
      hook.result.current.tools.change(
        moveStart(hook.result.current.tools.found!.mine!.list, 's3', 46, 210)!,
      );
    });
    const [firstId, secondId] = hook.result.current.tools.found!.unsent.map((c) => c.id);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_000);
    });
    expect(api.saveSections).toHaveBeenCalledTimes(1);
    expect(hook.result.current.tools.found?.unsent.map((c) => c.id)).toEqual([firstId, secondId]);

    // Network comes back; server reports only firstId kept.
    api.saveSections.mockResolvedValueOnce({
      mine: hook.result.current.tools.found!.mine!,
      kept: [firstId],
    });

    await act(async () => {
      window.dispatchEvent(new Event('online'));
      await Promise.resolve();
    });

    expect(api.saveSections).toHaveBeenCalledTimes(2);
    expect(hook.result.current.tools.found?.unsent.map((c) => c.id)).toEqual([secondId]);

    // Next online sends the remaining one.
    api.saveSections.mockResolvedValueOnce({
      mine: hook.result.current.tools.found!.mine!,
      kept: [secondId],
    });
    await act(async () => {
      window.dispatchEvent(new Event('online'));
      await Promise.resolve();
    });

    expect(hook.result.current.tools.found?.unsent).toEqual([]);
    expect(songs.rows.get('song-1')?.sections).toEqual([ownSection]);
  });

  it('closing halfway: sends on visibility hidden, and unsent from an unmounted session sends on reopen', async () => {
    const seed = memorySongRepos([ytSong('song-1', { found: makeFound() })]);
    const f = fakeFactories();
    const api = fakeStemApi();
    const stem = fakeStem({ api });

    // 1. Page hidden flushes before the 2 s timer.
    const first = renderHook(() => {
      const library = useSongs(seed.repos, f.factories.probeScore);
      const song = library.songs[0] ?? seed.songs.rows.get('song-1')!;
      const tools = useFoundSections(song, library, stem);
      return { library, tools };
    });
    await waitFor(() => expect(first.result.current.library.loaded).toBe(true));

    vi.useFakeTimers();
    act(() => {
      first.result.current.tools.change(rename(baseList, 's2', 'solo')!);
    });
    expect(api.saveSections).not.toHaveBeenCalled();

    await act(async () => {
      setVisibility('hidden');
      await Promise.resolve();
    });
    expect(api.saveSections).toHaveBeenCalledTimes(1);
    expect(first.result.current.tools.found?.unsent).toEqual([]);
    setVisibility('visible');

    // 2. Make another change and unmount before the 2 s timer fires (or while a request never finishes).
    const pending = new Promise<never>(() => undefined);
    api.saveSections.mockReturnValueOnce(pending);
    act(() => {
      first.result.current.tools.change(rename(first.result.current.tools.found!.mine!.list, 's3', 'outro')!);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_000);
    });
    expect(api.saveSections).toHaveBeenCalledTimes(2);
    first.unmount();

    // Stored unsent change survives and is sent immediately when the song reopens.
    vi.useRealTimers();
    api.saveSections.mockImplementation(async (_id, body) => ({
      mine: { base: body.base, list: body.list, checked: body.checked, changedAt: body.changedAt },
      kept: body.changes.map((c) => c.id),
    }));

    const reopened = renderHook(() => {
      const library = useSongs(seed.repos, f.factories.probeScore);
      const song = library.songs[0] ?? seed.songs.rows.get('song-1')!;
      const tools = useFoundSections(song, library, stem);
      return { library, tools };
    });

    await waitFor(() => expect(api.saveSections).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(reopened.result.current.tools.found?.unsent).toEqual([]));
    expect(seed.songs.rows.get('song-1')?.sections).toEqual([ownSection]);
  });

  it('sent twice: resending the same change id after a drop clears unsent cleanly', async () => {
    const initial = ytSong('song-1', { found: makeFound() });
    const { hook, api } = await setupWithSongs(initial);

    vi.useFakeTimers();
    const receivedIds: string[] = [];
    api.saveSections
      .mockRejectedValueOnce(new StemError('away', AWAY))
      .mockImplementationOnce(async (_id, body) => {
        receivedIds.push(...body.changes.map((c) => c.id));
        return {
          mine: { base: body.base, list: body.list, checked: body.checked, changedAt: body.changedAt },
          kept: body.changes.map((c) => c.id),
        };
      });

    act(() => {
      hook.result.current.tools.change(rename(baseList, 's2', 'bridge')!);
    });
    const changeId = hook.result.current.tools.found!.unsent[0].id;

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_000);
    });
    expect(hook.result.current.tools.found?.unsent.map((c) => c.id)).toEqual([changeId]);

    await act(async () => {
      window.dispatchEvent(new Event('online'));
      await Promise.resolve();
    });

    expect(receivedIds).toEqual([changeId]);
    expect(hook.result.current.tools.found?.unsent).toEqual([]);
  });

  it('older gateway (404 / gone): keeps unsent and retries next time without error', async () => {
    const initial = ytSong('song-1', { found: makeFound() });
    const { hook, api, stem } = await setupWithSongs(initial);

    vi.useFakeTimers();
    api.saveSections.mockRejectedValueOnce(new StemError('gone', 'Not found.'));

    act(() => {
      hook.result.current.tools.change(rename(baseList, 's2', 'bridge')!);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_000);
    });

    expect(api.saveSections).toHaveBeenCalledTimes(1);
    expect(hook.result.current.tools.found?.unsent).toHaveLength(1);
    expect(stem.signedOut).not.toHaveBeenCalled();

    // Once the gateway is updated, online/next open sends and clears it.
    await act(async () => {
      window.dispatchEvent(new Event('online'));
      await Promise.resolve();
    });
    expect(api.saveSections).toHaveBeenCalledTimes(2);
    expect(hook.result.current.tools.found?.unsent).toEqual([]);
  });

  it('handles signed-out and refused as specified', async () => {
    const initial = ytSong('song-1', { found: makeFound() });
    const { hook, api, stem } = await setupWithSongs(initial);

    vi.useFakeTimers();
    api.saveSections.mockRejectedValueOnce(new StemError('refused', 'Invalid list.'));

    act(() => {
      hook.result.current.tools.change(rename(baseList, 's2', 'bridge')!);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_000);
    });
    expect(api.saveSections).toHaveBeenCalledTimes(1);
    expect(hook.result.current.tools.found?.unsent).toHaveLength(1);

    // Refused: does not retry on online or hidden until something changes.
    await act(async () => {
      window.dispatchEvent(new Event('online'));
      setVisibility('hidden');
      await Promise.resolve();
    });
    setVisibility('visible');
    expect(api.saveSections).toHaveBeenCalledTimes(1);

    // A new local change re-enables sending; then test signed-out.
    api.saveSections.mockRejectedValueOnce(new StemError('signed-out', 'Expired.'));
    act(() => {
      hook.result.current.tools.change(
        rename(hook.result.current.tools.found!.mine!.list, 's3', 'outro')!,
      );
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_000);
    });
    expect(api.saveSections).toHaveBeenCalledTimes(2);
    expect(stem.signedOut).toHaveBeenCalledTimes(1);
    expect(hook.result.current.tools.found?.unsent).toHaveLength(2);
  });

  it('two phones: adopts STEM mine from PUT response when it is later and nothing remains unsent', async () => {
    const initial = ytSong('song-1', { found: makeFound() });
    const { hook, api } = await setupWithSongs(initial);

    vi.useFakeTimers();
    vi.setSystemTime(1_000);

    const phoneBMine: MySections = {
      base: 'run-1',
      list: [baseList[0], { ...baseList[1], kind: 'inst' }, baseList[2]],
      checked: true,
      changedAt: 5_000,
    };
    api.saveSections.mockImplementationOnce(async (_id, body) => ({
      mine: phoneBMine,
      kept: body.changes.map((c) => c.id),
    }));

    act(() => {
      hook.result.current.tools.change(rename(baseList, 's2', 'bridge')!);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_000);
    });

    expect(hook.result.current.tools.found?.unsent).toEqual([]);
    expect(hook.result.current.tools.found?.mine).toEqual(phoneBMine);
    expect(hook.result.current.tools.found?.undo).toEqual([]);
  });

  it('an open page with an old copy of the song sees latest found and update does not overwrite it', async () => {
    const initial = ytSong('song-1', { found: makeFound(), lastPercent: 100 });
    const { hook, songs } = await setupWithSongs(initial);

    // Note: initial (old copy) stays as songProp throughout.
    act(() => {
      hook.result.current.tools.change(rename(baseList, 's2', 'solo')!);
    });
    expect(hook.result.current.tools.found?.mine?.list[1].kind).toBe('solo');

    await act(async () => {
      await hook.result.current.library.update({ ...initial, lastPercent: 75 });
    });

    expect(hook.result.current.tools.found?.mine?.list[1].kind).toBe('solo');
    expect(songs.rows.get('song-1')?.lastPercent).toBe(75);
    expect(songs.rows.get('song-1')?.found?.mine?.list[1].kind).toBe('solo');
    expect(songs.rows.get('song-1')?.sections).toEqual([ownSection]);
  });

  it('look() asks STEM again only while waiting and at most every 30 s', async () => {
    const waitingFound = makeFound({
      state: 'waiting',
      run: null,
      list: [],
      drums: { changes: [], fills: [] },
    });
    const initial = ytSong('song-1', { found: waitingFound });
    const { hook, api } = await setupWithSongs(initial);

    vi.useFakeTimers();
    vi.setSystemTime(100_000);

    api.song
      .mockResolvedValueOnce(
        stemSong({
          id: 'stem-1',
          sections: { state: 'waiting', run: null, list: [], drums: { changes: [], fills: [] }, mine: null },
        }),
      )
      .mockResolvedValueOnce(stemSong({ id: 'stem-1', sections: makeAnswer() }));

    await act(async () => {
      hook.result.current.tools.look();
      await Promise.resolve();
    });
    expect(api.song).toHaveBeenCalledTimes(1);

    // Within 30 s: throttled.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(29_000);
      hook.result.current.tools.look();
      await Promise.resolve();
    });
    expect(api.song).toHaveBeenCalledTimes(1);

    // After 30 s: asks again and stores ready sections.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
      hook.result.current.tools.look();
      await Promise.resolve();
    });
    expect(api.song).toHaveBeenCalledTimes(2);
    expect(hook.result.current.tools.found?.state).toBe('ready');
    expect(hook.result.current.tools.found?.list).toEqual(baseList);

    // Once ready, look() does not ask again.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
      hook.result.current.tools.look();
      await Promise.resolve();
    });
    expect(api.song).toHaveBeenCalledTimes(2);
  });

  it('works with normal video when stored offline (access off) and keeps sections in StemSongScreen and useSplits', async () => {
    // 1. Stored found is available even when STEM access is off (normal video).
    const storedFound = makeFound();
    const initial = ytSong('song-1', { found: storedFound });
    const { hook, api } = await setupWithSongs(initial, { access: { kind: 'off' } });
    expect(hook.result.current.tools.found).toEqual(storedFound);
    expect(api.saveSections).not.toHaveBeenCalled();

    // 2. StemSongScreen stores sections from answer and preserves stored found when answer has none (older STEM).
    const seed = memorySongRepos([ytSong('song-2', { found: null })]);
    const f = fakeFactories();
    f.factories.split = vi.fn(() => new FakeSplitPlayer());
    const engine = new FakeEngine();
    const screenApi = fakeStemApi(
      stemSong({
        id: 'stem-1',
        shift: 1.5,
        duration: 180,
        beats: [[0, 1]],
        sections: makeAnswer(),
      }),
    );
    const screenStem = fakeStem({ api: screenApi });

    function Harness() {
      const library = useSongs(seed.repos, f.factories.probeScore);
      const song = library.songs[0];
      if (!library.loaded || !song) return null;
      return (
        <StemSongScreen
          song={song}
          library={library}
          stem={screenStem}
          players={f.factories}
          engine={engine}
          exercises={[]}
          onBack={vi.fn()}
          onOpenExercise={vi.fn()}
          pollMs={10}
        />
      );
    }

    const view = render(<Harness />);
    await waitFor(() => expect(seed.songs.rows.get('song-2')?.found?.state).toBe('ready'));
    expect(seed.songs.rows.get('song-2')?.found?.shift).toBe(1.5);
    expect(seed.songs.rows.get('song-2')?.found?.duration).toBe(180);
    expect(seed.songs.rows.get('song-2')?.found?.beats).toEqual([[0, 1]]);
    expect(seed.songs.rows.get('song-2')?.sections).toEqual([ownSection]);
    view.unmount();

    // Reopen with older STEM (no sections field): stored found stays.
    screenApi.song.mockResolvedValueOnce(stemSong({ id: 'stem-1' }));
    const view2 = render(<Harness />);
    await waitFor(() => expect(screenApi.song).toHaveBeenCalledTimes(2));
    expect(seed.songs.rows.get('song-2')?.found?.state).toBe('ready');
    expect(seed.songs.rows.get('song-2')?.sections).toEqual([ownSection]);
    view2.unmount();

    // 3. useSplits stores sections when polling a splitting song until ready.
    const splitSeed = memorySongRepos([
      ytSong('song-3', { stem: { id: 'stem-3', drums: false, ready: false } }),
    ]);
    const splitApi = fakeStemApi(
      stemSong({
        id: 'stem-3',
        status: 'ready',
        shift: -0.25,
        duration: 200,
        beats: [[0, 1]],
        sections: makeAnswer(),
      }),
    );
    const splitStem = fakeStem({ api: splitApi });
    const splitHook = renderHook(() => {
      const library = useSongs(splitSeed.repos, f.factories.probeScore);
      const splits = useSplits(library, splitStem, true, 50);
      return { library, splits };
    });

    await waitFor(() => expect(splitSeed.songs.rows.get('song-3')?.found?.state).toBe('ready'));
    expect(splitSeed.songs.rows.get('song-3')?.found?.shift).toBe(-0.25);
    expect(splitSeed.songs.rows.get('song-3')?.sections).toEqual([ownSection]);
    splitHook.unmount();
  });

  it('keeps mine.base across model updates, allows right() on untouched songs, and ignores invalid changes', async () => {
    const initial = ytSong('song-1', { found: makeFound() });
    const { hook, songs } = await setupWithSongs(initial);

    // Invalid change (unknown id) does nothing.
    act(() => {
      hook.result.current.tools.change({
        op: 'rename',
        before: [{ id: 'missing', start: 10, kind: 'verse' }],
        after: [{ id: 'missing', start: 10, kind: 'chorus' }],
      });
    });
    expect(hook.result.current.tools.found?.mine).toBeNull();
    expect(hook.result.current.tools.found?.unsent).toEqual([]);

    // Untouched song can be marked right directly.
    act(() => {
      hook.result.current.tools.right();
    });
    expect(hook.result.current.tools.found?.mine).toMatchObject({
      base: 'run-1',
      list: baseList,
      checked: true,
    });
    expect(hook.result.current.tools.found?.unsent.map((c) => c.op)).toEqual(['right']);

    // A newer model version arrives, but mine.base stays 'run-1' on subsequent changes.
    await act(async () => {
      await hook.result.current.library.setFound('song-1', (cur) =>
        mergeFound(
          cur,
          stemSong({
            sections: makeAnswer({
              run: 'run-2',
              list: [
                { id: 'n1', start: 0, kind: 'intro' },
                { id: 'n2', start: 30, kind: 'chorus' },
              ],
            }),
          }),
        ),
      );
    });
    expect(hook.result.current.tools.found?.run).toBe('run-2');
    expect(hook.result.current.tools.found?.mine?.base).toBe('run-1');

    act(() => {
      hook.result.current.tools.change(rename(baseList, 's2', 'solo')!);
    });
    expect(hook.result.current.tools.found?.mine?.base).toBe('run-1');
    expect(hook.result.current.tools.found?.mine?.checked).toBe(false);
    expect(songs.rows.get('song-1')?.sections).toEqual([ownSection]);
  });
});
