// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { PlayerEngine } from './audio/engine';
import type { Beat, Range, SongDetail, SongState } from './types';
import { usePlayer } from './usePlayer';
import type { useSong } from './useSong';

class FakeEngine extends EventTarget {
  playing = false;
  buffering = false;
  at = 0;
  position = () => this.at;
  seek = vi.fn((t: number) => void (this.at = t));
  play = vi.fn(async () => this.set(true));
  pause = vi.fn(() => this.set(false));
  set(playing: boolean) {
    this.playing = playing;
    this.dispatchEvent(new Event('change'));
  }
}

function setup(loop: SongState['loop'] = null, beats: Beat[] = Array.from({ length: 100 }, (_, t) => ({ t, down: t % 4 === 0 }))) {
  const engine = new FakeEngine();
  const update = vi.fn();
  const setLoop = vi.fn();
  const undo = vi.fn();
  const edits: Array<{ beats: Beat[]; range?: Range }> = [];
  const make = (l: SongState['loop']) =>
    ({
      engine: engine as unknown as PlayerEngine,
      detail: { song: { duration: 100 } } as SongDetail,
      state: { loop: l } as SongState,
      beats,
      update,
      setLoop,
      undo,
      edit: (fn: (b: Beat[], r: Range) => { beats: Beat[] }) => void edits.push(fn(beats, l!)),
    }) as unknown as ReturnType<typeof useSong>;
  const hook = renderHook(({ l }) => usePlayer(make(l)), { initialProps: { l: loop } });
  return { ...hook, engine, update, setLoop, undo, edits };
}

beforeEach(() => localStorage.clear());

test('play and pause follow the engine', async () => {
  const { result, engine } = setup();
  await act(async () => result.current.togglePlay());
  expect(result.current.playing).toBe(true);
  await act(async () => result.current.togglePlay());
  expect(engine.pause).toHaveBeenCalled();
  expect(result.current.playing).toBe(false);
});

test('selecting shows a snapped preview, then turns the loop on and jumps to its start', () => {
  const { result, engine, setLoop } = setup();
  act(() => result.current.select({ a: 10.3, b: 15.8 }, false));
  expect(result.current.loop).toEqual({ a: 10, b: 16, on: true });
  expect(setLoop).not.toHaveBeenCalled();
  act(() => result.current.select({ a: 10.3, b: 15.8 }, true));
  expect(setLoop).toHaveBeenCalledWith({ a: 10, b: 16, on: true });
  expect(engine.seek).toHaveBeenCalledWith(10);
});

test('a very small selection becomes one beat', () => {
  const { result, engine, setLoop } = setup({ a: 20, b: 30, on: true });
  act(() => result.current.select({ a: 10.1, b: 10.3 }, true));
  expect(setLoop).toHaveBeenCalledWith({ a: 10, b: 11, on: true });
  expect(engine.seek).toHaveBeenCalledWith(10);
});

test('giving up on a selection restores the loop that was there', () => {
  const { result, setLoop } = setup({ a: 20, b: 30, on: false });
  act(() => result.current.select({ a: 50, b: 60 }, false));
  act(() => result.current.cancelSelect());
  expect(result.current.loop).toEqual({ a: 20, b: 30, on: false });
  expect(result.current.dragging).toBe(false);
  expect(setLoop).not.toHaveBeenCalled();
});

test('back 5 seconds stays in the loop when the position rounds to just before it', () => {
  const { result, engine } = setup({ a: 20, b: 30, on: true });
  engine.at = 19.99999;
  act(() => result.current.back());
  expect(engine.seek).toHaveBeenLastCalledWith(20);
});

test('jumping outside the loop leaves it on', () => {
  const { result, engine, update, setLoop } = setup({ a: 20, b: 30, on: true });
  act(() => result.current.seek(40));
  expect(engine.seek).toHaveBeenLastCalledWith(40);
  expect(update).not.toHaveBeenCalled();
  expect(setLoop).not.toHaveBeenCalled();
});

test('turning the loop on from outside goes to its start', () => {
  const { result, engine, update } = setup({ a: 20, b: 30, on: false });
  engine.at = 50;
  act(() => result.current.toggleLoop());
  expect(update).toHaveBeenCalledWith({ loop: { a: 20, b: 30, on: true } });
  expect(engine.seek).toHaveBeenCalledWith(20);
});

