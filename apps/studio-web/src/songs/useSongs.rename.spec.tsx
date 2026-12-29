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
    title: 'YouTube video',
    kind: 'youtube',
    fileId: null,
    fileName: null,
    youtubeId: 'dQw4w9WgXcQ',
    ...patch,
  });

describe('useSongs rename', () => {
  it('renames immediately, trims the value, and persists it', async () => {
    const seed = memorySongRepos([ytSong('a', { title: 'Old name' })]);
    const { hook, songs } = await setup(seed);

    let promise!: Promise<void>;
    act(() => {
      promise = hook.result.current.rename('a', '  New name  ');
    });
    expect(hook.result.current.songs[0].title).toBe('New name');

    await act(() => promise);
    expect(songs.rows.get('a')?.title).toBe('New name');
  });

  it('skips empty, whitespace-only, unchanged names, and removed songs', async () => {
    const seed = memorySongRepos([ytSong('a', { title: 'Original' })]);
    const { hook, songs } = await setup(seed);

    await act(async () => {
      await hook.result.current.rename('a', '');
      await hook.result.current.rename('a', '   ');
      await hook.result.current.rename('a', '  Original  ');
    });
    expect(songs.put).not.toHaveBeenCalled();

    await act(() => hook.result.current.remove('a'));
    songs.put.mockClear();
    await act(() => hook.result.current.rename('a', 'After remove'));
    expect(songs.put).not.toHaveBeenCalled();
    expect(songs.rows.has('a')).toBe(false);
  });

  it('keeps the new name when a later update saves an older copy with loop or speed changes', async () => {
    const seed = memorySongRepos([ytSong('a', { title: 'Old name', lastPercent: 100 })]);
    const { hook, songs } = await setup(seed);
    const older = hook.result.current.songs[0];

    await act(async () => {
      const p1 = hook.result.current.rename('a', 'Renamed');
      const p2 = hook.result.current.update({
        ...older,
        title: 'Old name',
        lastPercent: 75,
        loop: { kind: 'time', startSec: 10, endSec: 20 },
      });
      await Promise.all([p1, p2]);
    });

    expect(hook.result.current.songs[0]).toMatchObject({
      title: 'Renamed',
      lastPercent: 75,
      loop: { kind: 'time', startSec: 10, endSec: 20 },
    });
    expect(songs.rows.get('a')).toMatchObject({
      title: 'Renamed',
      lastPercent: 75,
      loop: { kind: 'time', startSec: 10, endSec: 20 },
    });

    await act(() => hook.result.current.update({ ...older, title: 'Different name', lastPercent: 60 }));
    expect(hook.result.current.songs[0]).toMatchObject({ title: 'Renamed', lastPercent: 60 });
    expect(songs.rows.get('a')).toMatchObject({ title: 'Renamed', lastPercent: 60 });
  });

  it('keeps the new name when a stem or bpm answer arrives later', async () => {
    const seed = memorySongRepos([ytSong('a', { title: 'YouTube video', bpm: null })]);
    const { hook, songs } = await setup(seed);
    const stem: SongStem = { id: 'stem-1', drums: false, ready: true };

    await act(async () => {
      await hook.result.current.rename('a', 'My Groove');
      await hook.result.current.fill('a', { title: 'Detected Title', bpm: 118 });
      await hook.result.current.setStem('a', stem);
    });

    expect(hook.result.current.songs[0]).toMatchObject({
      title: 'My Groove',
      bpm: 118,
      stem,
    });
    expect(songs.rows.get('a')).toMatchObject({
      title: 'My Groove',
      bpm: 118,
      stem,
    });
  });
});
