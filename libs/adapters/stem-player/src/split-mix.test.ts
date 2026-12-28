import { DEFAULT_MIX, type SongLevels } from '@tempodojo/core-songlab';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StemSong } from './contract';
import { feltBeats } from './felt-beats';
import type { SoundEngine } from './sound-engine';
import { createSplitPlayer, type SplitPlayerDeps } from './split-player';
import { FakeEngine, FakePicture } from './test-fakes';

function makeSong(overrides: Partial<StemSong> = {}): StemSong {
  return {
    id: 'song-1',
    video: 'dQw4w9WgXcQ',
    title: 'Example Song',
    artist: 'Example Artist',
    status: 'ready',
    progress: 100,
    error: null,
    worker: 'ok',
    duration: 100,
    frames: 100 * 44100,
    pieces: 20,
    shift: 0,
    ...overrides,
  };
}

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function setup(options?: {
  song?: Partial<StemSong>;
  drums?: boolean;
  deferEngine?: boolean;
}) {
  const now = () => Date.now();
  const engine = new FakeEngine(now);
  const picture = new FakePicture(now);
  const engineGate = deferred<SoundEngine>();

  const deps: SplitPlayerDeps = {
    openSound() {
      if (options?.deferEngine) return engineGate.promise;
      return Promise.resolve(engine);
    },
    openPicture: () => picture,
    used: vi.fn(),
    now,
  };

  const player = createSplitPlayer(makeSong(options?.song), options?.drums ?? true, deps);

  return {
    player,
    engine,
    picture,
    resolveEngine: () => engineGate.resolve(engine),
  };
}

describe('DEFAULT_MIX', () => {
  it('defaults to empty levels, click off, clickLevel 60', () => {
    expect(DEFAULT_MIX).toEqual({ levels: {}, click: false, clickLevel: 60 });
  });
});