test('back 5 seconds stops at the start of the loop, or of the song', () => {
  const looped = setup({ a: 20, b: 30, on: true });
  looped.engine.at = 22;
  act(() => looped.result.current.back());
  expect(looped.engine.seek).toHaveBeenLastCalledWith(20);
  expect(looped.update).not.toHaveBeenCalled();

  const free = setup();
  free.engine.at = 3;
  act(() => free.result.current.back());
  expect(free.engine.seek).toHaveBeenLastCalledWith(0);
  free.engine.at = 60;
  act(() => free.result.current.back());
  expect(free.engine.seek).toHaveBeenLastCalledWith(55);
});

test('tap along plays the range and applies the taps when it comes round', async () => {
  const { result, engine, edits, update } = setup({ a: 20, b: 24, on: false });
  await act(async () => result.current.tap());
  expect(update).toHaveBeenCalledWith({ loop: { a: 20, b: 24, on: true } });
  // Two seconds of lead-in before the first beat to tap.
  expect(engine.seek).toHaveBeenCalledWith(18);
  expect(engine.play).toHaveBeenCalled();
  expect(result.current.tapping).toBe(true);
  for (const t of [20.1, 21.2, 22.1]) {
    engine.at = t;
    await act(async () => result.current.tap());
  }
  expect(edits).toHaveLength(0);
  act(() => void engine.dispatchEvent(new Event('wrapped')));
  expect(result.current.tapping).toBe(false);
  expect(edits).toHaveLength(1);
  expect(edits[0].beats.filter((b) => b.t >= 20 && b.t < 24).map((b) => b.t)).toEqual([20.1, 21.2, 22.1]);
  expect(engine.playing).toBe(false);
});

test('pausing while tapping gives up without changing anything', async () => {
  const { result, edits } = setup({ a: 20, b: 24, on: true });
  await act(async () => result.current.tap());
  await act(async () => result.current.tap());
  await act(async () => result.current.togglePlay());
  expect(result.current.tapping).toBe(false);
  expect(edits).toHaveLength(0);
});

test('tapping fewer than two beats changes nothing', async () => {
  const { result, engine, edits } = setup({ a: 20, b: 24, on: true });
  await act(async () => result.current.tap());
  act(() => void engine.dispatchEvent(new Event('wrapped')));
  expect(result.current.tapping).toBe(false);
  expect(edits).toHaveLength(0);
});

const FROM_START = 'Playing from the start';
const LAST_TWO = 'Playing the last 2 seconds, then back to the start';
const PRESS_PLAY = 'Press Play to hear it';

