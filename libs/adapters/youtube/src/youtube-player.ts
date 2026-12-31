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
              if (event.data === 1) {
                started = true;
                for (const cb of listeners) cb(true);
              } else if (event.data === 2 || event.data === 0) {
                if (event.data === 0) for (const cb of endedListeners) cb();
                for (const cb of listeners) cb(false);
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
    destroy() {
      destroyed = true;
      isReady = false;
      listeners.clear();
      errorListeners.clear();
      endedListeners.clear();
      rateListeners.clear();
      clearTimeout(timer);
      player?.destroy();
      player = null;
      container.remove();
    },
  };
}
