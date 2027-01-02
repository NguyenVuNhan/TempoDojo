import type { SongLevels } from '@tempodojo/core-songlab';
import { VideoError, type VideoPlayer } from '@tempodojo/youtube';
import type { SplitPlayer, SplitState, StemSong } from './contract';
import { feltBeats } from './felt-beats';
import { PictureFollower } from './picture-follower';
import type { SoundEngine } from './sound-engine';
import type { Beat, Part, Range } from './types';

export interface SplitPlayerDeps {
  openSound(onLost: (why: 'signed-out' | 'gone') => void): Promise<SoundEngine>;
  openPicture(): VideoPlayer;
  /** Playing started; at most once in 30 minutes. */
  used(): void;
  now?: () => number;
}

const READY_WAIT_MS = 5000;
const LOOK_MS = 100;
const FOLLOW_MS = 250;
const SEEK_DEBOUNCE_MS = 250;
const LONG_WAIT_MS = 3000;
const SOUND_LONG_WAIT_MS = 10_000;
const REFUSE_MS = 800;
const PIC_JUMP_GRACE_MS = 1000;
const PIC_ECHO_MS = 1000;
const PIC_STOP_WAIT_MS = 500;
const PIC_SPEED_WAIT_MS = 500;
const LOOP_PASS_SLACK_SEC = 1;
const NEAR_START_SEC = 3;
const USED_GAP_MS = 30 * 60 * 1000;
const DEFAULT_RATES = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
const normalizeLevel = (v: number | undefined, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? clamp(v, 0, 100) : fallback;
const levelToGain = (level: number): number => (level / 100) ** 2;
const normalizeLevels = (levels: SongLevels): Record<Part, number> => ({
  vocals: normalizeLevel(levels.vocals, 100),
  drums: normalizeLevel(levels.drums, 100),
  bass: normalizeLevel(levels.bass, 100),
  guitar: normalizeLevel(levels.guitar, 100),
  piano: normalizeLevel(levels.piano, 100),
  other: normalizeLevel(levels.other, 100),
});
const gainsFor = (levels: Record<Part, number>, drums: boolean): Record<Part, number> => ({
  vocals: levelToGain(levels.vocals),
  drums: drums ? levelToGain(levels.drums) : 0,
  bass: levelToGain(levels.bass),
  guitar: levelToGain(levels.guitar),
  piano: levelToGain(levels.piano),
  other: levelToGain(levels.other),
});

export function createSplitPlayer(
  song: StemSong,
  drums: boolean,
  deps: SplitPlayerDeps,
): SplitPlayer {
  const now = deps.now ?? (() => Date.now());
  const doc = typeof document !== 'undefined' ? document : undefined;
  const shift = song.shift;
  const start = Math.max(0, shift);
  const end = Math.max(start, song.duration + shift);
  const clampVideo = (sec: number) => clamp(sec, start, end);
  const toSound = (sec: number) => clamp(sec - shift, 0, song.duration);
  const toVideo = (sec: number) => clampVideo(sec + shift);
  const beatsFor = (double: boolean): Beat[] =>
    feltBeats(song.beats, double).map(([t, down]) => ({ t, down: down === 1 }));
  let doubleBeats = false;
  let songBeats = beatsFor(false);
  const hasBeats = songBeats.length > 0;

  let engine: SoundEngine | null = null;
  let pictureReady = false;
  let pictureShown = true;
  let pictureFailed = false;
  let started = false;
  /** False once stopped: an engine whose start is still pending must then stay silent. */
  let wanted = false;
  let reportedPlaying = false;
  let destroyed = false;
  let settledReady = false;
  let pos = start;
  let rate = 1;
  /** The speed last said to be playing. */
  let saidRate = 1;
  let drumsOn = drums;
  let levels: Record<Part, number> = normalizeLevels({});
  let clickGain = 0;
  let lastUsedAt = -Infinity;
  let prevPicTime: number | null = null;
  let picRises = 0;
  let loop: Range | null = null;
  let soundLoop: Range | null = null;
  let stretchStart = toSound(start);
  let lastSeekAt = -Infinity;
  let seekSeq = 0;
  let callingPicture = false;
  let picturePlaying = false;
  let pictureEnded = false;
  let lastFollowerJumpAt = -Infinity;
  let picStoppedAt = 0;
  /** When we last stopped or moved the picture: YouTube reports late, and an ended video starts again on a jump. */
  let lastPictureCallAt = -Infinity;
  let preservePosOnPause = false;
  let wrapping = false;
  let state: SplitState = { waiting: null, long: false, soundOnly: false, blocked: false, lost: null };

  let readyTimer: ReturnType<typeof setTimeout> | undefined;
  let lookTimer: ReturnType<typeof setInterval> | undefined;
  let longTimer: ReturnType<typeof setTimeout> | undefined;
  let refuseTimer: ReturnType<typeof setTimeout> | undefined;
  let followTimer: ReturnType<typeof setInterval> | undefined;
  let seekTimer: ReturnType<typeof setTimeout> | undefined;
  let picStopTimer: ReturnType<typeof setTimeout> | undefined;
  let speedTimer: ReturnType<typeof setTimeout> | undefined;

  const playingListeners = new Set<(playing: boolean) => void>();
  const endedListeners = new Set<() => void>();
  const stateListeners = new Set<(state: SplitState) => void>();
  const loopPassListeners = new Set<() => void>();
  const rateListeners = new Set<(rate: number) => void>();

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

  const clearSeekTimer = (): void => {
    clearTimeout(seekTimer);
    seekTimer = undefined;
  };

  const clearPicStop = (): void => {
    clearTimeout(picStopTimer);
    picStopTimer = undefined;
  };

  const finishReady = (): void => {
    if (settledReady || destroyed) return;
    settledReady = true;
    clearTimeout(readyTimer);
    readyTimer = undefined;
    resolveReady();
  };

  const currentTime = (): number =>
    engine?.playing && state.waiting === null && seekTimer === undefined
      ? toVideo(engine.position())
      : pos;

  const picture = deps.openPicture();

  const follower = new PictureFollower(
    {
      time: () => picture.time(),
      duration: () => picture.duration(),
      seek: (sec) => {
        pictureEnded = false;
        lastFollowerJumpAt = now();
        picture.seek(sec);
      },
    },
    () => {
      const t = currentTime();
      // The engine reports a restart a little early: the speakers are still just before B, but the picture belongs to A.
      if (wrapping && soundLoop && t - shift > (soundLoop.a + soundLoop.b) / 2) return t - (soundLoop.b - soundLoop.a);
      return t;
    },
    () => rate,
    now,
  );

  const jumpFollower = (): void => {
    lastFollowerJumpAt = now();
    follower.jump();
  };

  const sayRate = (next: number): void => {
    if (next === saidRate) return;
    saidRate = next;
    emit(rateListeners, next);
  };

  const clearSpeedCheck = (): void => {
    clearTimeout(speedTimer);
    speedTimer = undefined;
  };

  /** A picture that is shown, loaded and able to say its speed. Otherwise the sound's speed is the truth. */
  const pictureSaysSpeed = (): boolean =>
    !pictureFailed && pictureShown && pictureReady && picture.rate !== undefined && picture.onRate !== undefined;

  /** The sound is what is heard: a picture that still plays another speed after this wait gives it to the sound. */
  const checkSpeed = (): void => {
    clearSpeedCheck();
    speedTimer = setTimeout(() => {
      speedTimer = undefined;
      if (destroyed || !pictureSaysSpeed()) return;
      const played = picture.rate?.() ?? rate;
      if (played === rate) {
        sayRate(rate);
        return;
      }
      rate = saidRate = played;
      engine?.setSpeed(played * 100);
      follower.rest();
      emit(rateListeners, played);
    }, PIC_SPEED_WAIT_MS);
  };

  const onPictureRate = (played: number): void => {
    if (destroyed || !pictureSaysSpeed()) return;
    sayRate(played);
    if (played !== rate && speedTimer === undefined) checkSpeed();
  };

  const playPicture = (): void => {
    if (pictureFailed || !pictureShown) return;
    pictureEnded = false;
    clearPicStop();
    callingPicture = true;
    try {
      picture.play();
    } finally {
      callingPicture = false;
    }
    picturePlaying = true;
  };

  const pausePicture = (): void => {
    if (pictureFailed) return;
    clearPicStop();
    lastPictureCallAt = now();
    callingPicture = true;
    try {
      picture.pause();
    } finally {
      callingPicture = false;
    }
    picturePlaying = false;
  };

  const seekPicture = (sec: number): void => {
    if (pictureFailed || !pictureShown) return;
    pictureEnded = false;
    lastPictureCallAt = now();
    picture.seek(sec);
  };

  const stopFollow = (rest = false): void => {
    clearInterval(followTimer);
    followTimer = undefined;
    if (rest) follower.rest();
  };

  const startFollow = (): void => {
    if (
      destroyed ||
      state.lost ||
      pictureFailed ||
      !pictureShown ||
      !pictureReady ||
      !engine?.playing ||
      engine.buffering ||
      state.waiting !== null
    ) {
      return;
    }
    if (followTimer !== undefined) return;
    followTimer = setInterval(() => {
      if (
        destroyed ||
        state.lost ||
        pictureFailed ||
        !pictureShown ||
        !pictureReady ||
        !engine?.playing ||
        engine.buffering ||
        state.waiting !== null
      ) {
        stopFollow();
        return;
      }
      picture.mute?.();
      if (picStopTimer === undefined && seekTimer === undefined) {
        follower.look();
      }
    }, FOLLOW_MS);
  };

  const ensureEnginePos = (): void => {
    if (!engine) return;
    const hadPending = seekTimer !== undefined;
    clearSeekTimer();
    const target = toSound(pos);
    if (hadPending || Math.abs(engine.position() - target) > 0.001) {
      engine.seek(target);
    }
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
      stopFollow(true);
      pausePicture();
      setState({ blocked: true });
      emit(playingListeners, false);
    }, REFUSE_MS);
  };

  const startSoundWait = (): void => {
    if (state.waiting === 'sound') return;
    clearWait();
    stopFollow(true);
    pausePicture();
    if (engine && seekTimer === undefined) {
      pos = toVideo(engine.position());
    }
    setState({ waiting: 'sound', long: false });
    longTimer = setTimeout(() => {
      longTimer = undefined;
      if (!destroyed && state.waiting === 'sound') setState({ long: true });
    }, SOUND_LONG_WAIT_MS);
  };

  const endSoundWait = (): void => {
    if (state.waiting !== 'sound') return;
    clearWait();
    setState({ waiting: null, long: false });
    if (!pictureFailed && pictureShown && pictureReady && engine?.playing && !engine.buffering) {
      picture.mute?.();
      const t = currentTime();
      if (t < picture.duration() && Math.abs(picture.time() - t) > 0.05) {
        seekPicture(t);
      }
      playPicture();
      startFollow();
    }
  };

  const pause = (): void => {
    if (destroyed) return;
    wanted = false;
    const keepPos = seekTimer !== undefined || state.waiting === 'sound';
    clearSeekTimer();
    clearWait();
    clearRefuse();
    clearPicStop();
    stopFollow(true);
    if (state.waiting !== null) setState({ waiting: null, long: false });
    if (engine?.playing) {
      if (!keepPos) pos = toVideo(engine.position());
      preservePosOnPause = keepPos;
      try {
        engine.pause();
      } finally {
        preservePosOnPause = false;
      }
    }
    pausePicture();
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
        if (destroyed || !engine || !engine.playing) return;
      }
      if (engine.buffering) {
        startSoundWait();
      } else if (state.waiting === 'sound') {
        endSoundWait();
      } else {
        startFollow();
      }
    } else if (reportedPlaying || state.waiting === 'sound') {
      const wasReported = reportedPlaying;
      const wasBuffering = state.waiting === 'sound';
      reportedPlaying = wanted = false;
      clearWait();
      clearPicStop();
      stopFollow(true);
      if (state.waiting !== null) setState({ waiting: null, long: false });
      if (!preservePosOnPause && seekTimer === undefined && !wasBuffering) {
        pos = toVideo(engine.position());
      }
      clearSeekTimer();
      pausePicture();
      if (wasReported) emit(playingListeners, false);
    }
  };

  const onEngineEnded = (): void => {
    if (destroyed) return;
    clearRefuse();
    clearWait();
    clearSeekTimer();
    clearPicStop();
    stopFollow(true);
    if (state.waiting !== null) setState({ waiting: null, long: false });
    pos = start;
    stretchStart = toSound(start);
    reportedPlaying = wanted = false;
    pausePicture();
    seekPicture(start);
    emit(endedListeners);
    emit(playingListeners, false);
  };

  const onEngineWrapped = (): void => {
    if (destroyed || !engine || seekTimer !== undefined) return;
    const shouldReport = soundLoop !== null && stretchStart <= soundLoop.a + LOOP_PASS_SLACK_SEC;
    if (soundLoop) stretchStart = soundLoop.a;
    const before = seekSeq;
    if (shouldReport) emit(loopPassListeners);
    if (
      !destroyed &&
      seekSeq === before &&
      !pictureFailed &&
      pictureShown &&
      pictureReady &&
      engine.playing &&
      !engine.buffering &&
      state.waiting === null
    ) {
      wrapping = true;
      jumpFollower();
      wrapping = false;
    }
  };

  const startPictureWait = (): void => {
    clearWait();
    picture.mute?.();
    if (pictureReady && Math.abs(picture.time() - pos) > 0.001) seekPicture(pos);
    playPicture();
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
        stretchStart = toSound(pos);
        setState({ waiting: null, long: false });
        started = true;
        if (!engine || destroyed || state.lost) return;
        engine.seek(toSound(pos));
        startEngine();
      }
    }, LOOK_MS);
  };

  const failPicture = (): void => {
    if (destroyed || pictureFailed) return;
    pictureFailed = true;
    pictureReady = false;
    clearPicStop();
    clearSpeedCheck();
    stopFollow();
    sayRate(rate);
    const wasWaiting = state.waiting === 'picture';
    if (wasWaiting) clearWait();
    if (pictureShown) {
      setState(wasWaiting ? { soundOnly: true, waiting: null, long: false } : { soundOnly: true });
    } else if (wasWaiting) {
      setState({ waiting: null, long: false });
    }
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
    clearSeekTimer();
    clearPicStop();
    stopFollow(true);
    if (engine?.playing && state.waiting !== 'sound') pos = toVideo(engine.position());
    reportedPlaying = wanted = false;
    engine?.pause();
    pausePicture();
    setState({ lost: why, waiting: null, long: false, blocked: false });
    emit(playingListeners, false);
  };

  const onVisibilityChange = (): void => {
    if (doc?.visibilityState === 'hidden') pause();
  };

  const onPictureEnded = (): void => {
    if (destroyed) return;
    pictureEnded = true;
    picturePlaying = false;
    clearPicStop();
  };

  const onPicturePlaying = (on: boolean): void => {
    if (destroyed) return;
    picturePlaying = on;
    if (on) {
      pictureEnded = false;
      clearPicStop();
      if (callingPicture || pictureFailed) return;
      if (!pictureShown) {
        pausePicture();
        return;
      }
      if (state.lost || !engine) return;
      if (state.waiting === 'sound') {
        pausePicture();
        return;
      }
      if (wanted || engine.playing || state.waiting === 'picture') return;
      // Nobody pressed Play: this start is only the echo of our own call.
      if (now() - lastPictureCallAt <= PIC_ECHO_MS) {
        pausePicture();
        return;
      }
      if (!started) return;
      clearSeekTimer();
      pos = clampVideo(picture.time());
      stretchStart = toSound(pos);
      void engine.context.resume().catch(() => undefined);
      if (state.blocked) setState({ blocked: false });
      picture.mute?.();
      if (pos < picture.duration() && Math.abs(picture.time() - pos) > 0.05) seekPicture(pos);
      ensureEnginePos();
      startEngine();
    } else {
      if (callingPicture || state.lost || pictureFailed || !pictureShown || !engine) return;
      if (!engine.playing || engine.buffering || state.waiting !== null) return;
      const dur = picture.duration();
      if (pictureEnded || (dur > 0 && picture.time() >= dur - 0.1)) return;
      if (now() - lastFollowerJumpAt <= PIC_JUMP_GRACE_MS) return;
      clearPicStop();
      picStoppedAt = picture.time();
      picStopTimer = setTimeout(() => {
        picStopTimer = undefined;
        if (
          destroyed ||
          state.lost ||
          pictureFailed ||
          !pictureShown ||
          !engine?.playing ||
          engine.buffering ||
          state.waiting !== null
        ) {
          return;
        }
        if (picturePlaying) return;
        if (Math.abs(picture.time() - picStoppedAt) > 0.01) return;
        pause();
      }, PIC_STOP_WAIT_MS);
    }
  };

  doc?.addEventListener('visibilitychange', onVisibilityChange);
  const unsubPicError = picture.onError?.(() => failPicture());
  const unsubPicPlaying = picture.onPlaying(onPicturePlaying);
  const unsubPicEnded = picture.onEnded?.(onPictureEnded);
  const unsubPicRate = picture.onRate?.(onPictureRate);

  picture.ready.then(
    () => {
      if (destroyed || pictureFailed) return;
      pictureReady = true;
      if (rate !== 1) {
        picture.setRate(rate);
        if (pictureSaysSpeed()) checkSpeed();
      }
      if (engine) finishReady();
      if (!pictureShown) return;
      if (state.waiting === 'picture') {
        picture.mute?.();
        if (Math.abs(picture.time() - pos) > 0.001) seekPicture(pos);
        playPicture();
        prevPicTime = picture.time();
        picRises = 0;
      } else if (engine?.playing && !engine.buffering && state.waiting === null) {
        picture.mute?.();
        seekPicture(currentTime());
        playPicture();
        startFollow();
      } else if (pos !== start) {
        seekPicture(pos);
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
      clearSeekTimer();
      engine.setGains(gainsFor(levels, drumsOn));
      if (hasBeats) {
        engine.setBeats(songBeats);
        if (clickGain > 0) engine.setClick(clickGain);
      }
      if (rate !== 1) engine.setSpeed(rate * 100);
      if (soundLoop) engine.setLoop(soundLoop);
      const initialSound = toSound(pos);
      if (initialSound !== 0) engine.seek(initialSound);
      engine.addEventListener('change', onEngineChange);
      engine.addEventListener('ended', onEngineEnded);
      engine.addEventListener('wrapped', onEngineWrapped);
      if (pictureReady || pictureFailed || !pictureShown) finishReady();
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
      if (!started && !pictureFailed && pictureShown) {
        if (seekTimer !== undefined) ensureEnginePos();
        startPictureWait();
        return;
      }
      started = true;
      ensureEnginePos();
      startEngine();
      if (!pictureFailed && pictureShown && pictureReady) {
        picture.mute?.();
        if (pos < picture.duration() && Math.abs(picture.time() - pos) > 0.05) seekPicture(pos);
        playPicture();
      }
    },
    pause,
    seek(sec: number) {
      if (destroyed) return;
      seekSeq++;
      clearPicStop();
      pos = clampVideo(sec);
      stretchStart = toSound(pos);

      const t = now();
      const shouldWait = seekTimer !== undefined || t - lastSeekAt < SEEK_DEBOUNCE_MS;
      lastSeekAt = t;

      if (shouldWait) {
        clearSeekTimer();
        seekTimer = setTimeout(() => {
          seekTimer = undefined;
          if (destroyed || state.lost) return;
          engine?.seek(toSound(pos));
          if (
            !pictureFailed &&
            pictureShown &&
            pictureReady &&
            engine?.playing &&
            !engine.buffering &&
            state.waiting === null
          ) {
            jumpFollower();
          }
        }, SEEK_DEBOUNCE_MS);
      } else {
        engine?.seek(toSound(pos));
      }

      if (!pictureFailed && pictureShown && pictureReady) {
        if (engine?.playing && !engine.buffering && state.waiting === null) {
          jumpFollower();
        } else {
          seekPicture(pos);
        }
      }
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
      if (!pictureFailed && pictureReady) picture.setRate(nextRate);
      follower.rest();
      if (pictureSaysSpeed()) checkSpeed();
      else sayRate(rate);
    },
    rate: () => saidRate,
    onRate: (cb) => subscribe(rateListeners, cb),
    rates() {
      if (pictureFailed || !pictureReady) return [...DEFAULT_RATES];
      const picRates = picture.rates();
      return picRates.length > 0 ? picRates : [...DEFAULT_RATES];
    },
    setDrums(on: boolean) {
      if (destroyed) return;
      drumsOn = on;
      engine?.setGains(gainsFor(levels, drumsOn));
    },
    setLevels(next: SongLevels) {
      if (destroyed) return;
      levels = normalizeLevels(next);
      engine?.setGains(gainsFor(levels, drumsOn));
    },
    setClick(volume: number) {
      if (destroyed || !hasBeats) return;
      clickGain = levelToGain(normalizeLevel(volume, 0));
      engine?.setClick(clickGain);
    },
    setDouble(on: boolean) {
      if (destroyed || !hasBeats || on === doubleBeats) return;
      doubleBeats = on;
      songBeats = beatsFor(doubleBeats);
      engine?.setBeats(songBeats);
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
    showPicture(on: boolean) {
      if (destroyed || on === pictureShown) return;
      pictureShown = on;

      if (!on) {
        clearPicStop();
        clearSpeedCheck();
        stopFollow(true);
        sayRate(rate);
        const wasWaiting = state.waiting === 'picture';
        if (wasWaiting) clearWait();
        pausePicture();
        if (wasWaiting || state.soundOnly) {
          setState({
            ...(wasWaiting ? { waiting: null, long: false } : {}),
            soundOnly: false,
          });
        }
        if (engine) finishReady();
        if (wasWaiting && engine && !state.lost) {
          void engine.context.resume().catch(() => undefined);
          started = true;
          ensureEnginePos();
          startEngine();
        }
        return;
      }

      if (pictureFailed) {
        setState({ soundOnly: true });
        return;
      }
      if (!pictureReady || state.lost) return;

      if (pictureSaysSpeed()) checkSpeed();
      picture.mute?.();
      const t = currentTime();
      const dur = picture.duration();
      if (engine?.playing && !engine.buffering && state.waiting === null) {
        if (dur > 0 && t >= dur) {
          if (picture.time() < dur - 0.05) seekPicture(dur);
          return;
        }
        seekPicture(t);
        lastFollowerJumpAt = now();
        playPicture();
        startFollow();
      } else {
        seekPicture(dur > 0 ? Math.min(t, dur) : t);
      }
    },
    state: () => ({ ...state }),
    onState: (cb) => subscribe(stateListeners, cb),
    onPlaying: (cb) => subscribe(playingListeners, cb),
    onEnded: (cb) => subscribe(endedListeners, cb),
    onTap: (cb) => picture.onTap?.(cb) ?? (() => undefined),
    setLoop(range: { a: number; b: number } | null) {
      if (destroyed) return;
      if (range === null) {
        if (loop === null && soundLoop === null) return;
        loop = null;
        soundLoop = null;
        stretchStart = toSound(currentTime());
        engine?.setLoop(null);
        return;
      }
      if (loop && loop.a === range.a && loop.b === range.b) return;
      const a = Math.max(0, Math.min(song.duration, range.a - shift));
      const b = Math.max(0, Math.min(song.duration, range.b - shift));
      if (b <= a) {
        loop = null;
        soundLoop = null;
        stretchStart = toSound(currentTime());
        engine?.setLoop(null);
        return;
      }
      loop = { a: range.a, b: range.b };
      soundLoop = { a, b };
      stretchStart = toSound(currentTime());
      engine?.setLoop(soundLoop);
    },
    onLoopPass: (cb) => subscribe(loopPassListeners, cb),
    destroy() {
      if (destroyed) return;
      destroyed = true;
      clearTimeout(readyTimer);
      readyTimer = undefined;
      clearWait();
      clearRefuse();
      clearSeekTimer();
      clearPicStop();
      clearSpeedCheck();
      stopFollow();
      doc?.removeEventListener('visibilitychange', onVisibilityChange);
      unsubPicError?.();
      unsubPicPlaying();
      unsubPicEnded?.();
      unsubPicRate?.();
      if (engine) {
        engine.removeEventListener('change', onEngineChange);
        engine.removeEventListener('ended', onEngineEnded);
        engine.removeEventListener('wrapped', onEngineWrapped);
        engine.dispose();
        engine = null;
      }
      picture.destroy();
      playingListeners.clear();
      endedListeners.clear();
      stateListeners.clear();
      loopPassListeners.clear();
      rateListeners.clear();
    },
  };
}
