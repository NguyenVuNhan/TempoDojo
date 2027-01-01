import { act, renderHook, waitFor } from '@testing-library/react';
import type { Song } from '@tempodojo/core-songlab';
import { fakeFactories, memorySongRepos, songRow, storedFile } from './test-utils';
import { SongImportError } from './types';
import { useSongs } from './useSongs';

let ids = 0;
const makeId = () => `id${++ids}`;
const fileOf = (name: string, bytes: number[] | string = [1, 2, 3]) =>
  new File([typeof bytes === 'string' ? bytes : new Uint8Array(bytes)], name);

const setup = async (opts: Parameters<typeof fakeFactories>[0] = {}, seed = memorySongRepos()) => {
  ids = 0;
  const f = fakeFactories(opts);
  const hook = renderHook(() => useSongs(seed.repos, f.factories.probeScore, () => 500, makeId));
  await waitFor(() => expect(hook.result.current.loaded).toBe(true));
  return { ...seed, ...f, hook };
};

const code = async (p: Promise<unknown>) => {
  try {
    await p;
    return 'resolved';
  } catch (e) {
    return e instanceof SongImportError ? e.code : `other: ${String(e)}`;
  }
};

describe('useSongs', () => {
  it('ignores a previous player and a lookup already in flight across a restore', async () => {
    const old = songRow('a', { bpm: 80 });
    const restored = songRow('a', { title: 'Restored practice', bpm: 140 });
    const { repos, songs } = memorySongRepos([old]);
    const { factories } = fakeFactories();
    const { result, rerender } = renderHook((store) => useSongs(store, factories.probeScore), { initialProps: repos });
    await waitFor(() => expect(result.current.loaded).toBe(true));
    const player = result.current;
    let release!: (song: Song) => void;
    vi.spyOn(songs, 'get').mockReturnValueOnce(new Promise((resolve) => { release = resolve; }));
    const pending = player.touch('b');
    await songs.replaceAll([restored, songRow('b', { bpm: 140 })]);
    rerender({ ...repos });
    await act(async () => {
      release(songRow('b', { bpm: 80 }));
      await pending;
      await player.update(old);
      await player.remove('a');
    });
    expect(songs.put).not.toHaveBeenCalled();
    expect(songs.remove).not.toHaveBeenCalled();
    expect(result.current.songs).toContainEqual(restored);
  });

  it('lets a submitted write finish before applying the backup and blocks later edits', async () => {
    const { hook, songs } = await setup({}, memorySongRepos([songRow('a')]));
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    vi.spyOn(songs, 'replace').mockImplementationOnce(async (song) => {
      await held;
      await songs.put(song);
      return true;
    });
    const restored = songRow('a', { bpm: 140 });
    const apply = vi.fn(() => songs.replaceAll([restored]));
    await act(async () => {
      const writing = hook.result.current.touch('a');
      const restoring = hook.result.current.applyRestore(apply);
      await hook.result.current.rename('a', 'Old title');
      expect(apply).not.toHaveBeenCalled();
      release();
      await Promise.all([writing, restoring]);
      await hook.result.current.touch('a');
    });
    expect(songs.replace).toHaveBeenCalledTimes(1);
    expect(await songs.get('a')).toEqual(restored);
  });

  it('drops a drum sheet receipt from before restore, but saves one after a failed restore', async () => {
    const { repos } = memorySongRepos([songRow('a')]);
    const sheets = { get: vi.fn(), all: vi.fn(), update: vi.fn(async () => undefined) };
    const store = { ...repos, sheets };
    const { factories } = fakeFactories();
    const { result } = renderHook(() => useSongs(store, factories.probeScore));
    await waitFor(() => expect(result.current.loaded).toBe(true));
    const library = result.current;
    await expect(library.applyRestore(async () => { throw new Error('cancelled'); })).rejects.toThrow();
    await library.sheets?.update('a', (row) => row);
    expect(sheets.update).toHaveBeenCalledTimes(1);
    await library.applyRestore(async () => undefined);
    await library.sheets?.update('a', (row) => row);
    expect(sheets.update).toHaveBeenCalledTimes(1);
  });

  it.each<[string, (library: ReturnType<typeof useSongs>, song: Song) => Promise<void>]>([
    ['a practice change', (l, s) => l.update({ ...s, lastPercent: 60 })],
    ['a new name', (l, s) => l.rename(s.id, 'Other')],
    ['opening it', (l, s) => l.touch(s.id)],
    ['found facts', (l, s) => l.fill(s.id, { bpm: 90 })],
    ['a split', (l, s) => l.setStem(s.id, null)],
    ['found sections', (l, s) => l.setFound(s.id, () => null)],
  ])('does not bring back a song removed elsewhere through %s', async (_, edit) => {
    const song = songRow('a', { found: { sections: [] } as never });
    const { hook, repos } = await setup({}, memorySongRepos([song]));
    await repos.songs.remove('a');
    await act(() => edit(hook.result.current, song));
    expect(await repos.songs.get('a')).toBeUndefined();
    expect(hook.result.current.songs).toEqual([]);
  });

  it('lists stored songs, last opened first', async () => {
    const seed = memorySongRepos([songRow('a', { lastOpenedAt: 10 }), songRow('b', { lastOpenedAt: 90 })]);
    const { hook } = await setup({}, seed);
    expect(hook.result.current.songs.map((s) => s.id)).toEqual(['b', 'a']);
  });

  it('imports a Guitar Pro file with its title, file and marker sections', async () => {
    const { hook, files } = await setup({
      score: { title: 'Back in Black', barCount: 20, tempo: 94, markers: [{ bar: 1, name: 'Intro' }, { bar: 9, name: 'Verse' }] },
    });
    let song: Song | undefined;
    await act(async () => {
      song = await hook.result.current.importFile(fileOf('bib.gp5', [7, 8, 9]));
    });
    expect(song).toMatchObject({ title: 'Back in Black', kind: 'gp', fileName: 'bib.gp5', lastPercent: 100, createdAt: 500, lastOpenedAt: null });
    const stored = files.rows.get(song!.fileId!);
    expect([...stored!.bytes]).toEqual([7, 8, 9]);
    expect(stored).toMatchObject({ name: 'bib.gp5', size: 3, addedAt: 500 });
    expect(song!.sections.map((s) => [s.name, s.range])).toEqual([
      ['Intro', { kind: 'bars', startBar: 1, endBar: 8 }],
      ['Verse', { kind: 'bars', startBar: 9, endBar: 20 }],
    ]);
    expect(hook.result.current.songs).toHaveLength(1);
  });

  it('falls back to the file name when the score has no title', async () => {
    const { hook } = await setup({ score: { title: '', barCount: 4, tempo: 100, markers: [] } });
    let song: Song | undefined;
    await act(async () => {
      song = await hook.result.current.importFile(fileOf('My Fill.musicxml'));
    });
    expect(song).toMatchObject({ title: 'My Fill', kind: 'gp' });
  });

  it('rejects an unreadable score and stores nothing', async () => {
    const { hook, files, songs } = await setup({ score: 'unreadable' });
    let result = '';
    await act(async () => {
      result = await code(hook.result.current.importFile(fileOf('broken.gp')));
    });
    expect(result).toBe('unreadable-score');
    expect(files.rows.size).toBe(0);
    expect(songs.rows.size).toBe(0);
  });

  it('imports a PDF titled from its file name, and refuses a fake one', async () => {
    const { hook, factories } = await setup();
    let song: Song | undefined;
    await act(async () => {
      song = await hook.result.current.importFile(fileOf('Rosanna drums.pdf', '%PDF-1.7 rest'));
    });
    expect(song).toMatchObject({ title: 'Rosanna drums', kind: 'pdf', sections: [] });
    expect(factories.probeScore).not.toHaveBeenCalled();
    let result = '';
    await act(async () => {
      result = await code(hook.result.current.importFile(fileOf('fake.pdf', 'hello')));
    });
    expect(result).toBe('unreadable-pdf');
  });

  it('refuses other file types', async () => {
    const { hook } = await setup();
    let result = '';
    await act(async () => {
      result = await code(hook.result.current.importFile(fileOf('song.mp3')));
    });
    expect(result).toBe('unsupported');
  });

  it('adds a YouTube link with its BPM, and refuses other links', async () => {
    const { hook } = await setup();
    let song: Song | undefined;
    await act(async () => {
      song = await hook.result.current.addYoutube({ url: 'https://youtu.be/dQw4w9WgXcQ?si=x', title: '  Rosanna (drum sheet) ', bpm: 86 });
    });
    expect(song).toMatchObject({ kind: 'youtube', youtubeId: 'dQw4w9WgXcQ', title: 'Rosanna (drum sheet)', bpm: 86, fileId: null });
    let blank: Song | undefined;
    await act(async () => {
      blank = await hook.result.current.addYoutube({ url: 'youtube.com/watch?v=dQw4w9WgXcQ', title: '', bpm: null });
    });
    expect(blank).toMatchObject({ title: 'YouTube video' });
    let result = '';
    await act(async () => {
      result = await code(hook.result.current.addYoutube({ url: 'https://vimeo.com/1', title: 'x', bpm: null }));
    });
    expect(result).toBe('bad-youtube-link');
  });

  it('update, touch, remove and file', async () => {
    const seed = memorySongRepos([songRow('a')], [storedFile('f-a')]);
    const { hook, songs } = await setup({}, seed);
    await act(() => hook.result.current.update({ ...hook.result.current.songs[0], lastPercent: 80 }));
    expect(songs.rows.get('a')?.lastPercent).toBe(80);
    await act(() => hook.result.current.touch('a'));
    expect(songs.rows.get('a')?.lastOpenedAt).toBe(500);
    expect((await hook.result.current.file('f-a'))?.name).toBe('f-a.gp');
    await act(() => hook.result.current.remove('a'));
    expect(hook.result.current.songs).toEqual([]);
    expect(songs.remove).toHaveBeenCalledWith('a');
  });
});
