import { act, renderHook, waitFor } from '@testing-library/react';
import type { FoundSections, Section, Song } from '@tempodojo/core-songlab';
import { fakeFactories, memorySongRepos, songRow } from './test-utils';
import { useSongs } from './useSongs';

const setup = async (seed = memorySongRepos()) => {
  const f = fakeFactories();
  const hook = renderHook(() => useSongs(seed.repos, f.factories.probeScore, () => 500, () => 'id1'));
  await waitFor(() => expect(hook.result.current.loaded).toBe(true));
  return { ...seed, ...f, hook };
};

const ownSection: Section = {
  id: 'own-1',
  name: 'My Intro',
  range: { kind: 'time', startSec: 0, endSec: 16 },
  bestCleanPercent: 90,
  exerciseId: null,
  fromFile: false,
};

const ytSong = (id: string, patch: Partial<Song> = {}): Song =>
  songRow(id, {
    kind: 'youtube',
    fileId: null,
    fileName: null,
    youtubeId: 'dQw4w9WgXcQ',
    sections: [ownSection],
    ...patch,
  });

const makeFound = (patch: Partial<FoundSections> = {}): FoundSections => ({
  state: 'ready',
  run: 'run-1',
  list: [
    { id: 's1', start: 0, kind: 'intro' },
    { id: 's2', start: 16, kind: 'verse' },
  ],
  drums: { changes: [16], fills: [[14, 16]] },
  mine: null,
  shift: 0.5,
  duration: 210,
  beats: [
    [0, 1],
    [0.5, 0],
  ],
  unsent: [],
  undo: [],
  ...patch,
});

describe('useSongs found', () => {
  it('keeps both changes when setFound is followed at once by update with an older copy', async () => {
    const seed = memorySongRepos([ytSong('a', { lastPercent: 100 })]);
    const { hook, songs } = await setup(seed);
    const older = hook.result.current.songs[0];
    const first = makeFound();

    await act(async () => {
      const p1 = hook.result.current.setFound('a', (now) => {
        expect(now).toBeNull();
        return first;
      });
      const p2 = hook.result.current.update({ ...older, lastPercent: 75 });
      await Promise.all([p1, p2]);
    });

    expect(hook.result.current.songs[0]).toMatchObject({
      lastPercent: 75,
      found: first,
      sections: [ownSection],
    });
    expect(songs.rows.get('a')).toMatchObject({
      lastPercent: 75,
      found: first,
      sections: [ownSection],
    });

    const second = makeFound({ run: 'run-2' });
    await act(async () => {
      await hook.result.current.setFound('a', (now) => {
        expect(now).toEqual(first);
        return second;
      });
      await hook.result.current.update({ ...older, lastPercent: 60, found: first });
    });

    expect(hook.result.current.songs[0]).toMatchObject({
      lastPercent: 60,
      found: second,
      sections: [ownSection],
    });
    expect(songs.rows.get('a')).toMatchObject({
      lastPercent: 60,
      found: second,
      sections: [ownSection],
    });
  });

  it('keeps both changes when update is followed at once by setFound', async () => {
    const seed = memorySongRepos([ytSong('a', { lastPercent: 100 })]);
    const { hook, songs } = await setup(seed);
    const older = hook.result.current.songs[0];
    const first = makeFound();

    await act(async () => {
      const p1 = hook.result.current.update({ ...older, lastPercent: 80 });
      const p2 = hook.result.current.setFound('a', () => first);
      await Promise.all([p1, p2]);
    });

    expect(hook.result.current.songs[0]).toMatchObject({
      lastPercent: 80,
      found: first,
      sections: [ownSection],
    });
    expect(songs.rows.get('a')).toMatchObject({
      lastPercent: 80,
      found: first,
      sections: [ownSection],
    });
  });

  it('chains concurrent setFound calls so each sees the latest stored value', async () => {
    const seed = memorySongRepos([ytSong('a')]);
    const { hook, songs } = await setup(seed);
    const base = makeFound();

    await act(async () => {
      const p1 = hook.result.current.setFound('a', () => base);
      const p2 = hook.result.current.setFound('a', (now) =>
        now ? { ...now, shift: 1.25 } : null,
      );
      await Promise.all([p1, p2]);
    });

    expect(hook.result.current.songs[0].found?.shift).toBe(1.25);
    expect(songs.rows.get('a')?.found?.shift).toBe(1.25);
    expect(songs.rows.get('a')?.sections).toEqual([ownSection]);
  });

  it('writes nothing when setFound is called on a removed song', async () => {
    const seed = memorySongRepos([ytSong('a')]);
    const { hook, songs } = await setup(seed);

    await act(() => hook.result.current.remove('a'));
    songs.put.mockClear();

    await act(() => hook.result.current.setFound('a', () => makeFound()));
    expect(songs.put).not.toHaveBeenCalled();
    expect(songs.rows.has('a')).toBe(false);
    expect(hook.result.current.songs).toEqual([]);
  });

  it('writes a record without a found key when updating a song without found', async () => {
    const seed = memorySongRepos([ytSong('a', { lastPercent: 100 })]);
    const { hook, songs } = await setup(seed);
    const older = hook.result.current.songs[0];

    await act(() => hook.result.current.update({ ...older, lastPercent: 80 }));
    expect('found' in songs.rows.get('a')!).toBe(false);
    expect('found' in hook.result.current.songs[0]).toBe(false);

    await act(() => hook.result.current.update({ ...older, lastPercent: 70, found: makeFound() }));
    expect('found' in songs.rows.get('a')!).toBe(false);
    expect('found' in hook.result.current.songs[0]).toBe(false);
  });
});
