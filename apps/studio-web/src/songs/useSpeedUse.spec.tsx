import { act, renderHook } from '@testing-library/react';
import type { KvRepository } from '@tempodojo/storage';

import { useSpeedUse } from './useSpeedUse';

const NOW = 1_800_000_000_000;

function memoryKv(initial?: unknown) {
  const rows = new Map<string, unknown>(initial === undefined ? [] : [['speed-use', initial]]);
  const kv = {
    rows,
    get: vi.fn(async (key: string) => rows.get(key)),
    set: vi.fn(async (key: string, value: unknown) => void rows.set(key, value)),
  };
  return kv as typeof kv & KvRepository;
}

type Now = { playing: boolean; percent: number; counts: boolean };
const playing = (percent = 80): Now => ({ playing: true, percent, counts: true });

async function setup(kv: KvRepository | undefined, first: Now = playing()) {
  const hook = renderHook((now: Now) => useSpeedUse(kv, now), { initialProps: first });
  await wait(0);
  return hook;
}

const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const stored = (kv: ReturnType<typeof memoryKv>) => kv.rows.get('speed-use') as Record<string, { sec: number }>;
const seconds = (kv: ReturnType<typeof memoryKv>, percent: number) => stored(kv)?.[percent]?.sec;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
});
afterEach(() => {
  vi.useRealTimers();
});

describe('useSpeedUse', () => {
  it('counts nothing after 9.9 seconds', async () => {
    const kv = memoryKv();
    const { unmount } = await setup(kv);
    await wait(9_900);
    unmount();
    await wait(0);
    expect(kv.set).not.toHaveBeenCalled();
  });

  it('adds the 10 seconds once they are played', async () => {
    const kv = memoryKv();
    await setup(kv);
    await wait(10_000);
    expect(seconds(kv, 80)).toBeCloseTo(10);
  });

  it('writes at most every 10 seconds and the rest on pause', async () => {
    const kv = memoryKv();
    const { rerender } = await setup(kv);
    await wait(19_000);
    expect(kv.set).toHaveBeenCalledTimes(1);
    await wait(1_000);
    expect(kv.set).toHaveBeenCalledTimes(2);
    expect(seconds(kv, 80)).toBeCloseTo(20, 2);
    await wait(3_500);
    rerender({ ...playing(), playing: false });
    await wait(0);
    expect(seconds(kv, 80)).toBeCloseTo(23.5, 2);
    await wait(60_000);
    expect(kv.set).toHaveBeenCalledTimes(3);
  });

  it('keeps the time over a pause', async () => {
    const kv = memoryKv();
    const { rerender } = await setup(kv);
    await wait(6_000);
    rerender({ ...playing(), playing: false });
    await wait(60_000);
    rerender(playing());
    await wait(4_000);
    expect(seconds(kv, 80)).toBeCloseTo(10);
  });

  it('starts again when the speed changes', async () => {
    const kv = memoryKv();
    const { rerender } = await setup(kv);
    await wait(6_000);
    rerender(playing(85));
    await wait(6_000);
    rerender(playing(80));
    await wait(6_000);
    expect(kv.set).not.toHaveBeenCalled();
    await wait(4_000);
    expect(seconds(kv, 80)).toBeCloseTo(10);
    expect(seconds(kv, 85)).toBeUndefined();
  });

  it('keeps what was counted when the speed changes', async () => {
    const kv = memoryKv();
    const { rerender } = await setup(kv);
    await wait(14_000);
    rerender(playing(90));
    await wait(0);
    expect(seconds(kv, 80)).toBeCloseTo(14, 2);
  });

  it.each([
    ['the trainer or correct by ear', { ...playing(), counts: false }],
    ['100 %', playing(100)],
    ['175 %', playing(175)],
  ])('never counts %s', async (_name, now) => {
    const kv = memoryKv();
    const { unmount } = await setup(kv, now);
    await wait(60_000);
    unmount();
    await wait(0);
    expect(kv.set).not.toHaveBeenCalled();
  });

  it('writes the rest on leaving', async () => {
    const kv = memoryKv();
    const { unmount } = await setup(kv);
    await wait(13_000);
    unmount();
    await wait(0);
    expect(seconds(kv, 80)).toBeCloseTo(13, 2);
  });

  it('reads again before each write', async () => {
    const kv = memoryKv();
    await setup(kv);
    await wait(10_000);
    kv.rows.set('speed-use', { ...stored(kv), '65': { sec: 500, at: Date.now() } });
    await wait(10_000);
    expect(seconds(kv, 65)).toBeCloseTo(500, 0);
    expect(seconds(kv, 80)).toBeCloseTo(20, 2);
  });

  it('gives the quick speeds from what is stored', async () => {
    const kv = memoryKv({ '55': { sec: 100, at: NOW } });
    const { result } = await setup(kv, { ...playing(), playing: false });
    expect(result.current.quick('fine')).toEqual([55, 70, 80, 90]);
    expect(result.current.quick('listed')).toEqual([50, 75, 125, 150]);
  });

  it('knows a speed it has just counted', async () => {
    const kv = memoryKv();
    const { result } = await setup(kv, playing(55));
    await wait(10_000);
    expect(result.current.quick('fine')).toEqual([55, 70, 80, 90]);
  });

  it.each(['get', 'set'] as const)('plays on in silence when %s fails', async (method) => {
    const kv = memoryKv();
    kv[method].mockRejectedValue(new Error('broken'));
    const { result, unmount } = await setup(kv);
    await wait(30_000);
    expect(result.current.quick('fine')).toEqual([60, 70, 80, 90]);
    if (method === 'get') expect(kv.set).not.toHaveBeenCalled();
    unmount();
    await wait(0);
  });

  it('does without storage', async () => {
    const { result, unmount } = await setup(undefined);
    await wait(30_000);
    expect(result.current.quick('fine')).toEqual([60, 70, 80, 90]);
    unmount();
  });

  /** The clock moves on while no tick comes, then one tick does. */
  const tickAfter = async (ms: number) => {
    vi.setSystemTime(Date.now() + ms - 1_000);
    await wait(1_000);
  };

  it('does not count the hours a laptop slept', async () => {
    const kv = memoryKv();
    const { unmount } = await setup(kv);
    await wait(20_000);
    await tickAfter(8 * 3_600_000);
    unmount();
    await wait(0);
    // 20 s and at most 61 s of the gap; the older seconds weigh a little less.
    expect(seconds(kv, 80)).toBeGreaterThan(80);
    expect(seconds(kv, 80)).toBeLessThanOrEqual(81);
  });

  it('counts a background tab that ticks once a minute', async () => {
    const kv = memoryKv();
    const { unmount } = await setup(kv);
    for (let i = 0; i < 3; i++) await tickAfter(60_000);
    unmount();
    await wait(0);
    expect(seconds(kv, 80)).toBeCloseTo(180, 1);
  });
});
