import { VideoError } from '@tempodojo/youtube';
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

class FakeDocument extends EventTarget {
  visibilityState: 'visible' | 'hidden' = 'visible';

  setVisibility(state: 'visible' | 'hidden'): void {
    this.visibilityState = state;
    this.dispatchEvent(new Event('visibilitychange'));
  }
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
  deferEngine?: boolean;
  deferPicture?: boolean;
  failPicture?: boolean;
  seekMs?: number;
  pauseReportMs?: number;
  doc?: FakeDocument;
}) {
  const now = () => Date.now();
  const engine = new FakeEngine(now);
  const picture = new FakePicture(now, options?.seekMs ?? 0, options?.pauseReportMs ?? 0);
  const engineGate = deferred<SoundEngine>();
  const pictureGate = deferred<void>();
  const doc = options?.doc ?? new FakeDocument();
  vi.stubGlobal('document', doc);

  if (options?.deferPicture) picture.ready = pictureGate.promise;
  else if (options?.failPicture) picture.ready = Promise.reject(new VideoError('unavailable'));

  const deps: SplitPlayerDeps = {
    openSound: () => (options?.deferEngine ? engineGate.promise : Promise.resolve(engine)),
    openPicture: () => picture,
    used: vi.fn(),
    now,
  };

  const player = createSplitPlayer(makeSong(options?.song), true, deps);
  const playing: boolean[] = [];
  const states: SplitState[] = [];
  let ended = 0;
  let passes = 0;
  player.onPlaying((on) => playing.push(on));
  player.onState((s) => states.push(s));
  player.onEnded?.(() => ended++);
  player.onLoopPass(() => passes++);

  return {
    player,
    engine,
    picture,
    doc,
    playing,
    states,
    endedCount: () => ended,
    passes: () => passes,
    resolveEngine: () => engineGate.resolve(engine),
    resolvePicture: () => pictureGate.resolve(),
    rejectPicture: () => pictureGate.reject(new VideoError('unavailable')),
  };
}

async function startPlaying(h: ReturnType<typeof setup>): Promise<void> {
  await h.player.ready;
  h.player.play();
  await vi.advanceTimersByTimeAsync(200);
  expect(h.engine.playing).toBe(true);
}

