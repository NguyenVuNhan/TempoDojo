import { act, renderHook, waitFor } from '@testing-library/react';
import type { Song, SongStem } from '@tempodojo/core-songlab';
import { fakeFactories, memorySongRepos, songRow } from './test-utils';
import { useSongs } from './useSongs';

const setup = async (seed = memorySongRepos()) => {
  const f = fakeFactories();
  const hook = renderHook(() => useSongs(seed.repos, f.factories.probeScore, () => 500, () => 'id1'));
  await waitFor(() => expect(hook.result.current.loaded).toBe(true));
  return { ...seed, ...f, hook };
};

const ytSong = (id: string, patch: Partial<Song> = {}): Song =>
  songRow(id, {
    kind: 'youtube',
    fileId: null,
    fileName: null,
    youtubeId: 'dQw4w9WgXcQ',
    ...patch,
  });

const stem: SongStem = { id: 'stem-1', drums: false, ready: true };

describe('useSongs stem', () => {
  it('keeps both changes when setStem is followed at once by update with an older copy', async () => {
    const seed = memorySongRepos([ytSong('a', { lastPercent: 100 })]);
    const { hook, songs } = await setup(seed);
    const older = hook.result.current.songs[0];

    await act(async () => {
      const p1 = hook.result.current.setStem('a', stem);
      const p2 = hook.result.current.update({ ...older, lastPercent: 75 });
      await Promise.all([p1, p2]);
    });

    expect(hook.result.current.songs[0]).toMatchObject({ lastPercent: 75, stem });
    expect(songs.rows.get('a')).toMatchObject({ lastPercent: 75, stem });

    const nextStem: SongStem = { id: 'stem-2', drums: true, ready: true };
    await act(async () => {
      await hook.result.current.setStem('a', nextStem);
      await hook.result.current.update({ ...older, lastPercent: 60 });
    });

    expect(hook.result.current.songs[0]).toMatchObject({ lastPercent: 60, stem: nextStem });
    expect(songs.rows.get('a')).toMatchObject({ lastPercent: 60, stem: nextStem });
  });

  it('keeps both changes when update is followed at once by setStem', async () => {
    const seed = memorySongRepos([ytSong('a', { lastPercent: 100 })]);
    const { hook, songs } = await setup(seed);
    const older = hook.result.current.songs[0];

    await act(async () => {
      const p1 = hook.result.current.update({ ...older, lastPercent: 80 });
      const p2 = hook.result.current.setStem('a', stem);
      await Promise.all([p1, p2]);
    });

    expect(hook.result.current.songs[0]).toMatchObject({ lastPercent: 80, stem });
    expect(songs.rows.get('a')).toMatchObject({ lastPercent: 80, stem });

    const nextStem: SongStem = { id: 'stem-2', drums: true, ready: false };
    await act(async () => {
      await hook.result.current.update({ ...older, lastPercent: 65 });
      await hook.result.current.setStem('a', nextStem);
    });

    expect(hook.result.current.songs[0]).toMatchObject({ lastPercent: 65, stem: nextStem });
    expect(songs.rows.get('a')).toMatchObject({ lastPercent: 65, stem: nextStem });
  });

  it('writes nothing when setStem is called on a removed song', async () => {
    const seed = memorySongRepos([ytSong('a')]);
    const { hook, songs } = await setup(seed);

    await act(() => hook.result.current.remove('a'));
    songs.put.mockClear();

    await act(() => hook.result.current.setStem('a', stem));
    expect(songs.put).not.toHaveBeenCalled();
    expect(songs.rows.has('a')).toBe(false);
    expect(hook.result.current.songs).toEqual([]);
  });

  it('writes a record without a stem key when updating a song without stem', async () => {
    const seed = memorySongRepos([ytSong('a', { lastPercent: 100 })]);
    const { hook, songs } = await setup(seed);
    const older = hook.result.current.songs[0];

    await act(() => hook.result.current.update({ ...older, lastPercent: 80 }));
    expect('stem' in songs.rows.get('a')!).toBe(false);
    expect('stem' in hook.result.current.songs[0]).toBe(false);

    await act(() => hook.result.current.update({ ...older, lastPercent: 70, stem }));
    expect('stem' in songs.rows.get('a')!).toBe(false);
    expect('stem' in hook.result.current.songs[0]).toBe(false);
  });
});
