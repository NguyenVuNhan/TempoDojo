import { VideoError, type VideoPlayer } from '@tempodojo/youtube';
import { createSplitPlayer } from './split-player';
import { FakeEngine, FakePicture } from './test-fakes';

const song = {
  id: 'song-1',
  video: 'dQw4w9WgXcQ',
  title: 'Example Song',
  artist: 'Example Artist',
  status: 'ready' as const,
  progress: 100,
  error: null,
  worker: 'ok' as const,
  duration: 100,
  frames: 100 * 44100,
  pieces: 20,
  shift: 0,
};

/** A picture that says which speed it plays, like YouTube: `takes` turns the asked speed into the played one. */
function sayingPicture(base: FakePicture, takes: (asked: number, was: number) => number, lagMs = 0) {
  let speed = 1;
  const listeners = new Set<(rate: number) => void>();
  const say = (next: number) => {
    if (next === speed) return;
    speed = next;
    base.setRate(next);
    for (const cb of [...listeners]) cb(next);
  };
  const player: VideoPlayer = {
    get ready() {
      return base.ready;
    },
    play: () => base.play(),
    pause: () => base.pause(),
    seek: (sec) => base.seek(sec),
    mute: () => base.mute(),
    time: () => base.time(),
    duration: () => base.duration(),
    rates: () => base.rates(),
    setRate: (asked) => {
      if (lagMs) setTimeout(() => say(takes(asked, speed)), lagMs);
      else say(takes(asked, speed));
    },
    onPlaying: (cb) => base.onPlaying(cb),
    onEnded: (cb) => base.onEnded(cb),
    onError: (cb) => base.onError(cb),
    destroy: () => base.destroy(),
    rate: () => speed,
    onRate: (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
  };
  return { player, say };
}

const takesAll = (asked: number) => asked;
/** YouTube rounds down to steps of 5 %. */
const inFives = (asked: number) => Math.floor(Math.round(asked * 100) / 5) / 20;
const refuses = (_asked: number, was: number) => was;

function setup(takes: (asked: number, was: number) => number = takesAll, options: { lagMs?: number; ready?: Promise<void> } = {}) {
  const engine = new FakeEngine(() => Date.now());
  const base = new FakePicture(() => Date.now());
  if (options.ready) base.ready = options.ready;
  const picture = sayingPicture(base, takes, options.lagMs);
  const player = createSplitPlayer(song, true, {
    openSound: () => Promise.resolve(engine),
    openPicture: () => picture.player,
    used: () => undefined,
  });
  const heard: number[] = [];
  player.onRate?.((rate) => heard.push(rate));
  return { player, engine, base, say: picture.say, heard };
}

const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);

describe('createSplitPlayer speed', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('passes a normal change on once and keeps the sound at it', async () => {
    const h = setup(takesAll, { lagMs: 100 });
    await h.player.ready;
    expect(h.player.rate?.()).toBe(1);

    h.player.setRate(0.85);
    expect(h.engine.speed).toBe(0.85);
    expect(h.heard).toEqual([]);

    await wait(1000);
    expect(h.heard).toEqual([0.85]);
    expect(h.player.rate?.()).toBe(0.85);
    expect(h.engine.speed).toBe(0.85);
  });

  it('gives the sound the speed the picture took, 500 ms after it was asked', async () => {
    const h = setup(inFives);
    await h.player.ready;

    h.player.setRate(0.83);
    await wait(499);
    expect(h.engine.speed).toBe(0.83);
    await wait(1);
    expect(h.engine.speed).toBe(0.8);
    expect(h.player.rate?.()).toBe(0.8);
    expect(h.heard.at(-1)).toBe(0.8);
  });

  it('says so when the picture refuses a change and stays where it was', async () => {
    const h = setup(refuses);
    await h.player.ready;

    h.player.setRate(0.85);
    expect(h.heard).toEqual([]);
    await wait(500);
    expect(h.engine.speed).toBe(1);
    expect(h.player.rate?.()).toBe(1);
    expect(h.heard).toEqual([1]);
  });

  it('counts the 500 ms from the last speed asked', async () => {
    const h = setup(refuses);
    await h.player.ready;

    h.player.setRate(0.85);
    await wait(400);
    h.player.setRate(0.75);
    await wait(400);
    expect(h.engine.speed).toBe(0.75);
    await wait(100);
    expect(h.engine.speed).toBe(1);
  });

  it('follows a change of the picture nobody asked for', async () => {
    const h = setup();
    await h.player.ready;

    h.say(1.5);
    expect(h.heard).toEqual([1.5]);
    await wait(500);
    expect(h.engine.speed).toBe(1.5);
    expect(h.player.rate?.()).toBe(1.5);
  });

  it('never changes the sound for a failed picture, and says what was asked', async () => {
    const h = setup(refuses);
    await h.player.ready;

    h.player.setRate(0.85);
    await wait(100);
    h.base.emitError();
    expect(h.player.rate?.()).toBe(0.85);
    await wait(1000);
    h.player.setRate(0.7);
    await wait(1000);

    expect(h.engine.speed).toBe(0.7);
    expect(h.heard).toEqual([0.85, 0.7]);
  });

  it('never changes the sound for a picture that did not load', async () => {
    const failed = Promise.reject(new VideoError('unavailable'));
    const h = setup(refuses, { ready: failed });
    await h.player.ready;

    h.player.setRate(0.85);
    await wait(1000);
    expect(h.engine.speed).toBe(0.85);
    expect(h.heard).toEqual([0.85]);
  });

  it('does not wait for a hidden picture', async () => {
    const h = setup(refuses);
    await h.player.ready;
    h.player.showPicture(false);

    h.player.setRate(0.85);
    expect(h.heard).toEqual([0.85]);
    expect(h.player.rate?.()).toBe(0.85);
    await wait(1000);
    expect(h.engine.speed).toBe(0.85);
  });

  it('stops waiting when the picture is hidden during the 500 ms', async () => {
    const h = setup(refuses);
    await h.player.ready;

    h.player.setRate(0.85);
    await wait(100);
    h.player.showPicture(false);
    expect(h.heard).toEqual([0.85]);
    await wait(1000);
    expect(h.engine.speed).toBe(0.85);
  });

  it('takes the picture speed again once the picture is shown', async () => {
    const h = setup(inFives);
    await h.player.ready;
    h.player.showPicture(false);
    h.player.setRate(0.83);

    h.player.showPicture(true);
    await wait(500);
    expect(h.engine.speed).toBe(0.8);
    expect(h.player.rate?.()).toBe(0.8);
  });

  it('checks a speed set before the picture was ready', async () => {
    let loaded!: () => void;
    const h = setup(inFives, { ready: new Promise<void>((resolve) => (loaded = resolve)) });
    await wait(0);

    h.player.setRate(0.83);
    expect(h.player.rate?.()).toBe(0.83);
    loaded();
    await wait(500);
    expect(h.engine.speed).toBe(0.8);
    expect(h.player.rate?.()).toBe(0.8);
  });

  it('says nothing and changes nothing after destroy', async () => {
    const h = setup(refuses);
    await h.player.ready;

    h.player.setRate(0.85);
    h.player.destroy();
    h.say(1.5);
    await wait(1000);
    expect(h.heard).toEqual([]);
  });
});
