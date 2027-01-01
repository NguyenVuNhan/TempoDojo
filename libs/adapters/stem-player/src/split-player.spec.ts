import { VideoError, type VideoPlayer } from '@tempodojo/youtube';
import type { SplitState, StemSong } from './contract';
import { createSplitPlayer, type SplitPlayerDeps } from './split-player';
import type { SoundEngine } from './sound-engine';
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
  deferPicture?: boolean;
  failPicture?: boolean;
  failEngine?: boolean;
}) {
  const now = () => Date.now();
  const engine = new FakeEngine(now);
  const picture = new FakePicture(now);
  const engineGate = deferred<SoundEngine>();
  const pictureGate = deferred<void>();
  let triggerLost!: (why: 'signed-out' | 'gone') => void;

  if (options?.deferPicture) picture.ready = pictureGate.promise;
  else if (options?.failPicture) picture.ready = Promise.reject(new VideoError('unavailable'));

  const used = vi.fn();
  const deps: SplitPlayerDeps = {
    openSound(onLost) {
      triggerLost = onLost;
      if (options?.failEngine) return Promise.reject(new Error('decode failed'));
      if (options?.deferEngine) return engineGate.promise;
      return Promise.resolve(engine);
    },
    openPicture: () => picture,
    used,
    now,
  };

  const player = createSplitPlayer(makeSong(options?.song), options?.drums ?? true, deps);
  const playing: boolean[] = [];
  const states: SplitState[] = [];
  let ended = 0;
  player.onPlaying((on) => playing.push(on));
  player.onState((s) => states.push(s));
  player.onEnded?.(() => ended++);

  return {
    player,
    engine,
    picture,
    used,
    playing,
    states,
    endedCount: () => ended,
    resolveEngine: () => engineGate.resolve(engine),
    rejectEngine: (err = new Error('boom')) => engineGate.reject(err),
    resolvePicture: () => pictureGate.resolve(),
    rejectPicture: () => pictureGate.reject(new VideoError('unavailable')),
    triggerLost: (why: 'signed-out' | 'gone') => triggerLost(why),
  };
}

