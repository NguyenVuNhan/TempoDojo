import { act, cleanup, renderHook } from '@testing-library/react';
import type { SheetAnswer, SheetNews } from '@tempodojo/core-drumsheet';
import { StemError, type StemSong } from '@tempodojo/stem-player';
import type { SheetRepository, StoredSheet } from '@tempodojo/storage';
import { songRow } from '../songs/test-utils';
import { fakeStem, fakeStemApi, stemSong } from './test-utils';
import { useDrumSheet, type NewMark } from './useDrumSheet';

const song = songRow('local', { kind: 'youtube', stem: { id: 'split', drums: true, ready: true } });
const news: SheetNews = { state: 'ready', run: 'a', marksAt: 1 };
const beats: StoredSheet['beats'] = Array.from({ length: 32 }, (_, i) => [i / 2, i % 4 ? 0 : 1]);
const loaded = stemSong({ id: 'split', duration: 16, beats, shift: 9, sheet: news });
const answer: SheetAnswer = { ...news, hits: [[0, 'kick', 1, 0.2]], doubt: null, marks: [] };
const saved: StoredSheet = { songId: song.id, format: 2, answer, unsent: [], beats, duration: 16 };
const kick: NewMark = { say: 'is', bar: [0, 2], kind: 'kick', t: 0 };
const snare: NewMark = { say: 'is', bar: [0, 2], kind: 'snare', t: 1 };

