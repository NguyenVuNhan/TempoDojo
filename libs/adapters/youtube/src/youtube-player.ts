import { VideoError, type VideoPlayer } from './video-player';

interface YTPlayer {
  playVideo(): void;
  pauseVideo(): void;
  seekTo(seconds: number, allowSeekAhead: boolean): void;
  getCurrentTime(): number;
  getDuration(): number;
  setPlaybackRate(suggestedRate: number): void;
  getPlaybackRate(): number;
  getAvailablePlaybackRates(): number[];
  mute(): void;
  unMute(): void;
  isMuted(): boolean;
  getIframe(): unknown;
  destroy(): void;
}

interface YTPlayerOptions {
  videoId: string;
  width?: string | number;
  height?: string | number;
  playerVars?: {
    playsinline?: 0 | 1;
    rel?: 0 | 1;
    controls?: 0 | 1;
  };
  events?: {
    onReady?: () => void;
    onStateChange?: (event: { data: number }) => void;
    onError?: (event: { data: number }) => void;
    onPlaybackRateChange?: (event: { data: number }) => void;
  };
}

interface YTNamespace {
  Player: new (element: HTMLElement | string, options: YTPlayerOptions) => YTPlayer;
}

declare global {
  interface Window {
    YT?: YTNamespace;
    onYouTubeIframeAPIReady?: () => void;
  }
}

let apiPromise: Promise<void> | null = null;

/** Without an answer from YouTube by now, the video is not coming. */
const LOAD_TIMEOUT_MS = 15_000;
/** How often to look whether a finger took the focus into the video's frame. */
const TAP_LOOK_MS = 50;
/** Focus that is in the frame this soon after Tab came with the keyboard, and stays there. */
const TAB_MS = 200;
/** How soon buffering follows the pause that YouTube's own skip begins with. */
const SKIP_PAUSE_MS = 150;

/** YouTube's loader refuses to run twice, so a stuck one has to go before a second try can work. */
function forgetApi(): void {
  apiPromise = null;
  // Declared with `var` by the loader, so it can be emptied but not deleted.
  if (!window.YT?.Player) window.YT = undefined;
}

function loadYouTubeApi(): Promise<void> {
  if (window.YT?.Player) {
    return Promise.resolve();
  }
  if (apiPromise) {
    return apiPromise;
  }

  apiPromise = new Promise<void>((resolve, reject) => {
    const prevReady = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      prevReady?.();
      resolve();
    };

    const script = document.createElement('script');
    script.src = 'https://www.youtube.com/iframe_api';
    script.async = true;
    script.onerror = () => {
      forgetApi();
      reject(new VideoError('unavailable'));
    };
    document.head.appendChild(script);
  });

  return apiPromise;
}

