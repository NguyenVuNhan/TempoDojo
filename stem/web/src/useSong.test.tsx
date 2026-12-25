// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { PlayerEngine } from './audio/engine';
import type { Beat, Part, Range, SongDetail, SongState } from './types';

const FakeSignedOut = vi.hoisted(
  () =>
    class SignedOut extends Error {
      constructor() {
        super('Sign in again to continue.');
        this.name = 'SignedOut';
      }
    },
);

const mockApi = vi.hoisted(() => ({
  getSong: vi.fn<(id: string) => Promise<SongDetail>>(),
  saveState: vi.fn<(id: string, state: Partial<SongState>, keepalive?: boolean) => Promise<void>>(),
  listSongs: vi.fn<() => Promise<{ songs: { id: string }[] }>>(),
  pieceUrl: vi.fn<(id: string) => (part: Part, index: number) => string>(),
}));

vi.mock('./api', () => ({ api: mockApi, SignedOut: FakeSignedOut }));

import { useSong } from './useSong';

class FakeEngine extends EventTarget {
  pause = vi.fn<() => void>();
  setSpeed = vi.fn<(percent: number) => void>();
  setGains = vi.fn<(gains: Record<Part, number>) => void>();
  setLoop = vi.fn<(range: Range | null) => void>();
  setBeats = vi.fn<(beats: Beat[]) => void>();
  setClick = vi.fn<(volume: number) => void>();
  seek = vi.fn<(seconds: number) => void>();
  dispose = vi.fn<() => void>();
}

function makeDetail(stateOverrides: Partial<SongState> = {}): SongDetail {
  return {
    song: {
      id: '0123456789ab',
      title: 'Test Song',
      artist: 'Tester',
      duration: 20,
      frames: 882000,
      status: 'ready',
      progress: 100,
      error: null,
      addedAt: '2026-12-23T00:00:00Z',
    },
    beats: [
      { t: 0, down: true },
      { t: 1, down: false },
      { t: 2, down: false },
    ],
    peaks: { vocals: [], drums: [], bass: [], guitar: [], piano: [], other: [] },
    state: {
      speed: 100,
      click: true,
      clickVolume: 0.7,
      loop: { a: 2, b: 6, on: true },
      parts: {
        vocals: { volume: 0.8, mute: false },
        drums: { volume: 0.9, mute: false },
        bass: { volume: 0.7, mute: false },
        guitar: { volume: 0.6, mute: false },
        piano: { volume: 0.5, mute: false },
        other: { volume: 0.4, mute: false },
      },
      beats: null,
      ...stateOverrides,
    },
    near: true,
  };
}

async function mount(detail = makeDetail(), person = 'Alice', attempt = 0) {
  const engine = new FakeEngine();
  mockApi.getSong.mockResolvedValue(detail);
  mockApi.saveState.mockResolvedValue(undefined);
  mockApi.pieceUrl.mockReturnValue((part, index) => `/api/songs/${detail.song.id}/parts/${part}/${index}.flac`);
  const createEngine = vi.fn(async () => engine as unknown as PlayerEngine);

  const hook = renderHook(
    ({ id, who, tries }) => useSong(id, who, createEngine, tries),
    { initialProps: { id: detail.song.id, who: person, tries: attempt } },
  );
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
  return { ...hook, engine, detail, createEngine };
}

describe('a song deleted while it is open', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
  });
  afterEach(() => vi.useRealTimers());

  test('stops and says so when a change cannot be saved any more, without trying again', async () => {
    const { result, engine } = await mount();
    mockApi.saveState.mockRejectedValue(new Error('This song was deleted.'));
    act(() => result.current.update({ speed: 60 }));
    await act(async () => vi.advanceTimersByTimeAsync(600));
    expect(result.current.error).toBe('This song was deleted.');
    expect(engine.pause).toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTimeAsync(20_000));
    expect(mockApi.saveState).toHaveBeenCalledTimes(1);
  });

  test('is noticed within half a minute even when nothing is changed', async () => {
    const { result, engine, detail } = await mount();
    mockApi.listSongs.mockResolvedValueOnce({ songs: [{ id: detail.song.id }] });
    await act(async () => vi.advanceTimersByTimeAsync(30_000));
    expect(result.current.error).toBeNull();
    mockApi.listSongs.mockRejectedValueOnce(new Error('offline'));
    await act(async () => vi.advanceTimersByTimeAsync(30_000));
    expect(result.current.error).toBeNull();
    mockApi.listSongs.mockResolvedValueOnce({ songs: [] });
    await act(async () => vi.advanceTimersByTimeAsync(30_000));
    expect(result.current.error).toBe('This song was deleted.');
    expect(engine.pause).toHaveBeenCalled();
  });
});