describe('createSplitPlayer', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    { shift: 0, min: 0, end: 100, seekZeroSound: 0 },
    { shift: 5, min: 5, end: 105, seekZeroSound: 0 },
    { shift: -5, min: 0, end: 95, seekZeroSound: 5 },
  ])('maps times and clamps seek with shift $shift', async ({ shift, min, end, seekZeroSound }) => {
    const h = setup({ song: { duration: 100, shift } });
    await h.player.ready;

    expect(h.player.duration()).toBe(end);
    expect(h.player.time()).toBe(min);
    expect(h.engine.position()).toBe(seekZeroSound);

    h.player.play();
    expect(h.player.time()).toBe(min);

    await vi.advanceTimersByTimeAsync(200);
    expect(h.engine.playing).toBe(true);
    expect(h.player.time()).toBeCloseTo(min + 0.2, 5);
    expect(h.engine.position()).toBeCloseTo(seekZeroSound + 0.2, 5);

    await vi.advanceTimersByTimeAsync(1000);
    expect(h.player.time()).toBeCloseTo(min + 1.2, 5);

    h.player.pause();
    h.player.seek(0);
    expect(h.player.time()).toBe(min);
    expect(h.engine.position()).toBe(seekZeroSound);

    h.player.seek(200);
    expect(h.player.time()).toBe(end);
    await vi.advanceTimersByTimeAsync(250);
    expect(h.engine.position()).toBe(100);
  });

  it('becomes ready with picture, after picture fails, or 5 s after engine; rejects on broken engine', async () => {
    // Picture pending: resolves 5 s after engine arrives without soundOnly
    const slow = setup({ deferEngine: true, deferPicture: true });
    let slowReady = false;
    void slow.player.ready.then(() => {
      slowReady = true;
    });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(slowReady).toBe(false);

    slow.resolveEngine();
    await vi.advanceTimersByTimeAsync(4999);
    expect(slowReady).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(slowReady).toBe(true);
    expect(slow.player.state().soundOnly).toBe(false);

    // Picture fails before engine arrives: resolves once engine arrives with soundOnly
    const noPic = setup({ deferEngine: true, failPicture: true });
    let noPicReady = false;
    void noPic.player.ready.then(() => {
      noPicReady = true;
    });
    await Promise.resolve();
    expect(noPicReady).toBe(false);
    noPic.resolveEngine();
    await noPic.player.ready;
    expect(noPicReady).toBe(true);
    expect(noPic.player.state().soundOnly).toBe(true);

    // Failing engine sets lost: 'broken' and rejects with VideoError('unavailable')
    const broken = setup({ failEngine: true });
    const err = await broken.player.ready.catch((e: unknown) => e);
    expect(err).toBeInstanceOf(VideoError);
    expect((err as VideoError).code).toBe('unavailable');
    expect(broken.player.state().lost).toBe('broken');
  });

  it('calls context.resume before the first await in play and never starts sound without play', async () => {
    const h = setup();
    await h.player.ready;

    // Actions without an earlier play must never start sound
    h.player.seek(10);
    h.player.setRate(0.5);
    h.player.setDrums(false);
    h.picture.emitPlaying(true);
    h.picture.emitError();
    await vi.advanceTimersByTimeAsync(500);
    expect(h.engine.playing).toBe(false);
    expect(h.engine.resumes).toBe(0);

    const fresh = setup();
    await fresh.player.ready;
    const order: string[] = [];
    const origResume = fresh.engine.context.resume.bind(fresh.engine.context);
    fresh.engine.context.resume = () => {
      order.push('resume');
      return origResume();
    };

    fresh.player.play();
    order.push('after-sync-play');
    await Promise.resolve();
    order.push('microtask');

    expect(order).toEqual(['resume', 'after-sync-play', 'microtask']);
  });

  it('waits on first start for two rising looks within 3 s, marks long at 3 s, and survives a 40 s advert', async () => {
    const h = setup();
    await h.player.ready;

    // Simulate a 40 s advert where picture stays at 0 until 40 s, then plays
    let adOver = false;
    const origPlay = h.picture.play.bind(h.picture);
    h.picture.play = () => {
      if (adOver) origPlay();
    };

    h.player.play();
    expect(h.picture.muted).toBe(true);
    expect(h.player.state()).toMatchObject({ waiting: 'picture', long: false });
    expect(h.engine.playing).toBe(false);

    await vi.advanceTimersByTimeAsync(2900);
    expect(h.player.state().long).toBe(false);
    await vi.advanceTimersByTimeAsync(100);
    expect(h.player.state()).toMatchObject({ waiting: 'picture', long: true });

    await vi.advanceTimersByTimeAsync(37_000);
    expect(h.engine.playing).toBe(false);

    adOver = true;
    origPlay();
    await vi.advanceTimersByTimeAsync(100);
    expect(h.engine.playing).toBe(false); // only 1 rising look so far

    await vi.advanceTimersByTimeAsync(100);
    expect(h.engine.playing).toBe(true);
    expect(h.engine.position()).toBeCloseTo(0.2, 5);
    expect(h.player.state()).toMatchObject({ waiting: null, long: false });
  });

  it('starts engine and picture together on later starts', async () => {
    const h = setup();
    await h.player.ready;

    h.player.play();
    await vi.advanceTimersByTimeAsync(200);
    expect(h.engine.playing).toBe(true);

    h.player.pause();
    expect(h.engine.playing).toBe(false);
    expect(h.picture.playing).toBe(false);

    h.player.play();
    expect(h.player.state().waiting).toBe(null);
    expect(h.picture.playing).toBe(true);
    await Promise.resolve();
    expect(h.engine.playing).toBe(true);
  });

  it('playWithoutPicture starts sound at once while letting the picture join later', async () => {
    const h = setup({ deferPicture: true });
    await vi.advanceTimersByTimeAsync(5000);
    await h.player.ready;

    h.player.play();
    expect(h.player.state().waiting).toBe('picture');

    h.player.playWithoutPicture();
    await Promise.resolve();
    expect(h.engine.playing).toBe(true);
    expect(h.player.state()).toMatchObject({ waiting: null, long: false, soundOnly: false });

    await vi.advanceTimersByTimeAsync(2000);
    h.resolvePicture();
    await Promise.resolve();
    expect(h.picture.playing).toBe(true);
    expect(h.picture.muted).toBe(true);
    expect(h.picture.time()).toBeCloseTo(2, 5);
  });

  it.each(['ready-reject', 'onError'] as const)(
    'sets soundOnly and starts a waiting song right away when picture fails via %s',
    async (kind) => {
      const h = setup({ deferPicture: kind === 'ready-reject' });
      if (kind === 'ready-reject') await vi.advanceTimersByTimeAsync(5000);
      await h.player.ready;

      // Freeze picture so play stays in waiting: 'picture'
      h.picture.play = () => undefined;
      h.player.play();
      expect(h.player.state().waiting).toBe('picture');
      expect(h.engine.playing).toBe(false);

      if (kind === 'ready-reject') h.rejectPicture();
      else h.picture.emitError();

      await Promise.resolve();
      await Promise.resolve();
      expect(h.player.state()).toMatchObject({ soundOnly: true, waiting: null, long: false });
      expect(h.engine.playing).toBe(true);
    },
  );

  it('pauses picture, sets blocked and reports onPlaying(false) when browser refuses sound, cleared on next play', async () => {
    const h = setup();
    await h.player.ready;
    h.engine.refuse = true;

    h.player.play();
    await vi.advanceTimersByTimeAsync(200); // picture moves, engine.play() is called
    expect(h.engine.playing).toBe(false);
    expect(h.playing).toEqual([]);

    await vi.advanceTimersByTimeAsync(799);
    expect(h.player.state().blocked).toBe(false);

    await vi.advanceTimersByTimeAsync(1);
    expect(h.player.state().blocked).toBe(true);
    expect(h.picture.playing).toBe(false);
    expect(h.playing).toEqual([false]);

    h.engine.refuse = false;
    h.player.play();
    expect(h.player.state().blocked).toBe(false);
    await Promise.resolve();
    expect(h.engine.playing).toBe(true);
    expect(h.playing).toEqual([false, true]);
  });

  it('pause stops both during wait and play, and self-stopping engine pauses picture and reports false', async () => {
    const h = setup();
    await h.player.ready;

    // Pause during wait
    h.player.play();
    expect(h.picture.playing).toBe(true);
    expect(h.player.state().waiting).toBe('picture');
    h.player.pause();
    expect(h.picture.playing).toBe(false);
    expect(h.player.state().waiting).toBe(null);

    // Start properly, then engine pauses itself (like a phone call)
    h.player.play();
    await vi.advanceTimersByTimeAsync(200);
    expect(h.engine.playing).toBe(true);
    expect(h.picture.playing).toBe(true);

    h.engine.pause();
    expect(h.picture.playing).toBe(false);
    expect(h.playing).toEqual([true, false]);
  });

  it('reports onEnded before onPlaying(false), stops picture at start, and ignores early picture end', async () => {
    const h = setup({ song: { shift: 5, duration: 100 } });
    await h.player.ready;

    const events: string[] = [];
    h.player.onEnded?.(() => events.push('ended'));
    h.player.onPlaying((on) => events.push(`playing:${on}`));

    h.player.play();
    await vi.advanceTimersByTimeAsync(200);

    // Picture ending before sound changes nothing
    h.picture.emitEnded();
    expect(h.engine.playing).toBe(true);
    expect(events).toEqual(['playing:true']);

    // Engine ending reports onEnded then onPlaying(false), stops picture at beginning (5)
    h.engine.emitEnded();
    expect(events).toEqual(['playing:true', 'ended', 'playing:false']);
    expect(h.picture.playing).toBe(false);
    expect(h.picture.time()).toBe(5);
    expect(h.player.time()).toBe(5);
  });

  it('reports onPlaying(true) only when sound is heard and throttles used() to once per 30 minutes', async () => {
    const h = setup();
    await h.player.ready;

    h.player.play();
    expect(h.playing).toEqual([]);
    expect(h.used).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(200);
    expect(h.playing).toEqual([true]);
    expect(h.used).toHaveBeenCalledTimes(1);

    h.player.pause();
    await vi.advanceTimersByTimeAsync(29 * 60 * 1000);
    h.player.play();
    await Promise.resolve();
    expect(h.used).toHaveBeenCalledTimes(1);

    h.player.pause();
    await vi.advanceTimersByTimeAsync(60 * 1000);
    h.player.play();
    await Promise.resolve();
    expect(h.used).toHaveBeenCalledTimes(2);
  });

  it('forwards setRate, falls back rates without picture, and sets drums gain', async () => {
    const h = setup({ drums: false });
    h.picture.allowed = [0.5, 1, 1.5];
    await h.player.ready;

    expect(h.engine.gains).toEqual({
      vocals: 1,
      drums: 0,
      bass: 1,
      guitar: 1,
      piano: 1,
      other: 1,
    });
    expect(h.player.rates()).toEqual([0.5, 1, 1.5]);

    h.player.setRate(0.75);
    expect(h.engine.speed).toBe(0.75);
    expect(h.picture.rate).toBe(0.75);

    h.player.setDrums(true);
    expect(h.engine.gains.drums).toBe(1);
    expect(h.engine.gains.vocals).toBe(1);

    h.picture.emitError();
    expect(h.player.rates()).toEqual([0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2]);
  });

  it.each(['signed-out', 'gone'] as const)(
    'onLost(%s) pauses both, sets lost and reports onPlaying(false)',
    async (why) => {
      const h = setup();
      await h.player.ready;

      h.player.play();
      await vi.advanceTimersByTimeAsync(200);
      expect(h.engine.playing).toBe(true);

      h.triggerLost(why);
      expect(h.engine.playing).toBe(false);
      expect(h.picture.playing).toBe(false);
      expect(h.player.state().lost).toBe(why);
      expect(h.playing).toEqual([true, false]);

      // Lost is final
      h.player.play();
      await vi.advanceTimersByTimeAsync(200);
      expect(h.engine.playing).toBe(false);
    },
  );

  it('destroy is idempotent, silences all callbacks, and disposes an engine arriving later', async () => {
    // Destroy while waiting
    const h = setup();
    await h.player.ready;
    h.player.play();
    h.player.destroy();
    h.player.destroy();
    expect(h.picture.destroyed).toBe(true);
    expect(h.engine.disposed).toBe(true);

    const stateCount = h.states.length;
    const playCount = h.playing.length;
    h.triggerLost('gone');
    h.engine.emitEnded();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(h.states).toHaveLength(stateCount);
    expect(h.playing).toHaveLength(playCount);
    expect(h.endedCount()).toBe(0);

    // Destroy while engine is still opening
    const opening = setup({ deferEngine: true });
    opening.player.destroy();
    expect(opening.picture.destroyed).toBe(true);
    opening.resolveEngine();
    await Promise.resolve();
    await Promise.resolve();
    expect(opening.engine.disposed).toBe(true);
    expect(opening.states).toEqual([]);

    // Loop methods are safe no-ops in this step
    const unsub = h.player.onLoopPass(vi.fn());
    h.player.setLoop({ a: 1, b: 2 });
    unsub();
  });

  it('stays silent when paused, blocked or lost while the browser is still starting the sound', async () => {
    for (const stop of ['pause', 'blocked', 'lost'] as const) {
      const h = setup({ failPicture: true });
      await vi.advanceTimersByTimeAsync(0);
      const gate = deferred();
      h.engine.context.resume = () => gate.promise;
      h.player.play();
      if (stop === 'pause') h.player.pause();
      if (stop === 'blocked') await vi.advanceTimersByTimeAsync(800);
      if (stop === 'lost') h.triggerLost('gone');
      gate.resolve();
      await vi.advanceTimersByTimeAsync(10);
      expect(h.engine.playing, stop).toBe(false);
      expect(h.playing, stop).not.toContain(true);
      h.player.destroy();
    }
  });

  it('passes on a finger in the picture, for the controls over it', () => {
    const h = setup();
    const off = () => undefined;
    const picture = h.picture as VideoPlayer;
    picture.onTap = vi.fn(() => off);
    const cb = () => undefined;
    expect(h.player.onTap?.(cb)).toBe(off);
    expect(picture.onTap).toHaveBeenCalledWith(cb);
    h.player.destroy();
  });
});