function setup(initial?: StoredSheet) {
  let row = initial;
  const sheets: SheetRepository = {
    get: async id => id === row?.songId ? row : undefined,
    all: async () => row ? [row] : [],
    async update(id, change) {
      expect(id).toBe(song.id);
      row = structuredClone(change(row));
    },
  };
  const api = fakeStemApi(loaded);
  api.sheet.mockResolvedValue(answer);
  const stem = fakeStem({ api });
  const open = (initialSong: StemSong | null = loaded) => renderHook(
    ({ data, double }) => useDrumSheet(song, stem, data, double, sheets),
    { initialProps: { data: initialSong, double: false } },
  );
  return { open, api, stem, sheets, stored: () => row };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
async function tick(ms = 0) {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
}

it('uses the page answer, draws in split time, and recounts without downloading again', async () => {
  const { open, api, stored } = setup();
  const { result, rerender } = open();
  await tick();
  expect(api.song).not.toHaveBeenCalled();
  expect(api.sheet).toHaveBeenCalledWith('split');
  expect(stored()).toEqual(saved);
  expect(result.current).toMatchObject({ state: 'ready', grey: 1, doubt: null, canUndo: false });
  expect(result.current.sheet?.bars[0].from).toBe(0);
  expect(result.current.sheet?.bars[0].beats[1].t).toBe(0.5);
  rerender({ data: { ...loaded }, double: true });
  await tick();
  expect(result.current.sheet?.bars[0].beats[1].t).toBe(0.25);
  expect(api.sheet).toHaveBeenCalledTimes(1);
});

it('downloads only changed runs or marks and keeps the previous draft on failure', async () => {
  const { open, api, stored } = setup(saved);
  const { result, rerender } = open();
  await tick();
  expect(api.sheet).not.toHaveBeenCalled();
  api.sheet.mockRejectedValueOnce(new StemError('away', 'Offline'));
  rerender({ data: { ...loaded, sheet: { ...news, run: 'b' } }, double: false });
  await tick();
  expect(stored()).toEqual(saved);
  expect(result.current.state).toBe('ready');
  api.sheet.mockResolvedValueOnce({ ...answer, marksAt: 2, doubt: 'soft' });
  rerender({ data: { ...loaded, sheet: { ...news, marksAt: 2 } }, double: false });
  await tick();
  expect(api.sheet).toHaveBeenCalledTimes(2);
  expect(result.current).toMatchObject({ state: 'doubtful', doubt: 'soft' });
  expect(result.current.sheet).not.toBeNull();
});

it('has no sheet on old STEM or a broken GET, but still draws any cached one', async () => {
  const { open, api } = setup();
  const old = { ...loaded, sheet: undefined };
  const { result, rerender } = open(old);
  await tick();
  expect(api.sheet).not.toHaveBeenCalled();
  expect(result.current.state).toBe('absent');
  api.sheet.mockRejectedValueOnce(new StemError('gone', 'Missing'));
  rerender({ data: loaded, double: false });
  await tick();
  expect(result.current.state).toBe('absent');
  const cached = setup(saved).open(old);
  await tick();
  expect(cached.result.current.state).toBe('ready');
});

it('polls only waiting songs and at most once in 30 seconds, even when run stays null', async () => {
  const { open, api } = setup();
  const waiting = { ...loaded, sheet: { state: 'waiting', run: null, marksAt: 0 } } as const;
  api.song.mockResolvedValueOnce(waiting).mockResolvedValueOnce({
    ...loaded, sheet: { state: 'none', run: null, marksAt: 0 },
  });
  const { result } = open(waiting);
  await tick();
  expect(result.current.state).toBe('waiting');
  result.current.look();
  await tick(29_999);
  result.current.look();
  expect(api.song).toHaveBeenCalledTimes(1);
  await tick(1);
  result.current.look();
  await tick(30_000);
  expect(result.current.state).toBe('none');
  result.current.look();
  expect(api.song).toHaveBeenCalledTimes(2);
  expect(api.sheet).not.toHaveBeenCalled();
});

it('uses stored timing offline and retries queued marks when STEM returns', async () => {
  const { open, api, stored } = setup(saved);
  api.song.mockRejectedValueOnce(new StemError('away', 'Offline'));
  api.saveMarks.mockRejectedValueOnce(new StemError('away', 'Offline'));
  const { result } = open(null);
  await tick();
  expect(result.current.sheet?.bars).toHaveLength(8);
  act(() => result.current.say([kick]));
  expect(result.current.grey).toBe(0);
  await tick(2_000);
  expect(stored()?.unsent).toHaveLength(1);
  api.song.mockResolvedValueOnce({ ...loaded, beats: undefined });
  window.dispatchEvent(new Event('online'));
  await tick();
  expect(stored()?.unsent).toEqual([]);
  expect(stored()?.answer.marks).toHaveLength(1);
  expect(result.current.grey).toBe(0);
  expect(result.current.sheet?.bars).toHaveLength(8);
});

it('debounces, sends only to the split id, and retains everything outside kept', async () => {
  const { open, api, stored } = setup(saved);
  api.saveMarks.mockImplementationOnce(async (_, batch) => ({ kept: [batch[0].id], marksAt: 10 }));
  const { result, unmount } = open();
  await tick();
  act(() => result.current.say([kick]));
  await tick(1_900);
  act(() => result.current.say([snare]));
  await tick(1_999);
  expect(api.saveMarks).not.toHaveBeenCalled();
  await tick(1);
  expect(api.saveMarks).toHaveBeenCalledTimes(1);
  const [id, batch] = api.saveMarks.mock.calls[0];
  expect(id).toBe('split');
  expect(batch).toHaveLength(2);
  expect(stored()?.unsent).toEqual([batch[1]]);
  expect(stored()?.answer.marks).toEqual([batch[0]]);
  unmount();
  await tick();
  expect(api.saveMarks).toHaveBeenLastCalledWith('split', [batch[1]]);
  expect(stored()?.unsent).toEqual([]);
});

it('flushes on leaving and undoes a whole call after reopening with increasing times', async () => {
  const { open, api, stored } = setup(saved);
  const first = open();
  await tick();
  act(() => first.result.current.say([kick, snare]));
  first.unmount();
  expect(api.saveMarks).toHaveBeenCalledTimes(1);
  await tick();
  const { result } = open();
  await tick();
  expect(result.current.canUndo).toBe(true);
  act(() => result.current.undo());
  const [one, two] = stored()?.answer.marks ?? [];
  const back = stored()?.unsent ?? [];
  expect(one.at).toBe(two.at);
  expect(one.base).toBe('a');
  expect(back).toHaveLength(2);
  expect(back[0].at).toBeGreaterThan(one.at);
  expect(back[1].at).toBe(back[0].at);
  expect(back).toEqual(expect.arrayContaining([one, two].map(m =>
    expect.objectContaining({ say: 'undo', of: m.id, bar: m.bar }))));
  expect(result.current).toMatchObject({ grey: 1, canUndo: false });
});

it('limits undo to the newest 20 steps even across reopen and multiple marks per step', async () => {
  const { open, stem } = setup(saved);
  stem.access = { kind: 'off' };
  const first = open(null);
  await tick();
  act(() => {
    for (let i = 0; i < 21; i++) first.result.current.say([kick, snare]);
    for (let i = 0; i < 19; i++) first.result.current.undo();
  });
  first.unmount();
  const { result } = open(null);
  await tick();
  expect(result.current.canUndo).toBe(true);
  act(() => result.current.undo());
  expect(result.current.canUndo).toBe(false);
  expect(result.current.grey).toBe(0);
});

it('splits batches by count and UTF-8 body size while preserving order', async () => {
  const { open, api, stored } = setup(saved);
  const { result } = open();
  await tick();
  const large: NewMark = { say: 'right', bar: [0, 2], notes: Array.from({ length: 200 }, () => [0, 'cymbal.crash']) };
  act(() => result.current.say([...Array.from({ length: 51 }, () => kick), large, large, large, large, large]));
  const queued = stored()?.unsent ?? [];
  window.dispatchEvent(new Event('pagehide'));
  await tick();
  const batches = api.saveMarks.mock.calls.map(([, marks]) => marks);
  expect(batches[0]).toHaveLength(50);
  expect(batches.length).toBeGreaterThan(2);
  for (const marks of batches) {
    expect(new TextEncoder().encode(JSON.stringify({ marks })).length).toBeLessThan(15_000);
  }
  expect(batches.flat()).toEqual(queued);
  expect(stored()?.unsent).toEqual([]);
});

it('does not lose a new correction while saving the preceding one', async () => {
  const { open, api, stored } = setup(saved);
  const { result } = open();
  await tick();
  let finish!: () => void;
  api.saveMarks.mockImplementationOnce((_, batch) => new Promise(resolve => {
    finish = () => resolve({ kept: [batch[0].id], marksAt: 2 });
  }));
  act(() => result.current.say([kick]));
  await tick(2_000);
  act(() => result.current.say([snare]));
  finish();
  await tick(1_999);
  expect(api.saveMarks).toHaveBeenCalledTimes(1);
  expect(stored()?.unsent).toMatchObject([snare]);
  await tick(1);
  expect(api.saveMarks).toHaveBeenCalledTimes(2);
  expect(stored()?.unsent).toEqual([]);
});

it('merges another phone’s corrections without undoing a mark twice', async () => {
  const { open, api, stored } = setup(saved);
  const { result, rerender } = open();
  await tick();
  act(() => result.current.say([kick, snare]));
  const [one, two] = stored()?.unsent ?? [];
  api.sheet.mockResolvedValueOnce({
    ...answer, marksAt: 20, marks: [
      one, two,
      { say: 'undo', of: one.id, at: one.at + 1, id: 'remote', bar: one.bar, base: 'a' },
    ],
  });
  rerender({ data: { ...loaded, sheet: { ...news, marksAt: 20 } }, double: false });
  await tick();
  expect(result.current.grey).toBe(1);
  act(() => result.current.undo());
  const pending = stored()?.unsent ?? [];
  expect(pending).toHaveLength(3);
  expect(pending[2]).toMatchObject({ say: 'undo', of: two.id, at: one.at + 2 });
  expect(result.current.canUndo).toBe(false);
});

it('ignores a late draft after switching songs', async () => {
  const { api, sheets, stem, stored } = setup();
  let finish!: (answer: SheetAnswer) => void;
  api.sheet.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  const { result, rerender } = renderHook(
    (current) => useDrumSheet(current, stem, loaded, false, sheets),
    { initialProps: song },
  );
  await tick();
  expect(api.sheet).toHaveBeenCalledOnce();
  rerender(songRow('other'));
  finish(answer);
  await tick();
  expect(result.current.state).toBe('absent');
  expect(stored()).toBeUndefined();
});

it('reports an expired session without sending queued work after sign-out', async () => {
  const { open, api, stem, stored } = setup({
    ...saved, unsent: [{ ...kick, id: 'k', base: 'a', at: 23 }],
  });
  api.song.mockRejectedValueOnce(new StemError('signed-out', 'Expired'));
  const { result } = open(null);
  await tick();
  expect(stem.signedOut).toHaveBeenCalledOnce();
  expect(api.saveMarks).not.toHaveBeenCalled();
  expect(stored()?.unsent).toHaveLength(1);
  expect(result.current.grey).toBe(0);
});

it('exposes a whole 40-bar step in order before and after batched delivery', async () => {
  const { open, api, stored } = setup(saved);
  const timing: StoredSheet['beats'] = Array.from({ length: 160 }, (_, i) => [i / 2, i % 4 ? 0 : 1]);
  const { result } = open({ ...loaded, beats: timing, duration: 80 });
  await tick();
  const step = Array.from({ length: 40 }, (_, i) =>
    ['tom', 'snare', 'kick'].map((kind, j): NewMark => ({
      say: 'is', kind, t: 2 * i + j / 2, bar: [2 * i, 2 * i + 2],
    })),
  ).flat();
  act(() => { result.current.say(step); });
  const queued = stored()?.unsent ?? [];
  expect(queued).toMatchObject(step);
  expect(new Set(queued.map(mark => mark.at)).size).toBe(1);
  expect(result.current.marks).toEqual(queued);
  expect(result.current.sheet?.bars[39].beats[2].places[0].notes[0].kind).toBe('kick');
  expect(result.current.sheetWith([])?.bars[39].beats[2].places[0].notes).toEqual([]);
  await tick(2_000);
  const batches = api.saveMarks.mock.calls.map(([, batch]) => batch);
  expect(batches.map(batch => batch.length)).toEqual([50, 50, 20]);
  for (const marks of batches) {
    expect(new TextEncoder().encode(JSON.stringify({ marks })).length).toBeLessThan(15_000);
  }
  expect(batches.flat()).toEqual(queued);
  expect(stored()?.unsent).toEqual([]);
  expect(result.current.marks).toEqual(queued);
  act(() => result.current.undo());
  expect(stored()?.unsent).toHaveLength(120);
  expect(result.current.canUndo).toBe(false);
});
