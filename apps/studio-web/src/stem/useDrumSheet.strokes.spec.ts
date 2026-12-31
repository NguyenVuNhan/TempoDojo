import { act, cleanup, renderHook } from '@testing-library/react';
import type { SheetMark } from '@tempodojo/core-drumsheet';
import type { SheetRepository, StoredSheet } from '@tempodojo/storage';
import { songRow } from '../songs/test-utils';
import { fakeStem, fakeStemApi, stemSong } from './test-utils';
import { useDrumSheet } from './useDrumSheet';

const song = songRow('local', { kind: 'youtube', stem: { id: 'split', drums: true, ready: true } });
const news = { state: 'ready', run: 'a', marksAt: 1, writes: 2 } as const;
const beats: StoredSheet['beats'] = Array.from({ length: 32 }, (_, i) => [i / 2, i % 4 ? 0 : 1]);
const loaded = stemSong({ id: 'split', duration: 16, beats, sheet: news });
const queued: SheetMark = { say: 'is', id: 'local', at: 4, base: 'a', bar: [0, 2], t: 0, kind: 'kick' };
const swell: SheetMark = { say: 'swell', id: 's', at: 2, base: 'a', bar: [0, 2], t: 0, to: 3, way: 'softer' };
const old: StoredSheet = {
  songId: song.id, beats, duration: 16, unsent: [queued],
  answer: { state: 'ready', run: 'a', marksAt: 1, hits: [], marks: [], doubt: null },
};

afterEach(cleanup);

it('does not send queued strokes when song news lacks writes despite a newer sheet response', async () => {
  let row: StoredSheet = { ...old, unsent: [swell] };
  const sheets: SheetRepository = {
    get: async () => row,
    all: async () => [row],
    async update(_, change) { row = change(row) ?? row; },
  };
  const api = fakeStemApi(loaded);
  api.sheet.mockResolvedValue({ ...old.answer, writes: 2 });
  const stem = fakeStem({ api });
  const songData = { ...loaded, sheet: { ...news, writes: undefined } };
  const { result } = renderHook(() => useDrumSheet(song, stem, songData, false, sheets));
  await act(async () => Promise.resolve());
  expect(result.current.writes).toBe(false);
  expect(api.saveMarks).not.toHaveBeenCalled();
  expect(row.unsent).toEqual([swell]);
});

it('keeps offline edits during a failed upgrade and fetches once on reconnect even at equal marksAt', async () => {
  let row = old;
  const sheets: SheetRepository = {
    get: async () => row,
    all: async () => [row],
    async update(_, change) { row = change(row) ?? row; },
  };
  const api = fakeStemApi(loaded);
  api.sheet.mockRejectedValueOnce(new Error('offline')).mockResolvedValue({
    ...old.answer, writes: 2, marks: [swell],
  });
  api.saveMarks.mockRejectedValue(new Error('no receipt'));
  const stem = fakeStem({ api });
  const { result, rerender } = renderHook(
    data => useDrumSheet(song, stem, data, false, sheets), { initialProps: loaded },
  );
  await act(async () => Promise.resolve());
  expect(api.sheet).toHaveBeenCalledTimes(1);
  expect(row).toEqual(old);
  expect(result.current.sheet?.bars[0].beats[0].places[0].notes[0].kind).toBe('kick');
  act(() => { result.current.say([{ say: 'is', kind: 'snare', t: 1, bar: [0, 2] }]); });
  await act(async () => { window.dispatchEvent(new Event('online')); });
  expect(api.sheet).toHaveBeenCalledTimes(2);
  expect(row.format).toBe(2);
  expect(row.unsent).toMatchObject([queued, { kind: 'snare' }]);
  expect(result.current.writes).toBe(true);
  expect(result.current.sheet?.swells).toEqual([{ from: 0, to: 3, way: 'softer' }]);
  expect(result.current.sheetWith([swell])?.swells).toEqual(result.current.sheet?.swells);
  rerender({ ...loaded });
  await act(async () => Promise.resolve());
  expect(api.sheet).toHaveBeenCalledTimes(2);
});

it('uses writes from current song news even when the cached version differs', async () => {
  let row: StoredSheet = { ...old, format: 2, answer: { ...old.answer, writes: 2 }, unsent: [queued, swell] };
  const sheets: SheetRepository = {
    get: async () => row,
    all: async () => [row],
    async update(_, change) { row = change(row) ?? row; },
  };
  const api = fakeStemApi(loaded);
  const stem = fakeStem({ api });
  const { result, rerender } = renderHook(
    data => useDrumSheet(song, stem, data, false, sheets),
    { initialProps: { ...loaded, sheet: { ...news, writes: undefined as number | undefined } } },
  );
  await act(async () => Promise.resolve());
  expect(result.current.writes).toBe(false);
  expect(api.saveMarks.mock.calls).toEqual([['split', [queued]]]);
  expect(row.unsent).toEqual([swell]);
  rerender({ ...loaded, sheet: { ...news, writes: 3 } });
  await act(async () => Promise.resolve());
  expect(result.current.writes).toBe(true);
  expect(api.saveMarks).toHaveBeenLastCalledWith('split', [swell]);
  expect(row.unsent).toEqual([]);
});