describe('adjusting a loop', () => {
  test('dragging the end shows it moving, and plays only when let go', async () => {
    const { result, engine, setLoop } = setup({ a: 10, b: 20, on: false });
    act(() => result.current.dragEdge('b', 15.8, false));
    expect(result.current.loop).toEqual({ a: 10, b: 16, on: true });
    expect(result.current.dragging).toBe(true);
    expect(setLoop).not.toHaveBeenCalled();
    expect(engine.seek).not.toHaveBeenCalled();
    expect(engine.play).not.toHaveBeenCalled();

    await act(async () => result.current.dragEdge('b', 15.8, true));
    expect(setLoop.mock.calls).toEqual([[{ a: 10, b: 16, on: true }]]);
    expect(engine.seek.mock.calls).toEqual([[14]]);
    expect(engine.playing).toBe(true);
    expect(result.current.dragging).toBe(false);
    expect(result.current.message).toBe(LAST_TWO);
  });

  test('the new range is saved before the jump, so the old loop cannot catch it', async () => {
    const { result, engine, setLoop } = setup({ a: 10, b: 20, on: true });
    await act(async () => result.current.dragEdge('b', 40, true));
    expect(setLoop.mock.invocationCallOrder[0]).toBeLessThan(engine.seek.mock.invocationCallOrder[0]);
    expect(engine.seek.mock.invocationCallOrder[0]).toBeLessThan(engine.play.mock.invocationCallOrder[0]);
  });

  test('moving the start, or choosing a range, plays from the start', async () => {
    const moved = setup({ a: 10, b: 20, on: true });
    await act(async () => moved.result.current.dragEdge('a', 12, true));
    expect(moved.engine.seek).toHaveBeenLastCalledWith(12);
    expect(moved.result.current.message).toBe(FROM_START);

    const chosen = setup();
    await act(async () => chosen.result.current.select({ a: 30, b: 40 }, true));
    expect(chosen.engine.seek).toHaveBeenLastCalledWith(30);
    expect(chosen.engine.playing).toBe(true);
    expect(chosen.result.current.message).toBe(FROM_START);
  });

  test('a range shorter than 2 seconds plays whole', async () => {
    localStorage.setItem('snap-to-beats', 'off');
    const { result, engine } = setup({ a: 10, b: 20, on: true });
    await act(async () => result.current.dragEdge('b', 11.5, true));
    expect(engine.seek).toHaveBeenLastCalledWith(10);
    expect(result.current.message).toBe(FROM_START);
  });

  test('an end that snaps back to where it was is still heard, without an undo step', async () => {
    const { result, engine, setLoop, update } = setup({ a: 10, b: 20, on: false });
    act(() => result.current.dragEdge('b', 25, false));
    await act(async () => result.current.dragEdge('b', 20.1, true));
    expect(result.current.dragging).toBe(false);
    expect(setLoop).not.toHaveBeenCalled();
    expect(update.mock.calls).toEqual([[{ loop: { a: 10, b: 20, on: true } }]]);
    expect(engine.seek).toHaveBeenLastCalledWith(18);
    expect(engine.playing).toBe(true);
  });

  test('a typed time that was only left behind is saved, without a sound or turning the loop on', async () => {
    const { result, engine, setLoop } = setup({ a: 10, b: 20, on: false });
    await act(async () => result.current.typeTime('b', 25, false));
    expect(setLoop.mock.calls).toEqual([[{ a: 10, b: 25, on: false }]]);
    expect(engine.seek).not.toHaveBeenCalled();
    expect(engine.play).not.toHaveBeenCalled();
  });

  test('a song without beats takes any range, with snapping on', async () => {
    const { result, setLoop } = setup(null, []);
    expect(result.current.snap).toBe(true);
    await act(async () => result.current.select({ a: 10.3, b: 15.8 }, true));
    expect(setLoop).toHaveBeenCalledWith({ a: 10.3, b: 15.8, on: true });
  });

  test('the same message twice counts as a new one', async () => {
    const { result } = setup({ a: 10, b: 20, on: true });
    await act(async () => result.current.stepEdge('b', 1));
    const first = result.current.messageId;
    await act(async () => result.current.stepEdge('b', 1));
    expect(result.current.message).toBe(LAST_TWO);
    expect(result.current.messageId).toBeGreaterThan(first);
  });

  test('an interrupted drag brings the old range back and saves nothing', () => {
    const { result, setLoop } = setup({ a: 10, b: 20, on: true });
    act(() => result.current.dragEdge('b', 40, false));
    act(() => result.current.cancelSelect());
    expect(result.current.loop).toEqual({ a: 10, b: 20, on: true });
    expect(setLoop).not.toHaveBeenCalled();
  });

  test('arrows, typed times and Shift+click follow the same rule', async () => {
    const start = { a: 10, b: 20, on: true };
    const run = async (act_: (p: ReturnType<typeof usePlayer>) => void) => {
      const s = setup(start);
      await act(async () => act_(s.result.current));
      return [s.setLoop.mock.calls[0][0], s.engine.seek.mock.lastCall![0]];
    };
    expect(await run((p) => p.stepEdge('b', 1))).toEqual([{ a: 10, b: 21, on: true }, 19]);
    expect(await run((p) => p.stepEdge('a', -1))).toEqual([{ a: 9, b: 20, on: true }, 9]);
    expect(await run((p) => p.typeTime('length', 4, true))).toEqual([{ a: 10, b: 14, on: true }, 12]);
    expect(await run((p) => p.typeTime('a', 5, true))).toEqual([{ a: 5, b: 20, on: true }, 5]);
    expect(await run((p) => p.extendTo(30))).toEqual([{ a: 10, b: 30, on: true }, 28]);
    expect(await run((p) => p.extendTo(4))).toEqual([{ a: 4, b: 20, on: true }, 4]);
  });

  test('Start here never interrupts; End here plays the end only if the song is playing', async () => {
    const { result, engine, setLoop } = setup({ a: 10, b: 20, on: true });
    engine.at = 15;
    await act(async () => result.current.here('a'));
    await act(async () => result.current.here('b'));
    expect(setLoop.mock.calls).toEqual([[{ a: 15, b: 20, on: true }], [{ a: 10, b: 15, on: true }]]);
    expect(engine.seek).not.toHaveBeenCalled();
    expect(engine.play).not.toHaveBeenCalled();

    await act(async () => result.current.togglePlay());
    engine.at = 16;
    await act(async () => result.current.here('a'));
    expect(engine.seek).not.toHaveBeenCalled();
    await act(async () => result.current.here('b'));
    expect(engine.seek.mock.calls).toEqual([[14]]);
  });

  test('says to press Play when the browser refuses, or never answers', async () => {
    const refused = setup({ a: 10, b: 20, on: true });
    refused.engine.play.mockImplementation(async () => {});
    await act(async () => refused.result.current.dragEdge('b', 15, true));
    expect(refused.setLoop).toHaveBeenCalled();
    expect(refused.result.current.message).toBe(PRESS_PLAY);

    vi.useFakeTimers();
    try {
      const silent = setup({ a: 10, b: 20, on: true });
      silent.engine.play.mockImplementation(() => new Promise(() => {}));
      await act(async () => {
        silent.result.current.dragEdge('b', 15, true);
        await vi.advanceTimersByTimeAsync(1000);
      });
      expect(silent.setLoop).toHaveBeenCalled();
      expect(silent.result.current.message).toBe(PRESS_PLAY);
      await act(async () => void (await vi.advanceTimersByTimeAsync(4000)));
      expect(silent.result.current.message).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  test.each<[string, (p: ReturnType<typeof usePlayer>) => void]>([
    ['choosing a range', (p) => p.select({ a: 50, b: 60 }, true)],
    ['moving an end', (p) => p.stepEdge('b', 1)],
    ['Start here', (p) => p.here('a')],
    ['undo', (p) => p.undo()],
  ])('%s drops the taps being recorded', async (_name, change) => {
    const { result, engine, edits } = setup({ a: 20, b: 24, on: true });
    for (const t of [18, 20.1, 21.2, 22.1]) {
      engine.at = t;
      await act(async () => result.current.tap());
    }
    await act(async () => change(result.current));
    expect(result.current.tapping).toBe(false);
    act(() => void engine.dispatchEvent(new Event('wrapped')));
    expect(edits).toHaveLength(0);
  });
});

test('play starts from wherever the playhead is', async () => {
  const { result, engine } = setup({ a: 20, b: 30, on: true });
  engine.at = 50;
  await act(async () => result.current.togglePlay());
  expect(engine.seek).not.toHaveBeenCalled();
});

test('dragging the playhead is silent, then goes on only if it was playing', async () => {
  const { result, engine } = setup();
  await act(async () => result.current.scrub(30, false));
  await act(async () => result.current.scrub(31, true));
  expect(engine.play).not.toHaveBeenCalled();

  await act(async () => result.current.togglePlay());
  await act(async () => result.current.scrub(40, false));
  expect(engine.playing).toBe(false);
  expect(result.current.dragging).toBe(true);
  await act(async () => result.current.scrub(41, false));
  await act(async () => result.current.scrub(42, true));
  expect(engine.seek).toHaveBeenLastCalledWith(42);
  expect(engine.playing).toBe(true);
  expect(result.current.dragging).toBe(false);
});

test('home goes to the start of a loop that is on, otherwise of the song', () => {
  const on = setup({ a: 20, b: 30, on: true });
  act(() => on.result.current.home());
  expect(on.engine.seek).toHaveBeenLastCalledWith(20);
  const off = setup({ a: 20, b: 30, on: false });
  act(() => off.result.current.home());
  expect(off.engine.seek).toHaveBeenLastCalledWith(0);
});

test('with snapping off, a range stays exactly where it was put, and the choice is remembered', () => {
  const first = setup();
  expect(first.result.current.snap).toBe(true);
  act(() => first.result.current.toggleSnap());
  act(() => first.result.current.select({ a: 10.3, b: 15.8 }, true));
  expect(first.setLoop).toHaveBeenCalledWith({ a: 10.3, b: 15.8, on: true });
  expect(setup().result.current.snap).toBe(false);
});