describe('useSong', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  });

  test('applies changes to the engine immediately and saves once 500 ms after the last change', async () => {
    const { result, engine, detail } = await mount();
    engine.setSpeed.mockClear();

    act(() => result.current.update({ speed: 80 }));
    expect(engine.setSpeed).toHaveBeenCalledWith(80);
    expect(mockApi.saveState).not.toHaveBeenCalled();

    await act(async () => {
      vi.advanceTimersByTime(300);
    });
    expect(mockApi.saveState).not.toHaveBeenCalled();

    act(() => result.current.update({ speed: 70 }));
    expect(engine.setSpeed).toHaveBeenCalledWith(70);

    await act(async () => {
      vi.advanceTimersByTime(499);
    });
    expect(mockApi.saveState).not.toHaveBeenCalled();

    await act(async () => {
      vi.advanceTimersByTime(1);
    });
    expect(mockApi.saveState).toHaveBeenCalledTimes(1);
    expect(mockApi.saveState).toHaveBeenCalledWith(detail.song.id, expect.objectContaining({ speed: 70 }));
  });

  test('saves immediately with keepalive when the page is hidden or unmounted', async () => {
    const { result, detail, unmount } = await mount();

    act(() => result.current.update({ speed: 60 }));
    expect(mockApi.saveState).not.toHaveBeenCalled();

    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(mockApi.saveState).toHaveBeenCalledTimes(1);
    expect(mockApi.saveState).toHaveBeenCalledWith(detail.song.id, expect.objectContaining({ speed: 60 }), true);

    await act(async () => {
      vi.advanceTimersByTime(1000);
    });
    expect(mockApi.saveState).toHaveBeenCalledTimes(1);

    act(() => result.current.update({ speed: 55 }));
    unmount();
    expect(mockApi.saveState).toHaveBeenCalledTimes(2);
    expect(mockApi.saveState).toHaveBeenLastCalledWith(detail.song.id, expect.objectContaining({ speed: 55 }), true);
  });

  test('solo gives only that part gain above 0 and is never included in saved state', async () => {
    const { result, engine, detail } = await mount();
    engine.setGains.mockClear();

    act(() => result.current.toggleSolo('drums'));
    expect(result.current.solo).toBe('drums');
    expect(engine.setGains).toHaveBeenCalledWith({
      vocals: 0,
      drums: 0.9,
      bass: 0,
      guitar: 0,
      piano: 0,
      other: 0,
    });

    await act(async () => {
      vi.advanceTimersByTime(1000);
    });
    expect(mockApi.saveState).not.toHaveBeenCalled();

    act(() => result.current.update({ speed: 90 }));
    await act(async () => {
      vi.advanceTimersByTime(500);
    });
    const saved = mockApi.saveState.mock.calls[0][1];
    expect(saved).not.toHaveProperty('solo');
    expect(mockApi.saveState).toHaveBeenCalledWith(detail.song.id, expect.objectContaining({ speed: 90 }));

    act(() => result.current.toggleSolo('drums'));
    expect(result.current.solo).toBeNull();
    expect(engine.setGains).toHaveBeenLastCalledWith({
      vocals: 0.8,
      drums: 0.9,
      bass: 0.7,
      guitar: 0.6,
      piano: 0.5,
      other: 0.4,
    });
  });

  test('muting sets engine gain to 0 while keeping the stored volume', async () => {
    const { result, engine } = await mount();
    engine.setGains.mockClear();

    act(() => {
      result.current.update({
        parts: { ...result.current.state!.parts, vocals: { volume: 0.8, mute: true } },
      });
    });

    expect(result.current.state!.parts.vocals).toEqual({ volume: 0.8, mute: true });
    expect(engine.setGains).toHaveBeenCalledWith(expect.objectContaining({ vocals: 0 }));

    await act(async () => {
      vi.advanceTimersByTime(500);
    });
    expect(mockApi.saveState.mock.calls[0][1].parts?.vocals).toEqual({ volume: 0.8, mute: true });

    act(() => {
      result.current.update({
        parts: { ...result.current.state!.parts, vocals: { volume: 0.8, mute: false } },
      });
    });
    expect(engine.setGains).toHaveBeenLastCalledWith(expect.objectContaining({ vocals: 0.8 }));
  });

  test('opens at the start of the loop when it was left on, otherwise at the start of the song', async () => {
    const on = await mount(makeDetail({ loop: { a: 2, b: 6, on: true } }));
    expect(on.engine.seek).toHaveBeenCalledExactlyOnceWith(2);
    const off = await mount(makeDetail({ loop: { a: 2, b: 6, on: false } }));
    expect(off.engine.seek).not.toHaveBeenCalled();
  });

  test('sends null to the engine when a loop exists but is off', async () => {
    const { result, engine } = await mount(makeDetail({ loop: { a: 2, b: 6, on: false } }));
    expect(engine.setLoop).toHaveBeenCalledWith(null);

    act(() => result.current.update({ loop: { a: 2, b: 6, on: true } }));
    expect(engine.setLoop).toHaveBeenLastCalledWith({ a: 2, b: 6 });

    act(() => result.current.update({ loop: { a: 2, b: 6, on: false } }));
    expect(engine.setLoop).toHaveBeenLastCalledWith(null);
  });

  test('edit returns the new loop range, updates engine, and saves it', async () => {
    const { result, engine, detail } = await mount();
    const shifted: Beat[] = [
      { t: 0, down: true },
      { t: 0.98, down: false },
      { t: 1.98, down: false },
    ];
    let returned: Range | undefined;

    act(() => {
      returned = result.current.edit(() => ({ beats: shifted, range: { a: 1.98, b: 5.98 } }));
    });

    expect(returned).toEqual({ a: 1.98, b: 5.98 });
    expect(result.current.beats).toEqual(shifted);
    expect(result.current.state!.loop).toEqual({ a: 1.98, b: 5.98, on: true });
    expect(engine.setBeats).toHaveBeenLastCalledWith(shifted);
    expect(engine.setLoop).toHaveBeenLastCalledWith({ a: 1.98, b: 5.98 });

    await act(async () => {
      vi.advanceTimersByTime(500);
    });
    expect(mockApi.saveState).toHaveBeenCalledWith(
      detail.song.id,
      expect.objectContaining({ beats: shifted, loop: { a: 1.98, b: 5.98, on: true } }),
    );
  });

  test('undo steps back one edit at a time', async () => {
    const { result, detail } = await mount();
    const firstBeats: Beat[] = [{ t: 0, down: true }, { t: 2, down: false }];
    const secondBeats: Beat[] = [{ t: 0, down: true }, { t: 1.5, down: false }];

    expect(result.current.canUndo).toBe(false);

    act(() => {
      result.current.edit(() => ({ beats: firstBeats, range: { a: 2, b: 5 } }));
    });
    act(() => {
      result.current.edit(() => ({ beats: secondBeats, range: { a: 1.5, b: 4.5 } }));
    });
    expect(result.current.canUndo).toBe(true);
    expect(result.current.beats).toEqual(secondBeats);

    act(() => result.current.undo());
    expect(result.current.beats).toEqual(firstBeats);
    expect(result.current.state!.loop).toEqual({ a: 2, b: 5, on: true });
    expect(result.current.canUndo).toBe(true);

    act(() => result.current.undo());
    expect(result.current.state!.beats).toBeNull();
    expect(result.current.beats).toEqual(detail.beats);
    expect(result.current.state!.loop).toEqual({ a: 2, b: 6, on: true });
    expect(result.current.canUndo).toBe(false);
  });

  test('undo covers ranges and click fixes together, newest first', async () => {
    const { result } = await mount();
    const fixed: Beat[] = [{ t: 0, down: true }, { t: 2, down: false }];
    act(() => result.current.setLoop({ a: 3, b: 7, on: true }));
    act(() => result.current.setLoop({ a: 4, b: 8, on: true }));
    act(() => void result.current.edit(() => ({ beats: fixed })));

    act(() => result.current.undo());
    expect(result.current.state!.beats).toBeNull();
    expect(result.current.state!.loop).toEqual({ a: 4, b: 8, on: true });
    act(() => result.current.undo());
    expect(result.current.state!.loop).toEqual({ a: 3, b: 7, on: true });
    act(() => result.current.undo());
    expect(result.current.state!.loop).toEqual({ a: 2, b: 6, on: true });
    expect(result.current.canUndo).toBe(false);
  });

  test('undoing a range does not turn the loop on or off', async () => {
    const { result } = await mount();
    act(() => result.current.setLoop({ a: 3, b: 7, on: true }));
    act(() => result.current.update({ loop: { a: 3, b: 7, on: false } }));
    act(() => result.current.undo());
    expect(result.current.state!.loop).toEqual({ a: 2, b: 6, on: false });
  });

  test('undoing a range leaves an earlier click fix alone', async () => {
    const { result } = await mount();
    const fixed: Beat[] = [{ t: 0, down: true }, { t: 2, down: false }];
    act(() => void result.current.edit(() => ({ beats: fixed })));
    act(() => result.current.setLoop({ a: 3, b: 7, on: true }));
    act(() => result.current.undo());
    expect(result.current.state!.beats).toEqual(fixed);
    expect(result.current.state!.loop).toEqual({ a: 2, b: 6, on: true });
  });

  test('a new range reaches the engine once and saves nothing else; the same range does nothing', async () => {
    const { result, engine, detail } = await mount();
    engine.setLoop.mockClear();
    act(() => result.current.setLoop({ a: 2, b: 6, on: true }));
    expect(result.current.canUndo).toBe(false);
    await act(async () => void vi.advanceTimersByTime(500));
    expect(engine.setLoop).not.toHaveBeenCalled();
    expect(mockApi.saveState).not.toHaveBeenCalled();

    act(() => result.current.setLoop({ a: 3, b: 7, on: true }));
    await act(async () => void vi.advanceTimersByTime(500));
    expect(engine.setLoop.mock.calls).toEqual([[{ a: 3, b: 7 }]]);
    expect(mockApi.saveState.mock.calls).toEqual([[detail.song.id, { loop: { a: 3, b: 7, on: true } }]]);
  });

  test('reset saves beats: null and can itself be undone', async () => {
    const { result, engine, detail } = await mount();
    const edited: Beat[] = [{ t: 0, down: true }, { t: 0.5, down: false }];

    act(() => {
      result.current.edit(() => ({ beats: edited }));
    });
    act(() => result.current.reset());

    expect(result.current.state!.beats).toBeNull();
    expect(result.current.beats).toEqual(detail.beats);
    expect(engine.setBeats).toHaveBeenLastCalledWith(detail.beats);
    expect(result.current.canUndo).toBe(true);

    await act(async () => {
      vi.advanceTimersByTime(500);
    });
    expect(mockApi.saveState).toHaveBeenCalledWith(detail.song.id, expect.objectContaining({ beats: null }));

    act(() => result.current.undo());
    expect(result.current.state!.beats).toEqual(edited);
    expect(result.current.beats).toEqual(edited);
    expect(engine.setBeats).toHaveBeenLastCalledWith(edited);
  });

  test('saves only what changed, so another device keeps its own edits', async () => {
    const { result } = await mount();
    act(() => result.current.update({ speed: 80 }));
    act(() => result.current.update({ click: false }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(mockApi.saveState.mock.calls[0][1]).toEqual({ speed: 80, click: false });
    act(() => result.current.update({ speed: 90 }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(mockApi.saveState.mock.calls[1][1]).toEqual({ speed: 90 });
  });

  test('keeps an unsaved change after a failed save and sends it with the next chance', async () => {
    const { result } = await mount();
    mockApi.saveState.mockRejectedValueOnce(new TypeError('Failed to fetch'));

    act(() => result.current.update({ speed: 65 }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(result.current.error).toBe("Your last change isn't saved yet. Check your connection.");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(mockApi.saveState).toHaveBeenCalledTimes(2);
    expect(mockApi.saveState).toHaveBeenLastCalledWith('0123456789ab', expect.objectContaining({ speed: 65 }));
    expect(result.current.error).toBeNull();
  });

  test('keeps and retries a save that fails with SignedOut without showing error text', async () => {
    const { result } = await mount();
    mockApi.saveState.mockRejectedValueOnce(new FakeSignedOut());

    act(() => result.current.update({ speed: 75 }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(mockApi.saveState).toHaveBeenCalledTimes(1);
    expect(result.current.error).toBeNull();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(mockApi.saveState).toHaveBeenCalledTimes(2);
    expect(mockApi.saveState).toHaveBeenLastCalledWith('0123456789ab', expect.objectContaining({ speed: 75 }));
    expect(result.current.error).toBeNull();
  });

  test('drops unsaved changes without sending and reloads when person changes', async () => {
    const { result, detail, rerender, createEngine, engine } = await mount(makeDetail({ speed: 100 }), 'Alice');
    act(() => result.current.update({ speed: 65 }));
    expect(mockApi.saveState).not.toHaveBeenCalled();

    const bobDetail = makeDetail({ speed: 90 });
    mockApi.getSong.mockResolvedValueOnce(bobDetail);
    const bobEngine = new FakeEngine();
    createEngine.mockResolvedValueOnce(bobEngine as unknown as PlayerEngine);

    rerender({ id: detail.song.id, who: 'Bob', tries: 0 });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(mockApi.saveState).not.toHaveBeenCalled();
    expect(engine.dispose).toHaveBeenCalledTimes(1);
    expect(mockApi.getSong).toHaveBeenCalledTimes(2);
    expect(result.current.state?.speed).toBe(90);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000);
    });
    expect(mockApi.saveState).not.toHaveBeenCalled();
  });

  test('ignores a rejected in-flight save from the previous person after person changes', async () => {
    const { result, detail, rerender, createEngine } = await mount(makeDetail({ speed: 100 }), 'Alice');
    let rejectSave!: (reason: unknown) => void;
    mockApi.saveState.mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          rejectSave = reject;
        }),
    );

    act(() => result.current.update({ speed: 65 }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(mockApi.saveState).toHaveBeenCalledTimes(1);

    mockApi.getSong.mockResolvedValueOnce(makeDetail({ speed: 95 }));
    createEngine.mockResolvedValueOnce(new FakeEngine() as unknown as PlayerEngine);
    rerender({ id: detail.song.id, who: 'Bob', tries: 0 });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    await act(async () => {
      rejectSave(new TypeError('Failed to fetch'));
      await Promise.resolve();
    });
    expect(result.current.error).toBeNull();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000);
    });
    expect(mockApi.saveState).toHaveBeenCalledTimes(1);
  });

  test('retries opening a song that failed with SignedOut when attempt changes', async () => {
    const detail = makeDetail({ speed: 85 });
    const engine = new FakeEngine();
    mockApi.getSong.mockRejectedValueOnce(new FakeSignedOut()).mockResolvedValueOnce(detail);
    mockApi.pieceUrl.mockReturnValue((part, index) => `/api/songs/${detail.song.id}/parts/${part}/${index}.flac`);
    const createEngine = vi.fn(async () => engine as unknown as PlayerEngine);

    const { result, rerender } = renderHook(
      ({ id, who, tries }) => useSong(id, who, createEngine, tries),
      { initialProps: { id: detail.song.id, who: 'Alice', tries: 0 } },
    );
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(result.current.detail).toBeNull();
    expect(result.current.error).toBeNull();
    expect(mockApi.getSong).toHaveBeenCalledTimes(1);

    rerender({ id: detail.song.id, who: 'Alice', tries: 1 });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(mockApi.getSong).toHaveBeenCalledTimes(2);
    expect(result.current.detail).toEqual(detail);
    expect(result.current.engine).toBe(engine);
  });

  test('retries unsaved changes at once without recreating the engine when attempt changes after loading', async () => {
    const { result, detail, engine, createEngine, rerender } = await mount(makeDetail(), 'Alice', 0);
    mockApi.saveState.mockRejectedValueOnce(new FakeSignedOut());

    act(() => result.current.update({ speed: 70 }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(mockApi.saveState).toHaveBeenCalledTimes(1);
    expect(result.current.error).toBeNull();

    rerender({ id: detail.song.id, who: 'Alice', tries: 1 });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(mockApi.saveState).toHaveBeenCalledTimes(2);
    expect(mockApi.saveState).toHaveBeenLastCalledWith(detail.song.id, { speed: 70 });
    expect(mockApi.getSong).toHaveBeenCalledTimes(1);
    expect(createEngine).toHaveBeenCalledTimes(1);
    expect(engine.dispose).not.toHaveBeenCalled();
  });

  test('drops unsaved changes and loads once when person and attempt change together', async () => {
    const { result, detail, createEngine, rerender } = await mount(makeDetail({ speed: 100 }), 'Alice', 0);
    act(() => result.current.update({ speed: 60 }));

    mockApi.getSong.mockResolvedValueOnce(makeDetail({ speed: 88 }));
    createEngine.mockResolvedValueOnce(new FakeEngine() as unknown as PlayerEngine);

    rerender({ id: detail.song.id, who: 'Bob', tries: 1 });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(mockApi.saveState).not.toHaveBeenCalled();
    expect(mockApi.getSong).toHaveBeenCalledTimes(2);
    expect(result.current.state?.speed).toBe(88);
  });

  test('sends click volume 0 to the engine when click is off', async () => {
    const { result, engine } = await mount();
    expect(engine.setClick).toHaveBeenCalledWith(0.7);

    act(() => result.current.update({ click: false }));
    expect(engine.setClick).toHaveBeenLastCalledWith(0);

    engine.setClick.mockClear();
    act(() => result.current.update({ clickVolume: 0.4 }));
    expect(engine.setClick).not.toHaveBeenCalled();

    act(() => result.current.update({ click: true }));
    expect(engine.setClick).toHaveBeenLastCalledWith(0.4);
  });
});