export function createYouTubePlayer(el: HTMLElement, videoId: string): VideoPlayer {
  const container = document.createElement('div');
  el.appendChild(container);

  let player: YTPlayer | null = null;
  let isReady = false;
  let destroyed = false;
  const listeners = new Set<(playing: boolean) => void>();
  const errorListeners = new Set<() => void>();
  const endedListeners = new Set<() => void>();
  const rateListeners = new Set<(rate: number) => void>();
  /** The video has played, so YouTube keeps it paused through a seek. */
  let started = false;
  /** Showing a moment of a video nobody has started: it runs muted until YouTube lets it be paused. */
  let quiet = false;
  let unmuteAfter = false;
  let silent = false;
  /** YouTube does not tell about taps; one moves the focus into its frame, which we can see. */
  const tapListeners = new Set<() => void>();
  /** A pause not yet passed on, in case it is only the start of a skip. */
  let stopping: ReturnType<typeof setTimeout> | undefined;
  const stopped = () => {
    for (const cb of listeners) cb(false);
  };
  let looking: ReturnType<typeof setInterval> | undefined;
  let catcher: HTMLElement | null = null;
  let tabAt = -Infinity;
  /** The focus now in the frame came there by keyboard. */
  let tabbed = false;
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Tab') tabAt = performance.now();
  };
  const look = () => {
    const frame = isReady ? player?.getIframe() : null;
    if (!catcher || !frame || document.activeElement !== frame) {
      tabbed = false;
      return;
    }
    tabbed ||= performance.now() - tabAt < TAB_MS;
    if (tabbed) return;
    catcher.focus({ preventScroll: true });
    if (document.activeElement === frame) return;
    for (const cb of tapListeners) cb();
  };
  const stopLooking = () => {
    if (looking === undefined) return;
    clearInterval(looking);
    looking = undefined;
    window.removeEventListener('keydown', onKey, true);
    catcher?.remove();
    catcher = null;
  };
  const startLooking = () => {
    if (looking !== undefined || destroyed) return;
    // Focusable by script only, so it never counts as a control reached by keyboard.
    catcher = document.createElement('span');
    catcher.tabIndex = -1;
    catcher.style.position = 'absolute';
    catcher.style.outline = 'none';
    el.appendChild(catcher);
    window.addEventListener('keydown', onKey, true);
    looking = setInterval(look, TAP_LOOK_MS);
  };

  const endQuiet = () => {
    if (!quiet) return;
    quiet = false;
    if (unmuteAfter && !silent) player?.unMute();
  };

  const loading = loadYouTubeApi().then(
    () =>
      new Promise<void>((resolve, reject) => {
        if (destroyed || !window.YT?.Player) {
          reject(new VideoError('unavailable'));
          return;
        }

        player = new window.YT.Player(container, {
          videoId,
          width: '100%',
          height: '100%',
          playerVars: {
            playsinline: 1,
            rel: 0,
            // TempoDojo has its own controls; a second progress bar would only confuse.
            controls: 0,
          },
          events: {
            onReady: () => {
              isReady = true;
              if (silent && player && !player.isMuted()) player.mute();
              resolve();
            },
            onStateChange: (event) => {
              if (quiet) {
                if (event.data === 1) player?.pauseVideo();
                if (event.data === 2) {
                  started = true;
                  endQuiet();
                }
                return;
              }
              clearTimeout(stopping);
              if (event.data === 1) {
                started = true;
                for (const cb of listeners) cb(true);
              } else if (event.data === 2 && tapListeners.size) {
                // YouTube's double tap says paused, buffering, playing: the video never stopped.
                stopping = setTimeout(stopped, SKIP_PAUSE_MS);
              } else if (event.data === 2 || event.data === 0) {
                if (event.data === 0) for (const cb of endedListeners) cb();
                stopped();
              }
            },
            onPlaybackRateChange: (event) => {
              for (const cb of rateListeners) cb(event.data);
            },
            onError: () => {
              if (!isReady) {
                reject(new VideoError('unavailable'));
              } else {
                for (const cb of errorListeners) cb();
              }
            },
          },
        });
      }),
  );

  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      forgetApi();
      reject(new VideoError('unavailable'));
    }, LOAD_TIMEOUT_MS);
  });
  const ready = Promise.race([loading, timeout]).finally(() => clearTimeout(timer));

  return {
    ready,
    play() {
      if (typeof navigator !== 'undefined') {
        const nav = navigator as unknown as { audioSession?: { type: string } };
        if (nav.audioSession) nav.audioSession.type = 'playback';
      }
      endQuiet();
      if (isReady) player?.playVideo();
    },
    pause() {
      if (isReady) player?.pauseVideo();
    },
    seek(sec: number) {
      if (!isReady || !player) return;
      if (!started && !quiet) {
        quiet = true;
        unmuteAfter = !player.isMuted();
        player.mute();
      }
      player.seekTo(sec, true);
    },
    mute() {
      silent = true;
      if (isReady && player && !player.isMuted()) player.mute();
    },
    time(): number {
      return isReady && player ? player.getCurrentTime() : 0;
    },
    duration(): number {
      return isReady && player ? player.getDuration() : 0;
    },
    setRate(rate: number) {
      if (isReady) player?.setPlaybackRate(rate);
    },
    rates(): number[] {
      return isReady && player ? player.getAvailablePlaybackRates() : [1];
    },
    rate(): number {
      return isReady && player ? player.getPlaybackRate() : 1;
    },
    onRate(cb: (rate: number) => void): () => void {
      rateListeners.add(cb);
      return () => {
        rateListeners.delete(cb);
      };
    },
    onPlaying(cb: (playing: boolean) => void): () => void {
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    },
    onEnded(cb: () => void): () => void {
      endedListeners.add(cb);
      return () => {
        endedListeners.delete(cb);
      };
    },
    onError(cb: () => void): () => void {
      errorListeners.add(cb);
      return () => {
        errorListeners.delete(cb);
      };
    },
    onTap(cb: () => void): () => void {
      tapListeners.add(cb);
      startLooking();
      return () => {
        tapListeners.delete(cb);
        if (!tapListeners.size) stopLooking();
      };
    },
    destroy() {
      destroyed = true;
      isReady = false;
      listeners.clear();
      errorListeners.clear();
      endedListeners.clear();
      rateListeners.clear();
      tapListeners.clear();
      stopLooking();
      clearTimeout(stopping);
      clearTimeout(timer);
      player?.destroy();
      player = null;
      container.remove();
    },
  };
}
