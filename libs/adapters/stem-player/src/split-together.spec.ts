import type { SplitState, StemSong } from './contract';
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

class FakeDocument extends EventTarget {
  visibilityState: 'visible' | 'hidden' = 'visible';

  setVisibility(state: 'visible' | 'hidden'): void {
    this.visibilityState = state;
    this.dispatchEvent(new Event('visibilitychange'));
  }
}

function setup(options?: { song?: Partial<StemSong>; seekMs?: number; doc?: FakeDocument }) {
  const now = () => Date.now();
  const engine = new FakeEngine(now);
  const picture = new FakePicture(now, options?.seekMs ?? 0);
  const doc = options?.doc ?? new FakeDocument();
  vi.stubGlobal('document', doc);

  const deps: SplitPlayerDeps = {
    openSound: () => Promise.resolve(engine),
    openPicture: () => picture,
    used: vi.fn(),
    now,
  };

  const player = createSplitPlayer(makeSong(options?.song), true, deps);
  const playing: boolean[] = [];
  const states: SplitState[] = [];
  let passes = 0;
  player.onPlaying((on) => playing.push(on));
  player.onState((s) => states.push(s));
  player.onLoopPass(() => passes++);

  return {
    player,
    engine,
    picture,
    doc,
    playing,
    states,
    passes: () => passes,
  };
}

async function startPlaying(h: ReturnType<typeof setup>): Promise<void> {
  await h.player.ready;
  h.player.play();
  await vi.advanceTimersByTimeAsync(200);
  expect(h.engine.playing).toBe(true);
}

