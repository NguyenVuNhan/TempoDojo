import { useCallback, useEffect, useRef, type RefObject } from 'react';
import type { PlayerEngine } from './audio/engine';

export const DRIFT_THRESHOLD_S = 0.15;

export type VideoSyncEngine = Pick<
  PlayerEngine,
  'playing' | 'position' | 'addEventListener' | 'removeEventListener'
> & { buffering?: boolean };

function clampTarget(video: HTMLVideoElement, t: number): number {
  const clamped = Math.max(0, t);
  if (Number.isFinite(video.duration) && video.duration > 0) {
    return Math.min(clamped, video.duration);
  }
  return clamped;
}

function isAtEnd(video: HTMLVideoElement, t: number): boolean {
  if (video.ended) return true;
  return Number.isFinite(video.duration) && video.duration > 0 && t >= video.duration;
}

function safeSeek(video: HTMLVideoElement, t: number): void {
  if (video.readyState < 1 || !Number.isFinite(t)) return;
  video.currentTime = clampTarget(video, t);
}

function applySettings(video: HTMLVideoElement, speed: number): void {
  video.muted = true;
  const rate = speed / 100;
  if (Number.isFinite(rate) && rate > 0 && video.playbackRate !== rate) {
    video.playbackRate = rate;
  }
}

/**
 * Keeps a muted <video> element locked to the Web Audio stem engine as master clock.
 */
export function useVideoSync(
  videoRef: RefObject<HTMLVideoElement | null>,
  engine: VideoSyncEngine | null,
  speed: number,
): { unlock: () => void; syncNow: (t?: number) => void } {
  const engineRef = useRef(engine);
  engineRef.current = engine;
  const speedRef = useRef(speed);
  speedRef.current = speed;
  const playBlockedRef = useRef(false);

  const safePlay = useCallback((video: HTMLVideoElement) => {
    try {
      const result = video.play();
      if (result && typeof result.catch === 'function') {
        void result.catch(() => {
          playBlockedRef.current = true;
        });
      }
    } catch {
      playBlockedRef.current = true;
    }
  }, []);

  useEffect(() => {
    const video = videoRef.current;
    if (video) applySettings(video, speed);
  }, [videoRef, speed]);

  useEffect(() => {
    if (!engine) return;
    const video = videoRef.current;
    let rafId: number | null = null;

    const stopLoop = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
    };

    const tick = () => {
      rafId = null;
      if (!engine.playing || engine.buffering) return;
      const el = videoRef.current;
      if (el) {
        applySettings(el, speedRef.current);
        if (el.readyState >= 2) {
          const t = engine.position();
          if (Number.isFinite(t)) {
            const target = clampTarget(el, t);
            if (!el.seeking && Math.abs(el.currentTime - target) > DRIFT_THRESHOLD_S) {
              el.currentTime = target;
            }
            if (el.paused && !isAtEnd(el, t) && !playBlockedRef.current) {
              safePlay(el);
            }
          }
        }
      }
      rafId = window.requestAnimationFrame(tick);
    };

    const startLoop = () => {
      if (rafId === null) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    const onChange = () => {
      playBlockedRef.current = false;
      const shouldPlay = engine.playing && !engine.buffering;
      const el = videoRef.current;
      if (el) {
        applySettings(el, speedRef.current);
        const t = engine.position();
        safeSeek(el, t);
        if (shouldPlay) {
          if (!isAtEnd(el, t)) {
            safePlay(el);
          }
        } else if (!el.paused) {
          el.pause();
        }
      }
      if (shouldPlay) {
        startLoop();
      } else {
        stopLoop();
      }
    };

    const onSeekOrWrap = () => {
      const el = videoRef.current;
      if (el) safeSeek(el, engine.position());
    };

    const onLoadedMetadata = () => {
      const el = videoRef.current;
      if (!el) return;
      applySettings(el, speedRef.current);
      const t = engine.position();
      safeSeek(el, t);
      if (engine.playing && !engine.buffering && el.readyState >= 2 && !isAtEnd(el, t) && !playBlockedRef.current) {
        safePlay(el);
      }
    };

    const onCanPlay = () => {
      playBlockedRef.current = false;
      onLoadedMetadata();
    };

    engine.addEventListener('change', onChange);
    engine.addEventListener('wrapped', onSeekOrWrap);
    engine.addEventListener('seek', onSeekOrWrap);
    video?.addEventListener('loadedmetadata', onLoadedMetadata);
    video?.addEventListener('canplay', onCanPlay);

    onChange();

    return () => {
      stopLoop();
      engine.removeEventListener('change', onChange);
      engine.removeEventListener('wrapped', onSeekOrWrap);
      engine.removeEventListener('seek', onSeekOrWrap);
      video?.removeEventListener('loadedmetadata', onLoadedMetadata);
      video?.removeEventListener('canplay', onCanPlay);
    };
  }, [videoRef, engine, safePlay]);

  const syncNow = useCallback(
    (t?: number) => {
      const video = videoRef.current;
      if (!video) return;
      const target = t ?? engineRef.current?.position();
      if (target !== undefined) safeSeek(video, target);
    },
    [videoRef],
  );

  const unlock = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    playBlockedRef.current = false;
    video.muted = true;
    safePlay(video);
  }, [videoRef, safePlay]);

  return { unlock, syncNow };
}