describe('createSplitPlayer showPicture', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('pauses and stops following the picture while playing without a gap, then seeks, plays and follows when turned back on', async () => {
    const h = setup({ song: { shift: 5, duration: 100 } });
    await startPlaying(h);

    await vi.advanceTimersByTimeAsync(2000);
    const engineSeeksBefore = h.engine.seeks.length;
    const playingEventsBefore = h.playing.length;

    h.player.showPicture(false);
    expect(h.picture.playing).toBe(false);
    expect(h.engine.playing).toBe(true);
    expect(h.engine.seeks.length).toBe(engineSeeksBefore);
    expect(h.playing.length).toBe(playingEventsBefore);
    expect(h.player.state()).toEqual({
      waiting: null,
      long: false,
      soundOnly: false,
      blocked: false,
      lost: null,
    });

    const picSeeksWhileOff = h.picture.seeks.length;
    const mutesWhileOff = h.picture.mutes;
    h.picture.setTime(50);
    await vi.advanceTimersByTimeAsync(4000);
    expect(h.picture.playing).toBe(false);
    expect(h.picture.seeks.length).toBe(picSeeksWhileOff);
    expect(h.picture.mutes).toBe(mutesWhileOff);
    expect(h.player.time()).toBeCloseTo(11.2, 5);

    h.player.showPicture(true);
    expect(h.picture.muted).toBe(true);
    expect(h.picture.playing).toBe(true);
    expect(h.picture.seeks.at(-1)).toBeCloseTo(11.2, 5);
    expect(h.picture.time()).toBeCloseTo(11.2, 5);

    // Follower runs again after switching back on
    const mutesAfterOn = h.picture.mutes;
    await vi.advanceTimersByTimeAsync(1000);
    expect(h.picture.mutes - mutesAfterOn).toBe(4);

    const seeksBeforeDrift = h.picture.seeks.length;
    h.picture.setTime(h.player.time() + 1);
    await vi.advanceTimersByTimeAsync(750);
    expect(h.picture.seeks.length).toBe(seeksBeforeDrift + 1);
    expect(Math.abs(h.picture.time() - h.player.time())).toBeLessThan(0.4);
  });

  it('starts first play at once without waiting for the picture when off, and only seeks when turned on while stopped', async () => {
    const h = setup({ deferPicture: true });
    let isReady = false;
    void h.player.ready.then(() => {
      isReady = true;
    });
    await Promise.resolve();
    expect(isReady).toBe(false);

    // Turning picture off lets ready settle without waiting 5 s for the picture
    h.player.showPicture(false);
    await Promise.resolve();
    await Promise.resolve();
    expect(isReady).toBe(true);
    expect(h.player.state().soundOnly).toBe(false);

    // First-time play starts immediately without waiting for picture
    h.player.play();
    await Promise.resolve();
    expect(h.engine.playing).toBe(true);
    expect(h.picture.playing).toBe(false);
    expect(h.player.state()).toEqual({
      waiting: null,
      long: false,
      soundOnly: false,
      blocked: false,
      lost: null,
    });

    // Picture becoming ready while off must not start or seek it
    h.resolvePicture();
    await Promise.resolve();
    expect(h.picture.playing).toBe(false);
    expect(h.picture.seeks).toEqual([]);

    await vi.advanceTimersByTimeAsync(3000);
    h.player.pause();
    h.player.seek(25);
    expect(h.picture.seeks).toEqual([]);

    // Turning picture on while stopped: mute and seek only, never play
    h.player.showPicture(true);
    expect(h.picture.muted).toBe(true);
    expect(h.picture.playing).toBe(false);
    expect(h.picture.seeks.at(-1)).toBeCloseTo(25, 5);
    expect(h.picture.time()).toBeCloseTo(25, 5);
    expect(h.engine.playing).toBe(false);
  });

  it('ends waiting for the picture and starts sound immediately when switched off during picture wait', async () => {
    const h = setup();
    await h.player.ready;

    // Freeze picture so play stays in waiting: 'picture'
    h.picture.play = () => undefined;
    h.player.play();
    await vi.advanceTimersByTimeAsync(3000);
    expect(h.player.state()).toMatchObject({ waiting: 'picture', long: true, soundOnly: false });
    expect(h.engine.playing).toBe(false);

    const pausesBefore = h.picture.pauses;
    h.player.showPicture(false);
    await Promise.resolve();

    expect(h.picture.pauses).toBe(pausesBefore + 1);
    expect(h.engine.playing).toBe(true);
    expect(h.playing).toEqual([true]);
    expect(h.player.state()).toEqual({
      waiting: null,
      long: false,
      soundOnly: false,
      blocked: false,
      lost: null,
    });
  });

  it('keeps waiting for the sound across picture toggles and only plays picture once buffering ends with picture on', async () => {
    // Switching off while buffering keeps sound wait and resumes sound-only when buffering ends
    const offBuf = setup();
    await startPlaying(offBuf);
    offBuf.engine.emitBuffering(true);
    expect(offBuf.player.state()).toMatchObject({ waiting: 'sound', long: false });

    offBuf.player.showPicture(false);
    expect(offBuf.player.state()).toMatchObject({ waiting: 'sound', long: false });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(offBuf.player.state()).toMatchObject({ waiting: 'sound', long: true });

    offBuf.engine.emitBuffering(false);
    expect(offBuf.player.state()).toMatchObject({ waiting: null, long: false });
    expect(offBuf.engine.playing).toBe(true);
    expect(offBuf.picture.playing).toBe(false);

    // Switching on while buffering seeks without playing, then plays once buffering ends
    const onBuf = setup();
    await startPlaying(onBuf);
    onBuf.player.showPicture(false);
    await vi.advanceTimersByTimeAsync(4000);
    const bufferedAt = onBuf.player.time();

    onBuf.engine.emitBuffering(true);
    expect(onBuf.player.state()).toMatchObject({ waiting: 'sound', long: false });

    onBuf.player.showPicture(true);
    expect(onBuf.picture.playing).toBe(false);
    expect(onBuf.picture.seeks.at(-1)).toBeCloseTo(bufferedAt, 5);
    expect(onBuf.player.state()).toMatchObject({ waiting: 'sound', long: false });

    onBuf.engine.emitBuffering(false);
    expect(onBuf.player.state()).toMatchObject({ waiting: null, long: false });
    expect(onBuf.picture.playing).toBe(true);
    expect(onBuf.picture.time()).toBeCloseTo(bufferedAt, 5);
  });

  it('keeps looping and counting passes with picture off, and syncs picture back into the loop when turned on', async () => {
    const h = setup();
    await startPlaying(h);

    h.player.seek(10);
    h.player.setLoop({ a: 10, b: 14 });
    h.player.showPicture(false);

    const seeksWhileOff = h.picture.seeks.length;
    for (let i = 0; i < 3; i++) {
      await vi.advanceTimersByTimeAsync(4000);
      h.engine.emitWrapped();
    }
    expect(h.passes()).toBe(3);
    expect(h.picture.seeks.length).toBe(seeksWhileOff);
    expect(h.picture.playing).toBe(false);

    await vi.advanceTimersByTimeAsync(1500);
    h.player.showPicture(true);
    expect(h.picture.playing).toBe(true);
    expect(h.picture.seeks.at(-1)).toBeCloseTo(11.5, 5);

    await vi.advanceTimersByTimeAsync(2500);
    h.engine.emitWrapped();
    expect(h.passes()).toBe(4);
    expect(h.picture.seeks.at(-1)).toBeCloseTo(10.3, 5);
  });

  it('handles reaching the end while off and switching on past the picture duration', async () => {
    // Song ends while picture is off, then picture turns back on while stopped
    const h = setup({ song: { shift: 5, duration: 100 } });
    await startPlaying(h);
    h.player.showPicture(false);

    const seeksBeforeEnd = h.picture.seeks.length;
    h.engine.emitEnded();
    expect(h.endedCount()).toBe(1);
    expect(h.playing).toEqual([true, false]);
    expect(h.player.time()).toBe(5);
    expect(h.picture.seeks.length).toBe(seeksBeforeEnd);
    expect(h.picture.playing).toBe(false);

    h.player.showPicture(true);
    expect(h.picture.playing).toBe(false);
    expect(h.picture.seeks.at(-1)).toBe(5);
    expect(h.picture.time()).toBe(5);

    // Playing past a shorter picture's end: turning picture on parks it at end without restarting or stopping sound
    const shortPic = setup({ song: { duration: 100 } });
    shortPic.picture.length = 60;
    await startPlaying(shortPic);
    shortPic.player.showPicture(false);
    shortPic.player.seek(70);
    await vi.advanceTimersByTimeAsync(1000);

    const playsBefore = shortPic.picture.plays;
    shortPic.player.showPicture(true);
    expect(shortPic.picture.playing).toBe(false);
    expect(shortPic.picture.plays).toBe(playsBefore);
    expect(shortPic.picture.time()).toBe(60);
    expect(shortPic.engine.playing).toBe(true);
  });

  it('handles rapid double toggles and rejects late YouTube play echoes while off', async () => {
    const h = setup({ pauseReportMs: 200 });
    await startPlaying(h);
    await vi.advanceTimersByTimeAsync(2000);

    // Same-value calls are no-ops
    const seeksBeforeSame = h.picture.seeks.length;
    h.player.showPicture(true);
    expect(h.picture.seeks.length).toBe(seeksBeforeSame);

    // Off then immediately on while playing, even with a late stop report from the off call
    h.player.showPicture(false);
    h.player.showPicture(false);
    await vi.advanceTimersByTimeAsync(50);
    h.player.showPicture(true);
    expect(h.picture.playing).toBe(true);
    expect(h.engine.playing).toBe(true);

    // Late stop report arrives 150 ms later (200 ms after pause); must not stop the sound
    await vi.advanceTimersByTimeAsync(1000);
    expect(h.engine.playing).toBe(true);

    // Off while playing, then a late unrequested play event from YouTube must be paused immediately
    h.player.showPicture(false);
    await vi.advanceTimersByTimeAsync(100);
    h.picture.emitPlaying(true);
    expect(h.picture.playing).toBe(false);
    expect(h.engine.playing).toBe(true);

    // Also while paused and off, a spurious YouTube play event must never start the sound
    h.player.pause();
    await vi.advanceTimersByTimeAsync(1500);
    h.picture.emitPlaying(true);
    await Promise.resolve();
    expect(h.picture.playing).toBe(false);
    expect(h.engine.playing).toBe(false);
  });

  it('does not stop the sound on a late YouTube stop report after showPicture(false) or when picStopTimer is already ticking', async () => {
    // Late stop report arrives 200 ms after showPicture(false), well past PIC_JUMP_GRACE_MS
    const h = setup({ pauseReportMs: 200 });
    await startPlaying(h);
    await vi.advanceTimersByTimeAsync(2000);

    h.player.showPicture(false);
    expect(h.picture.playing).toBe(false);
    expect(h.engine.playing).toBe(true);

    // Wait past pauseReportMs (200 ms) + PIC_STOP_WAIT_MS (500 ms)
    await vi.advanceTimersByTimeAsync(1500);
    expect(h.engine.playing).toBe(true);
    expect(h.playing).toEqual([true]);

    // After switching back on and waiting past PIC_JUMP_GRACE_MS, a genuine picture stop still pauses sound
    h.player.showPicture(true);
    await vi.advanceTimersByTimeAsync(1500);
    h.picture.emitPlaying(false);
    await vi.advanceTimersByTimeAsync(300);
    // Turning picture off while picStopTimer is already running cancels it
    h.player.showPicture(false);
    await vi.advanceTimersByTimeAsync(500);
    expect(h.engine.playing).toBe(true);

    // And when kept on, picStopTimer still stops sound after 500 ms as before
    h.player.showPicture(true);
    await vi.advanceTimersByTimeAsync(1500);
    h.picture.emitPlaying(false);
    await vi.advanceTimersByTimeAsync(500);
    expect(h.engine.playing).toBe(false);
  });

  it.each(['ready-reject', 'onError'] as const)(
    'hides soundOnly while picture is off and reports soundOnly when switched back on after picture fails via %s',
    async (kind) => {
      const h = setup({ deferPicture: kind === 'ready-reject' });
      if (kind === 'ready-reject') {
        h.player.showPicture(false);
        await h.player.ready;
      } else {
        await h.player.ready;
        h.player.showPicture(false);
      }

      h.player.play();
      await Promise.resolve();
      expect(h.engine.playing).toBe(true);

      if (kind === 'ready-reject') h.rejectPicture();
      else h.picture.emitError();
      await Promise.resolve();
      await Promise.resolve();

      // No message about the picture while off
      expect(h.player.state().soundOnly).toBe(false);
      expect(h.engine.playing).toBe(true);

      // Switching back on surfaces soundOnly without touching the failed picture
      const seeksBefore = h.picture.seeks.length;
      const playsBefore = h.picture.plays;
      h.player.showPicture(true);
      expect(h.player.state().soundOnly).toBe(true);
      expect(h.picture.seeks.length).toBe(seeksBefore);
      expect(h.picture.plays).toBe(playsBefore);
      expect(h.engine.playing).toBe(true);

      // Switching off again hides the picture message, back on shows it again
      h.player.showPicture(false);
      expect(h.player.state().soundOnly).toBe(false);
      h.player.showPicture(true);
      expect(h.player.state().soundOnly).toBe(true);
    },
  );

  it('keeps jumps, speeds, rates(), mute and document hiding working the same with picture off', async () => {
    const h = setup();
    h.picture.allowed = [0.5, 1, 1.5];
    await h.player.ready;

    h.player.showPicture(false);
    expect(h.player.rates()).toEqual([0.5, 1, 1.5]);

    h.player.play();
    await Promise.resolve();
    expect(h.engine.playing).toBe(true);

    // Speed change updates sound immediately and keeps picture rate in sync
    h.player.setRate(0.5);
    expect(h.engine.speed).toBe(0.5);
    expect(h.picture.rate).toBe(0.5);

    // Debounced jumps work on sound without seeking hidden picture
    const picSeeksBefore = h.picture.seeks.length;
    h.player.seek(20);
    await vi.advanceTimersByTimeAsync(100);
    h.player.seek(35);
    expect(h.player.time()).toBe(35);
    await vi.advanceTimersByTimeAsync(250);
    expect(h.engine.position()).toBeCloseTo(35, 5);
    expect(h.picture.seeks.length).toBe(picSeeksBefore);

    // Hiding the page pauses sound and stays paused when visible again
    h.doc.setVisibility('hidden');
    expect(h.engine.playing).toBe(false);
    expect(h.playing).toEqual([true, false]);

    h.doc.setVisibility('visible');
    await vi.advanceTimersByTimeAsync(1000);
    expect(h.engine.playing).toBe(false);

    // Turning picture back on mutes it before seeking to the jumped place
    expect(h.picture.muted).toBe(false);
    h.player.showPicture(true);
    expect(h.picture.muted).toBe(true);
    expect(h.picture.time()).toBeCloseTo(35, 5);
    expect(h.picture.playing).toBe(false);
  });
});