describe('createSplitPlayer staying together', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('calls follower.look and picture.mute every 250 ms while both play, and rests follower after pause', async () => {
    const h = setup();
    await startPlaying(h);

    const mutesAtStart = h.picture.mutes;
    await vi.advanceTimersByTimeAsync(1000);
    expect(h.picture.mutes - mutesAtStart).toBe(4);

    // Record 1 bad reading in steady state, pause, then resume with 1 bad reading and 2 good ones.
    // Without follower.rest() on pause, [0, +1, +1] would jump on the first reading after resume.
    h.picture.setTime(h.player.time() + 1);
    await vi.advanceTimersByTimeAsync(250);
    const seeksBeforePause = h.picture.seeks.length;
    expect(seeksBeforePause).toBe(0);

    h.player.pause();
    const mutesWhilePaused = h.picture.mutes;
    await vi.advanceTimersByTimeAsync(1000);
    expect(h.picture.mutes).toBe(mutesWhilePaused);

    h.picture.setTime(h.player.time());
    h.player.play();
    await Promise.resolve();
    h.picture.setTime(h.player.time() + 1);
    await vi.advanceTimersByTimeAsync(250);
    h.picture.setTime(h.player.time());
    await vi.advanceTimersByTimeAsync(500);
    expect(h.picture.seeks.length).toBe(seeksBeforePause);

    // Drift while playing: follower.look pulls picture back after 3 readings (750 ms)
    h.picture.setTime(h.player.time() + 1);
    await vi.advanceTimersByTimeAsync(750);
    expect(h.picture.seeks.length).toBe(seeksBeforePause + 1);
    expect(Math.abs(h.picture.time() - h.player.time())).toBeLessThan(0.4);
  });

  it('jumps sound at once, using follower.jump while playing and picture.seek while paused', async () => {
    const h = setup();
    await startPlaying(h);

    // While playing: sound jumps at once, picture jumps with follower lead (0.3 s)
    const engineSeeksBefore = h.engine.seeks.length;
    h.player.seek(30);
    expect(h.engine.seeks.length).toBe(engineSeeksBefore + 1);
    expect(h.engine.position()).toBeCloseTo(30, 5);
    expect(h.picture.seeks.at(-1)).toBeCloseTo(30.3, 5);

    // Pause, wait past debounce, then seek while paused: picture seeks to exact time (no lead)
    h.player.pause();
    await vi.advanceTimersByTimeAsync(300);
    h.player.seek(45);
    expect(h.engine.position()).toBeCloseTo(45, 5);
    expect(h.picture.seeks.at(-1)).toBeCloseTo(45, 5);
    expect(h.picture.time()).toBeCloseTo(45, 5);
  });

  it('pause, seek while paused, then play starts both at the new place', async () => {
    const h = setup({ song: { shift: 4, duration: 100 } });
    await startPlaying(h);

    await vi.advanceTimersByTimeAsync(1000);
    h.player.pause();
    await vi.advanceTimersByTimeAsync(300);

    h.player.seek(50);
    expect(h.player.time()).toBe(50);
    expect(h.picture.time()).toBe(50);
    expect(h.engine.position()).toBe(46);

    h.player.play();
    await Promise.resolve();
    expect(h.engine.playing).toBe(true);
    expect(h.picture.playing).toBe(true);
    expect(h.player.time()).toBeCloseTo(50, 5);
    expect(h.picture.time()).toBeCloseTo(50, 5);
    expect(h.engine.position()).toBeCloseTo(46, 5);
  });

  it.each(['playing', 'paused'] as const)(
    'debounces 30 jumps in 3 s while %s so engine seeks at most twice while time() and picture follow each jump',
    async (mode) => {
      const h = setup();
      await startPlaying(h);
      if (mode === 'paused') h.player.pause();
      await vi.advanceTimersByTimeAsync(300);

      const engineSeeksBefore = h.engine.seeks.length;
      const picSeeksBefore = h.picture.seeks.length;

      for (let i = 1; i <= 30; i++) {
        const target = 10 + i;
        h.player.seek(target);
        expect(h.player.time()).toBeCloseTo(target, 5);
        if (mode === 'paused') {
          expect(h.picture.time()).toBeCloseTo(target, 5);
        } else {
          expect(h.picture.seeks.at(-1)).toBeGreaterThanOrEqual(target);
        }
        if (i < 30) await vi.advanceTimersByTimeAsync(100);
      }

      // First jump happened immediately; the remaining 29 are still waiting for 250 ms of quiet
      expect(h.engine.seeks.length - engineSeeksBefore).toBe(1);
      expect(h.picture.seeks.length - picSeeksBefore).toBe(30);

      await vi.advanceTimersByTimeAsync(250);
      expect(h.engine.seeks.length - engineSeeksBefore).toBeLessThanOrEqual(2);
      expect(h.engine.position()).toBeCloseTo(40, 5);
      expect(h.player.time()).toBeCloseTo(40, 5);
    },
  );

  it('carries out a waiting debounced jump at once when play() is called before the sound starts', async () => {
    const h = setup();
    await startPlaying(h);
    h.player.pause();
    await vi.advanceTimersByTimeAsync(300);

    const callOrder: string[] = [];
    const origSeek = h.engine.seek.bind(h.engine);
    const origPlay = h.engine.play.bind(h.engine);
    h.engine.seek = (sec: number) => {
      callOrder.push(`seek:${sec}`);
      origSeek(sec);
    };
    h.engine.play = () => {
      callOrder.push('play');
      return origPlay();
    };

    h.player.seek(20);
    await vi.advanceTimersByTimeAsync(100);
    h.player.seek(60);
    expect(callOrder).toEqual(['seek:20']);
    expect(h.player.time()).toBe(60);

    // Press play 50 ms later while the jump to 60 is still debounced
    await vi.advanceTimersByTimeAsync(50);
    h.player.play();
    expect(callOrder).toEqual(['seek:20', 'seek:60', 'play']);
    await Promise.resolve();
    expect(h.engine.playing).toBe(true);
    expect(h.engine.position()).toBeCloseTo(60, 5);
    expect(h.picture.time()).toBeCloseTo(60, 5);

    // Waiting past the original 250 ms timer must not trigger another seek
    await vi.advanceTimersByTimeAsync(300);
    expect(callOrder).toEqual(['seek:20', 'seek:60', 'play']);
  });

  it.each([
    { shift: 0, range: { a: 10, b: 20 }, expected: { a: 10, b: 20 } },
    { shift: 5, range: { a: 2, b: 15 }, expected: { a: 0, b: 10 } },
    { shift: 5, range: { a: 10, b: 20 }, expected: { a: 5, b: 15 } },
    { shift: -5, range: { a: 0, b: 10 }, expected: { a: 5, b: 15 } },
  ])('maps setLoop to sound time with shift $shift and jumps picture on wrapped', async ({ shift, range, expected }) => {
    const h = setup({ song: { shift, duration: 100 } });
    await startPlaying(h);

    h.player.setLoop(range);
    expect(h.engine.loop).toEqual(expected);

    const picSeeksBefore = h.picture.seeks.length;
    h.engine.emitWrapped();
    expect(h.picture.seeks.length).toBe(picSeeksBefore + 1);
    expect(h.picture.seeks.at(-1)).toBeCloseTo(expected.a + shift + 0.3, 5);

    h.player.setLoop(null);
    expect(h.engine.loop).toBeNull();
  });

  it('counts 10 passes for a 4 s loop played 10 times, skips first pass when entered in middle or changed', async () => {
    const h = setup();
    await startPlaying(h);

    // Start at A = 10, loop 4 s (10..14), wrap 10 times -> 10 passes
    h.player.seek(10);
    h.player.setLoop({ a: 10, b: 14 });
    for (let i = 0; i < 10; i++) {
      await vi.advanceTimersByTimeAsync(4000);
      h.engine.emitWrapped();
    }
    expect(h.passes()).toBe(10);

    // Enter loop in its middle via seek(12): first wrap gives no pass, second gives 1
    h.player.seek(12);
    await vi.advanceTimersByTimeAsync(2000);
    h.engine.emitWrapped();
    expect(h.passes()).toBe(10);

    await vi.advanceTimersByTimeAsync(4000);
    h.engine.emitWrapped();
    expect(h.passes()).toBe(11);

    // Changing B mid-loop starts a new stretch (now at 12, > 1 s after A = 10): next wrap gives no pass
    await vi.advanceTimersByTimeAsync(2000);
    h.player.setLoop({ a: 10, b: 16 });
    await vi.advanceTimersByTimeAsync(4000);
    h.engine.emitWrapped();
    expect(h.passes()).toBe(11);

    // Next complete time through [10, 16] counts
    await vi.advanceTimersByTimeAsync(6000);
    h.engine.emitWrapped();
    expect(h.passes()).toBe(12);

    // Within 1 s after A (e.g. 10.9) still counts as a complete pass
    await vi.advanceTimersByTimeAsync(300);
    h.player.seek(10.9);
    await vi.advanceTimersByTimeAsync(5100);
    h.engine.emitWrapped();
    expect(h.passes()).toBe(13);

    // Setting a new loop while already in its middle starts a new stretch: first wrap gives no pass
    h.player.setLoop(null);
    await vi.advanceTimersByTimeAsync(300);
    h.player.seek(22);
    h.player.setLoop({ a: 20, b: 24 });
    await vi.advanceTimersByTimeAsync(2000);
    h.engine.emitWrapped();
    expect(h.passes()).toBe(13);

    await vi.advanceTimersByTimeAsync(4000);
    h.engine.emitWrapped();
    expect(h.passes()).toBe(14);
  });

  it('rests follower on setRate so readings at the old speed do not count', async () => {
    const h = setup();
    await startPlaying(h);

    // Record 2 bad readings at rate 1 (500 ms)
    h.picture.setTime(h.player.time() + 1);
    await vi.advanceTimersByTimeAsync(500);
    const seeksBefore = h.picture.seeks.length;

    // Change speed and put picture back on target: without follower.rest(), the next look would jump
    h.player.setRate(0.5);
    h.picture.setTime(h.player.time());
    await vi.advanceTimersByTimeAsync(750);
    expect(h.picture.seeks.length).toBe(seeksBefore);

    // Drift at the new speed still gets corrected after 3 readings (750 ms)
    h.picture.setTime(h.player.time() + 1);
    await vi.advanceTimersByTimeAsync(750);
    expect(h.picture.seeks.length).toBe(seeksBefore + 1);
  });

  it('handles sound buffering for 20 s: pauses picture, marks waiting sound and long after 10 s, keeps onPlaying true, and resumes without a tap', async () => {
    const h = setup();
    await startPlaying(h);
    expect(h.playing).toEqual([true]);

    await vi.advanceTimersByTimeAsync(2000);
    const posBeforeBuffer = h.player.time();

    h.engine.emitBuffering(true);
    expect(h.picture.playing).toBe(false);
    expect(h.player.state()).toMatchObject({ waiting: 'sound', long: false });
    expect(h.playing).toEqual([true]);

    await vi.advanceTimersByTimeAsync(9999);
    expect(h.player.state()).toMatchObject({ waiting: 'sound', long: false });

    await vi.advanceTimersByTimeAsync(1);
    expect(h.player.state()).toMatchObject({ waiting: 'sound', long: true });
    expect(h.playing).toEqual([true]);

    // Still buffering for another 10 s (20 s total)
    await vi.advanceTimersByTimeAsync(10_000);
    expect(h.picture.playing).toBe(false);
    expect(h.player.time()).toBeCloseTo(posBeforeBuffer, 5);

    // Sound returns: picture resumes without a tap and waiting clears
    h.engine.emitBuffering(false);
    expect(h.player.state()).toMatchObject({ waiting: null, long: false });
    expect(h.picture.playing).toBe(true);
    expect(h.playing).toEqual([true]);

    await vi.advanceTimersByTimeAsync(1000);
    expect(h.player.time()).toBeCloseTo(posBeforeBuffer + 1, 5);
    expect(h.picture.time()).toBeCloseTo(posBeforeBuffer + 1, 5);
  });

  it('pauses both when document becomes hidden and starts nothing when visible again, including during waiting', async () => {
    // Hidden while playing
    const h = setup();
    await startPlaying(h);

    h.doc.setVisibility('hidden');
    expect(h.engine.playing).toBe(false);
    expect(h.picture.playing).toBe(false);
    expect(h.playing).toEqual([true, false]);

    h.doc.setVisibility('visible');
    await vi.advanceTimersByTimeAsync(2000);
    expect(h.engine.playing).toBe(false);
    expect(h.picture.playing).toBe(false);

    // Hidden during waiting: 'picture' ends the wait
    const waitPic = setup();
    await waitPic.player.ready;
    waitPic.picture.play = () => undefined;
    waitPic.player.play();
    expect(waitPic.player.state().waiting).toBe('picture');

    waitPic.doc.setVisibility('hidden');
    expect(waitPic.player.state()).toMatchObject({ waiting: null, long: false });
    waitPic.doc.setVisibility('visible');
    await vi.advanceTimersByTimeAsync(5000);
    expect(waitPic.engine.playing).toBe(false);
    expect(waitPic.player.state().waiting).toBeNull();

    // Hidden during waiting: 'sound' ends the wait and pauses both
    const waitSound = setup();
    await startPlaying(waitSound);
    waitSound.engine.emitBuffering(true);
    expect(waitSound.player.state().waiting).toBe('sound');

    waitSound.doc.setVisibility('hidden');
    expect(waitSound.player.state()).toMatchObject({ waiting: null, long: false });
    expect(waitSound.engine.playing).toBe(false);
    expect(waitSound.picture.playing).toBe(false);

    waitSound.engine.emitBuffering(false);
    waitSound.doc.setVisibility('visible');
    await vi.advanceTimersByTimeAsync(2000);
    expect(waitSound.engine.playing).toBe(false);
    expect(waitSound.picture.playing).toBe(false);

    // Destroy cleans up visibility listener
    h.player.destroy();
    const stateCount = h.states.length;
    h.doc.setVisibility('hidden');
    expect(h.states).toHaveLength(stateCount);
  });

  it('pauses sound when picture stops without us asking after 500 ms, unless at end, within 1 s of a jump, or resumed', async () => {
    const h = setup();
    await startPlaying(h);

    // Stopped within 1 s of a follower.jump(): ignored
    h.player.seek(20);
    await vi.advanceTimersByTimeAsync(500);
    h.picture.emitPlaying(false);
    await vi.advanceTimersByTimeAsync(600);
    expect(h.engine.playing).toBe(true);

    // Resume picture, then stop > 1 s after last jump, but resume within 500 ms: ignored
    h.picture.emitPlaying(true);
    await vi.advanceTimersByTimeAsync(1500);
    h.picture.emitPlaying(false);
    await vi.advanceTimersByTimeAsync(300);
    h.picture.emitPlaying(true);
    await vi.advanceTimersByTimeAsync(500);
    expect(h.engine.playing).toBe(true);

    // Picture ends early (at its end): ignored
    h.picture.emitEnded();
    await vi.advanceTimersByTimeAsync(1000);
    expect(h.engine.playing).toBe(true);

    // Put picture back in middle and play, then stop > 1 s after last jump and stay stopped 500 ms: pauses sound
    h.picture.setTime(25);
    h.picture.emitPlaying(true);
    await vi.advanceTimersByTimeAsync(1500);
    h.picture.emitPlaying(false);
    await vi.advanceTimersByTimeAsync(499);
    expect(h.engine.playing).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(h.engine.playing).toBe(false);
    expect(h.playing.at(-1)).toBe(false);
  });

  it('starts playing from picture place when picture starts without us asking after an earlier play, and pulls back a moved picture', async () => {
    const h = setup();
    await startPlaying(h);

    // Picture moved while playing: sound decides and pulls picture back
    const engineBefore = h.engine.position();
    h.picture.setTime(70);
    await vi.advanceTimersByTimeAsync(750);
    expect(h.engine.position()).toBeCloseTo(engineBefore + 0.75, 2);
    expect(Math.abs(h.picture.time() - h.player.time())).toBeLessThan(0.5);

    // Pause, move picture to 35, then picture starts without us asking: Play from 35
    h.player.pause();
    await vi.advanceTimersByTimeAsync(1100);
    h.picture.setTime(35);
    h.picture.emitPlaying(true);
    await Promise.resolve();
    expect(h.engine.playing).toBe(true);
    expect(h.engine.position()).toBeCloseTo(35, 5);
    expect(h.player.time()).toBeCloseTo(35, 5);
  });

  it('starts nothing when a phone call ends, and one tap on Play goes on from the same place', async () => {
    const h = setup();
    await startPlaying(h);

    await vi.advanceTimersByTimeAsync(3000);
    const pausedAt = h.player.time();

    // Phone call interrupts engine
    h.engine.pause();
    expect(h.picture.playing).toBe(false);
    expect(h.playing).toEqual([true, false]);

    // Phone call ends: even if engine reports playing without a tap, it is stopped immediately
    h.engine.playing = true;
    h.engine.dispatchEvent(new Event('change'));
    expect(h.engine.playing).toBe(false);
    expect(h.picture.playing).toBe(false);

    // One tap on Play goes on from the same place
    h.player.play();
    expect(h.player.state().waiting).toBeNull();
    await Promise.resolve();
    expect(h.engine.playing).toBe(true);
    expect(h.picture.playing).toBe(true);
    expect(h.player.time()).toBeCloseTo(pausedAt, 5);
    expect(h.picture.time()).toBeCloseTo(pausedAt, 5);
  });

  it('keeps difference under 0.12 s across loop, speed change and seek with a 500 ms seek picture', async () => {
    const h = setup({ seekMs: 500 });
    await startPlaying(h);

    // Seek to 10 and let follower learn the 500 ms picture seek time
    h.player.seek(10);
    await vi.advanceTimersByTimeAsync(4500);
    expect(Math.abs(h.picture.time() - h.player.time())).toBeLessThan(0.12);

    // Set a 4 s loop [10, 14] and wrap
    h.player.setLoop({ a: 10, b: 14 });
    h.engine.emitWrapped();
    await vi.advanceTimersByTimeAsync(1500);
    expect(Math.abs(h.picture.time() - h.player.time())).toBeLessThan(0.12);

    // Change speed to 0.75 while looping and wrap again
    h.player.setRate(0.75);
    await vi.advanceTimersByTimeAsync(1000);
    expect(Math.abs((h.picture.time() - h.player.time()) / 0.75)).toBeLessThan(0.12);

    h.engine.emitWrapped();
    await vi.advanceTimersByTimeAsync(1500);
    expect(Math.abs((h.picture.time() - h.player.time()) / 0.75)).toBeLessThan(0.12);

    // Seek to 40 at speed 1.5 and check sync after seek settles
    h.player.setRate(1.5);
    h.player.seek(40);
    await vi.advanceTimersByTimeAsync(1500);
    expect(Math.abs((h.picture.time() - h.player.time()) / 1.5)).toBeLessThan(0.12);
  });

  it('keeps still when the picture starts late after our own pause, jump or the end', async () => {
    for (const cause of ['pause', 'jump', 'end'] as const) {
      const h = setup();
      await startPlaying(h);
      if (cause === 'end') h.engine.emitEnded();
      else h.player.pause();
      if (cause === 'jump') {
        await vi.advanceTimersByTimeAsync(5000);
        h.player.seek(30);
      }
      await vi.advanceTimersByTimeAsync(300);
      h.picture.emitPlaying(true);
      await vi.advanceTimersByTimeAsync(3000);
      expect(h.engine.playing, cause).toBe(false);
      expect(h.picture.playing, cause).toBe(false);
      h.player.destroy();
    }
  });

  it('sends the picture to A at a restart, although the speakers are still just before B', async () => {
    const h = setup();
    await startPlaying(h);
    h.player.seek(10);
    h.player.setLoop({ a: 10, b: 14 });
    await vi.advanceTimersByTimeAsync(4000);
    const position = vi.spyOn(h.engine, 'position').mockReturnValue(13.97);
    h.engine.dispatchEvent(new Event('wrapped'));
    position.mockRestore();
    const target = h.picture.seeks.at(-1) ?? 0;
    expect(target).toBeGreaterThan(9.9);
    expect(target).toBeLessThan(11.5);
  });
});
