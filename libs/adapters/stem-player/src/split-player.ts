import { VideoError, type VideoPlayer } from '@tempodojo/youtube';
import type { SplitPlayer, SplitState, StemSong } from './contract';
import type { SoundEngine } from './sound-engine';
import type { Part } from './types';

export interface SplitPlayerDeps {
  openSound(onLost: (why: 'signed-out' | 'gone') => void): Promise<SoundEngine>;
  openPicture(): VideoPlayer;
  /** Playing started; at most once in 30 minutes. */
  used(): void;
  now?: () => number;
}

const READY_WAIT_MS = 5000;
const LOOK_MS = 100;
const LONG_WAIT_MS = 3000;
const REFUSE_MS = 800;
const NEAR_START_SEC = 3;
const USED_GAP_MS = 30 * 60 * 1000;
const DEFAULT_RATES = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
const gainsFor = (drums: boolean): Record<Part, number> => ({
  vocals: 1,
  drums: drums ? 1 : 0,
  bass: 1,
  guitar: 1,
  piano: 1,
  other: 1,
});

export function createSplitPlayer(
  song: StemSong,
  drums: boolean,
  deps: SplitPlayerDeps,
): SplitPlayer {
  const now = deps.now ?? (() => Date.now());
  const shift = song.shift;
  const start = Math.max(0, shift);
  const end = Math.max(start, song.duration + shift);
  const clampVideo = (sec: number) => clamp(sec, start, end);
  const toSound = (sec: number) => clamp(sec - shift, 0, song.duration);
  const toVideo = (sec: number) => clampVideo(sec + shift);

  let engine: SoundEngine | null = null;
  let pictureReady = false;
  let started = false;
  /** False once stopped: an engine whose start is still pending must then stay silent. */
  let wanted = false;
  let reportedPlaying = false;
  let destroyed = false;
  let settledReady = false;
  let pos = start;
  let rate = 1;
  let drumsOn = drums;
  let lastUsedAt = -Infinity;
  let prevPicTime: number | null = null;
  let picRises = 0;
  let state: SplitState = { waiting: null, long: false, soundOnly: false, blocked: false, lost: null };

  let readyTimer: ReturnType<typeof setTimeout> | undefined;
  let lookTimer: ReturnType<typeof setInterval> | undefined;
  let longTimer: ReturnType<typeof setTimeout> | undefined;
  let refuseTimer: ReturnType<typeof setTimeout> | undefined;

  const playingListeners = new Set<(playing: boolean) => void>();
  const endedListeners = new Set<() => void>();
  const stateListeners = new Set<(state: SplitState) => void>();

  let resolveReady!: () => void;
  let rejectReady!: (error: unknown) => void;
  const ready = new Promise<void>((res, rej) => {
    resolveReady = res;
    rejectReady = rej;
  });

  const emit = <A extends unknown[]>(set: Set<(...args: A) => void>, ...args: A): void => {
    for (const cb of [...set]) {
      if (destroyed) return;
      cb(...args);
    }
  };

  const subscribe = <T>(set: Set<T>, cb: T): (() => void) => {
    if (destroyed) return () => undefined;
    set.add(cb);
    return () => set.delete(cb);
  };

  const setState = (patch: Partial<SplitState>): void => {
    if (destroyed) return;
    const next: SplitState = { ...state, ...patch };
    if (
      next.waiting === state.waiting &&
      next.long === state.long &&
      next.soundOnly === state.soundOnly &&
      next.blocked === state.blocked &&
      next.lost === state.lost
    ) {
      return;
    }
    state = next;
    emit(stateListeners, { ...state });
  };

  const clearWait = (): void => {
    clearInterval(lookTimer);
    clearTimeout(longTimer);
    lookTimer = longTimer = undefined;
    prevPicTime = null;
    picRises = 0;
  };

  const clearRefuse = (): void => {
    clearTimeout(refuseTimer);
    refuseTimer = undefined;
  };

  const finishReady = (): void => {
    if (settledReady || destroyed) return;
    settledReady = true;
    clearTimeout(readyTimer);
    readyTimer = undefined;
    resolveReady();
  };

  const currentTime = (): number =>
    engine?.playing && state.waiting === null ? toVideo(engine.position()) : pos;

  const ensureEnginePos = (): void => {
    if (!engine) return;
    const target = toSound(pos);
    if (Math.abs(engine.position() - target) > 0.001) engine.seek(target);
  };

  const startEngine = (): void => {
    if (!engine || destroyed || state.lost) return;
    clearRefuse();
    wanted = true;
    void engine.play();
    refuseTimer = setTimeout(() => {
      refuseTimer = undefined;
      if (destroyed || state.lost || !engine || engine.playing) return;
      wanted = false;
      if (!state.soundOnly) picture.pause();
      setState({ blocked: true });
      emit(playingListeners, false);
    }, REFUSE_MS);
  };

  const onEngineChange = (): void => {
    if (destroyed || !engine) return;
    if (engine.playing) {
      if (!wanted) {
        engine.pause();
        return;
      }
      clearRefuse();
      if (!reportedPlaying) {
        reportedPlaying = true;
        emit(playingListeners, true);
        if (!destroyed && now() - lastUsedAt >= USED_GAP_MS) {
          lastUsedAt = now();
          deps.used();
        }
      }
    } else if (reportedPlaying) {
      reportedPlaying = wanted = false;
      pos = toVideo(engine.position());
      if (!state.soundOnly) picture.pause();
      emit(playingListeners, false);
    }
  };

  const onEngineEnded = (): void => {
    if (destroyed) return;
    clearRefuse();
    pos = start;
    reportedPlaying = wanted = false;
    if (!state.soundOnly) {
      picture.pause();
      picture.seek(start);
    }
    emit(endedListeners);
    emit(playingListeners, false);
  };

  const startPictureWait = (): void => {
    clearWait();
    picture.mute?.();
    if (pictureReady && Math.abs(picture.time() - pos) > 0.001) picture.seek(pos);
    picture.play();
    setState({ waiting: 'picture', long: false });
    prevPicTime = pictureReady ? picture.time() : null;
    picRises = 0;

    longTimer = setTimeout(() => {
      longTimer = undefined;
      if (!destroyed && state.waiting === 'picture') setState({ long: true });
    }, LONG_WAIT_MS);

    lookTimer = setInterval(() => {
      if (destroyed || state.waiting !== 'picture' || !pictureReady) return;
      const cur = picture.time();
      const near = Math.abs(cur - pos) <= NEAR_START_SEC;
      picRises =
        near && prevPicTime !== null && Math.abs(prevPicTime - pos) <= NEAR_START_SEC && cur > prevPicTime
          ? picRises + 1
          : 0;
      prevPicTime = cur;
      if (picRises >= 2) {
        clearWait();
        pos = clampVideo(cur);
        setState({ waiting: null, long: false });
        started = true;
        if (!engine || destroyed || state.lost) return;
        engine.seek(toSound(pos));
        startEngine();
      }
    }, LOOK_MS);
  };

  const failPicture = (): void => {
    if (destroyed || state.soundOnly) return;
    pictureReady = false;
    const wasWaiting = state.waiting === 'picture';
    if (wasWaiting) clearWait();
    setState(wasWaiting ? { soundOnly: true, waiting: null, long: false } : { soundOnly: true });
    if (engine) finishReady();
    if (wasWaiting && engine && !state.lost) {
      started = true;
      ensureEnginePos();
      startEngine();
    }
  };

  const onLost = (why: 'signed-out' | 'gone'): void => {
    if (destroyed || state.lost) return;
    clearTimeout(readyTimer);
    readyTimer = undefined;
    clearWait();
    clearRefuse();
    if (engine?.playing) pos = toVideo(engine.position());
    reportedPlaying = wanted = false;
    engine?.pause();
    if (!state.soundOnly) picture.pause();
    setState({ lost: why, waiting: null, long: false, blocked: false });
    emit(playingListeners, false);
  };

  const picture = deps.openPicture();
  const unsubPicError = picture.onError?.(() => failPicture());
  picture.ready.then(
    () => {
      if (destroyed || state.soundOnly) return;
      pictureReady = true;
      if (rate !== 1) picture.setRate(rate);
      if (engine) finishReady();
      if (state.waiting === 'picture') {
        picture.mute?.();
        if (Math.abs(picture.time() - pos) > 0.001) picture.seek(pos);
        picture.play();
        prevPicTime = picture.time();
        picRises = 0;
      } else if (engine?.playing) {
        picture.mute?.();
        picture.seek(currentTime());
        picture.play();
      } else if (pos !== start) {
        picture.seek(pos);
      }
    },
    () => failPicture(),
  );

  deps.openSound(onLost).then(
    (eng) => {
      if (destroyed) {
        eng.dispose();
        return;
      }
      engine = eng;
      engine.setGains(gainsFor(drumsOn));
      if (rate !== 1) engine.setSpeed(rate * 100);
      const initialSound = toSound(pos);
      if (initialSound !== 0) engine.seek(initialSound);
      engine.addEventListener('change', onEngineChange);
      engine.addEventListener('ended', onEngineEnded);
      if (pictureReady || state.soundOnly) finishReady();
      else readyTimer = setTimeout(finishReady, READY_WAIT_MS);
    },
    () => {
      if (destroyed) return;
      clearTimeout(readyTimer);
      readyTimer = undefined;
      setState({ lost: 'broken', waiting: null, long: false, blocked: false });
      if (!settledReady) {
        settledReady = true;
        rejectReady(new VideoError('unavailable'));
      }
    },
  );

  return {
    ready,
    play() {
      if (destroyed || state.lost || !engine) return;
      // Must run synchronously inside the tap so the browser unlocks audio.
      void engine.context.resume().catch(() => undefined);
      if (state.blocked) setState({ blocked: false });
      if (engine.playing || state.waiting === 'picture') return;
      if (!started && !state.soundOnly) {
        startPictureWait();
        return;
      }
      started = true;
      ensureEnginePos();
      startEngine();
      if (!state.soundOnly && pictureReady) {
        picture.mute?.();
        if (pos < picture.duration() && Math.abs(picture.time() - pos) > 0.05) picture.seek(pos);
        picture.play();
      }
    },
    pause() {
      if (destroyed) return;
      wanted = false;
      clearWait();
      clearRefuse();
      if (state.waiting !== null) setState({ waiting: null, long: false });
      if (engine?.playing) {
        pos = toVideo(engine.position());
        engine.pause();
      }
      if (!state.soundOnly) picture.pause();
    },
    seek(sec: number) {
      if (destroyed) return;
      pos = clampVideo(sec);
      engine?.seek(toSound(pos));
      if (!state.soundOnly && pictureReady) picture.seek(pos);
      if (state.waiting === 'picture') {
        prevPicTime = pictureReady ? picture.time() : null;
        picRises = 0;
      }
    },
    time: currentTime,
    duration: () => end,
    setRate(nextRate: number) {
      if (destroyed) return;
      rate = nextRate;
      engine?.setSpeed(nextRate * 100);
      if (!state.soundOnly && pictureReady) picture.setRate(nextRate);
    },
    rates() {
      if (state.soundOnly || !pictureReady) return [...DEFAULT_RATES];
      const picRates = picture.rates();
      return picRates.length > 0 ? picRates : [...DEFAULT_RATES];
    },
    setDrums(on: boolean) {
      if (destroyed) return;
      drumsOn = on;
      engine?.setGains(gainsFor(on));
    },
    playWithoutPicture() {
      if (destroyed || state.lost || !engine) return;
      void engine.context.resume().catch(() => undefined);
      clearWait();
      setState({ waiting: null, long: false, blocked: false });
      if (engine.playing) return;
      started = true;
      ensureEnginePos();
      startEngine();
    },
    state: () => ({ ...state }),
    onState: (cb) => subscribe(stateListeners, cb),
    onPlaying: (cb) => subscribe(playingListeners, cb),
    onEnded: (cb) => subscribe(endedListeners, cb),
    setLoop() {
      // Implemented in a later step.
    },
    onLoopPass: () => () => undefined,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      clearTimeout(readyTimer);
      readyTimer = undefined;
      clearWait();
      clearRefuse();
      unsubPicError?.();
      if (engine) {
        engine.removeEventListener('change', onEngineChange);
        engine.removeEventListener('ended', onEngineEnded);
        engine.dispose();
        engine = null;
      }
      picture.destroy();
      playingListeners.clear();
      endedListeners.clear();
      stateListeners.clear();
    },
  };
}