describe('createSplitPlayer levels and click', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('converts part levels using (n / 100) ** 2 and treats missing parts as 100', async () => {
    const h = setup({ drums: true });
    await h.player.ready;

    h.player.setLevels({ vocals: 50, drums: 80, bass: 0, guitar: 60 });
    expect(h.engine.gains.vocals).toBeCloseTo(0.25, 10);
    expect(h.engine.gains.drums).toBeCloseTo(0.64, 10);
    expect(h.engine.gains.bass).toBe(0);
    expect(h.engine.gains.guitar).toBeCloseTo(0.36, 10);
    expect(h.engine.gains.piano).toBe(1);
    expect(h.engine.gains.other).toBe(1);

    // Omitting a previously lowered part resets it to 100
    h.player.setLevels({ piano: 20 });
    expect(h.engine.gains.vocals).toBe(1);
    expect(h.engine.gains.drums).toBe(1);
    expect(h.engine.gains.bass).toBe(1);
    expect(h.engine.gains.guitar).toBe(1);
    expect(h.engine.gains.piano).toBeCloseTo(0.04, 10);
    expect(h.engine.gains.other).toBe(1);
  });

  it('keeps drums silent while drums are off and restores the drums level when turned on', async () => {
    const h = setup({ drums: false });
    await h.player.ready;

    expect(h.engine.gains.drums).toBe(0);
    expect(h.engine.gains.vocals).toBe(1);

    h.player.setLevels({ drums: 50, vocals: 80 });
    expect(h.engine.gains.drums).toBe(0);
    expect(h.engine.gains.vocals).toBeCloseTo(0.64, 10);

    h.player.setDrums(true);
    expect(h.engine.gains.drums).toBeCloseTo(0.25, 10);
    expect(h.engine.gains.vocals).toBeCloseTo(0.64, 10);

    h.player.setDrums(false);
    expect(h.engine.gains.drums).toBe(0);
    expect(h.engine.gains.vocals).toBeCloseTo(0.64, 10);
  });

  it('sets beats once on engine open in split times (unshifted) and applies click curve', async () => {
    const beats: NonNullable<StemSong['beats']> = [
      [0.5, 1],
      [1.0, 0],
      [1.5, 0],
      [2.0, 0],
    ];
    const h = setup({ song: { shift: 5, beats } });
    await h.player.ready;

    expect(h.engine.beatsCalls).toHaveLength(1);
    expect(h.engine.beats).toEqual([
      { t: 0.5, down: true },
      { t: 1.0, down: false },
      { t: 1.5, down: false },
      { t: 2.0, down: false },
    ]);
    expect(h.engine.click).toBe(0);

    h.player.setClick(60);
    expect(h.engine.click).toBeCloseTo(0.36, 10);

    h.player.setClick(50);
    expect(h.engine.click).toBeCloseTo(0.25, 10);

    h.player.setClick(100);
    expect(h.engine.click).toBe(1);

    h.player.setClick(0);
    expect(h.engine.click).toBe(0);

    // Further player operations never call setBeats again
    h.player.play();
    await vi.advanceTimersByTimeAsync(200);
    h.player.seek(10);
    h.player.setLoop({ a: 10, b: 20 });
    h.player.setRate(0.75);
    h.player.setLevels({ vocals: 50 });
    expect(h.engine.beatsCalls).toHaveLength(1);
  });

  it('does not shift beats with negative shift either', async () => {
    const beats: NonNullable<StemSong['beats']> = [
      [10.25, 1],
      [10.75, 0],
    ];
    const h = setup({ song: { shift: -5, beats } });
    await h.player.ready;

    expect(h.engine.beatsCalls).toHaveLength(1);
    expect(h.engine.beats).toEqual([
      { t: 10.25, down: true },
      { t: 10.75, down: false },
    ]);
  });

  it('does nothing on setClick when the song has missing or empty beats', async () => {
    for (const beats of [undefined, [] as [number, 0 | 1][]]) {
      const h = setup({ song: { beats }, deferEngine: true });
      h.player.setClick(80);
      h.resolveEngine();
      await h.player.ready;

      expect(h.engine.beatsCalls).toHaveLength(0);
      expect(h.engine.clickCalls).toHaveLength(0);
      expect(h.engine.click).toBe(0);

      h.player.setClick(100);
      expect(h.engine.clickCalls).toHaveLength(0);
      expect(h.engine.click).toBe(0);
      h.player.destroy();
    }
  });

  it('applies levels, drums and click set before the sound opens', async () => {
    const beats: NonNullable<StemSong['beats']> = [
      [0.5, 1],
      [1.0, 0],
    ];
    const h = setup({ song: { beats }, drums: true, deferEngine: true });

    h.player.setLevels({ vocals: 50, drums: 80, bass: 0 });
    h.player.setDrums(false);
    h.player.setClick(60);

    h.resolveEngine();
    await h.player.ready;

    expect(h.engine.gains.vocals).toBeCloseTo(0.25, 10);
    expect(h.engine.gains.drums).toBe(0);
    expect(h.engine.gains.bass).toBe(0);
    expect(h.engine.gains.guitar).toBe(1);
    expect(h.engine.gains.piano).toBe(1);
    expect(h.engine.gains.other).toBe(1);
    expect(h.engine.beatsCalls).toHaveLength(1);
    expect(h.engine.click).toBeCloseTo(0.36, 10);

    // Turning drums on after open uses the level set before open
    h.player.setDrums(true);
    expect(h.engine.gains.drums).toBeCloseTo(0.64, 10);
  });

  it('applies drums turned on before the sound opens with the pre-set drums level', async () => {
    const h = setup({ drums: false, deferEngine: true });
    h.player.setLevels({ drums: 40 });
    h.player.setDrums(true);

    h.resolveEngine();
    await h.player.ready;

    expect(h.engine.gains.drums).toBeCloseTo(0.16, 10);
  });

  it('clamps out-of-range values and falls back for non-finite values (100 for parts, 0 for click)', async () => {
    const beats: NonNullable<StemSong['beats']> = [
      [0.5, 1],
      [1.0, 0],
    ];
    const h = setup({ song: { beats }, drums: true });
    await h.player.ready;

    const weird: SongLevels = {
      vocals: -25,
      drums: 150,
      bass: Number.NaN,
      guitar: Number.POSITIVE_INFINITY,
      piano: Number.NEGATIVE_INFINITY,
      other: 50,
    };
    h.player.setLevels(weird);

    expect(h.engine.gains.vocals).toBe(0);
    expect(h.engine.gains.drums).toBe(1);
    expect(h.engine.gains.bass).toBe(1);
    expect(h.engine.gains.guitar).toBe(1);
    expect(h.engine.gains.piano).toBe(1);
    expect(h.engine.gains.other).toBeCloseTo(0.25, 10);

    h.player.setClick(150);
    expect(h.engine.click).toBe(1);

    h.player.setClick(-10);
    expect(h.engine.click).toBe(0);

    h.player.setClick(80);
    expect(h.engine.click).toBeCloseTo(0.64, 10);

    h.player.setClick(Number.NaN);
    expect(h.engine.click).toBe(0);

    h.player.setClick(80);
    h.player.setClick(Number.POSITIVE_INFINITY);
    expect(h.engine.click).toBe(0);

    h.player.setClick(80);
    h.player.setClick(Number.NEGATIVE_INFINITY);
    expect(h.engine.click).toBe(0);
  });

  it('ignores setLevels and setClick after destroy', async () => {
    const h = setup({ song: { beats: [[0.5, 1]] } });
    await h.player.ready;

    h.player.destroy();
    const clickCount = h.engine.clickCalls.length;
    h.player.setLevels({ vocals: 0 });
    h.player.setClick(80);

    expect(h.engine.gains.vocals).toBe(1);
    expect(h.engine.clickCalls).toHaveLength(clickCount);
  });

  it('gives the engine felt beats on open and updates them via setDouble, also while playing', async () => {
    const raw: NonNullable<StemSong['beats']> = [];
    let t = 1;
    for (let i = 0; i < 60; i++) {
      raw.push([Math.round(t * 50) / 50, i % 6 === 0 ? 1 : 0]);
      t += 60 / 210;
    }
    const expectedNormal = feltBeats(raw, false).map(([bt, down]) => ({ t: bt, down: down === 1 }));
    const expectedDouble = feltBeats(raw, true).map(([bt, down]) => ({ t: bt, down: down === 1 }));
    expect(expectedNormal.length).toBeLessThan(raw.length);
    expect(expectedDouble.length).toBe(raw.length);

    const h = setup({ song: { beats: raw } });
    await h.player.ready;

    expect(h.engine.beatsCalls).toHaveLength(1);
    expect(h.engine.beats).toEqual(expectedNormal);

    // Start playing and toggle double while playing.
    h.player.play();
    await vi.advanceTimersByTimeAsync(400);
    expect(h.engine.playing).toBe(true);

    h.player.setDouble(true);
    expect(h.engine.beatsCalls).toHaveLength(2);
    expect(h.engine.beats).toEqual(expectedDouble);

    // Calling setDouble with the same value does not resend beats.
    h.player.setDouble(true);
    expect(h.engine.beatsCalls).toHaveLength(2);

    h.player.setDouble(false);
    expect(h.engine.beatsCalls).toHaveLength(3);
    expect(h.engine.beats).toEqual(expectedNormal);

    // Ignored after destroy.
    h.player.destroy();
    h.player.setDouble(true);
    expect(h.engine.beatsCalls).toHaveLength(3);
  });

  it('applies setDouble set before the sound opens and ignores it without beats', async () => {
    const raw: NonNullable<StemSong['beats']> = [];
    let t = 1;
    for (let i = 0; i < 40; i++) {
      raw.push([Math.round(t * 50) / 50, i % 4 === 0 ? 1 : 0]);
      t += 60 / 200;
    }
    const expectedDouble = feltBeats(raw, true).map(([bt, down]) => ({ t: bt, down: down === 1 }));

    const h = setup({ song: { beats: raw }, deferEngine: true });
    h.player.setDouble(true);
    h.resolveEngine();
    await h.player.ready;

    expect(h.engine.beatsCalls).toHaveLength(1);
    expect(h.engine.beats).toEqual(expectedDouble);
    h.player.destroy();

    const noBeats = setup({ song: { beats: [] } });
    await noBeats.player.ready;
    noBeats.player.setDouble(true);
    expect(noBeats.engine.beatsCalls).toHaveLength(0);
    noBeats.player.destroy();
  });
});
