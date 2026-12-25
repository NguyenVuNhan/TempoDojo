import { useEffect, useRef, useState } from 'react';
import { IconButton } from '../Icon';
import { useVideoSync, type VideoSyncEngine } from '../useVideoSync';

export type VideoOverlayProps = {
  src: string;
  engine: VideoSyncEngine;
  playing: boolean;
  speed: number;
  loopOn: boolean;
  hasLoop: boolean;
  click: boolean;
  drumsMuted: boolean;
  onTogglePlay: () => void;
  onBack: () => void;
  onToggleDrumsMute: () => void;
  onToggleLoop: () => void;
  onToggleClick: () => void;
  onSpeed: (speed: number) => void;
  onClose: () => void;
};

function isTextField(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  if (target.tagName === 'TEXTAREA' || target.tagName === 'SELECT') return true;
  if (target.tagName === 'INPUT') {
    const type = (target as HTMLInputElement).type;
    return type !== 'range' && type !== 'checkbox' && type !== 'radio' && type !== 'button';
  }
  return false;
}

export function VideoOverlay({
  src,
  engine,
  playing,
  speed,
  loopOn,
  hasLoop,
  click,
  drumsMuted,
  onTogglePlay,
  onBack,
  onToggleDrumsMute,
  onToggleLoop,
  onToggleClick,
  onSpeed,
  onClose,
}: VideoOverlayProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const { unlock } = useVideoSync(videoRef, engine, speed);
  const [controlsOpen, setControlsOpen] = useState(false);

  const handlersRef = useRef({ onClose, onTogglePlay, unlock, playing });
  handlersRef.current = { onClose, onTogglePlay, unlock, playing };

  // Capture-phase listener intercepts Space/Escape before parent PlayerPc's bubble listener.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
      if (isTextField(event.target)) return;

      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        handlersRef.current.onClose();
        return;
      }

      const isSpace = event.code === 'Space' || event.key === ' ';
      if (isSpace && !event.shiftKey) {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (!handlersRef.current.playing) {
          handlersRef.current.unlock();
        }
        handlersRef.current.onTogglePlay();
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, []);

  // Keep the screen awake while playing; silently skip if unsupported or refused.
  useEffect(() => {
    if (!playing) return;
    const wakeLock = navigator.wakeLock;
    if (!wakeLock?.request) return;

    let cancelled = false;
    let sentinel: WakeLockSentinel | null = null;

    const requestLock = () => {
      wakeLock
        .request('screen')
        .then((lock) => {
          if (cancelled) {
            void lock.release().catch(() => {});
            return;
          }
          sentinel = lock;
        })
        .catch(() => {});
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        requestLock();
      } else {
        sentinel = null;
      }
    };

    requestLock();
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (sentinel) {
        const toRelease = sentinel;
        sentinel = null;
        void toRelease.release().catch(() => {});
      }
    };
  }, [playing]);

  return (
    <div className="video-overlay" role="dialog" aria-modal="true" aria-label="Video player">
      <video
        ref={videoRef}
        src={src}
        muted
        playsInline
        preload="auto"
        className="video-overlay-media"
      />
      <IconButton
        icon="controls"
        label={controlsOpen ? 'Hide controls' : 'Show controls'}
        aria-expanded={controlsOpen}
        className={controlsOpen ? 'video-overlay-toggle on' : 'video-overlay-toggle'}
        onClick={() => setControlsOpen((open) => !open)}
      />
      {controlsOpen && (
        <div className="video-overlay-bar">
          <IconButton
            icon={playing ? 'pause' : 'play'}
            label="Play or pause"
            className={playing ? 'play on' : 'play'}
            aria-pressed={playing}
            onClick={() => {
              if (!playing) unlock();
              onTogglePlay();
            }}
          />
          <IconButton icon="rewind" label="Back 5 seconds" onClick={onBack} />
          <IconButton
            icon="mute"
            label="Mute drums"
            aria-pressed={drumsMuted}
            className={drumsMuted ? 'mute on' : 'mute'}
            onClick={onToggleDrumsMute}
          />
          <IconButton
            icon="loop"
            label="Loop"
            className={loopOn ? 'on' : undefined}
            aria-pressed={loopOn}
            disabled={!hasLoop}
            onClick={onToggleLoop}
          />
          <IconButton
            icon="click"
            label="Metronome click"
            className={click ? 'on' : undefined}
            aria-pressed={click}
            onClick={onToggleClick}
          />
          <label className="video-overlay-speed">
            <span>Speed</span>
            <input
              type="range"
              min={50}
              max={100}
              step={5}
              aria-label="Speed"
              value={speed}
              onChange={(event) => onSpeed(Number(event.target.value))}
            />
            <span className="video-overlay-speed-value">{`${speed}%`}</span>
          </label>
          <IconButton icon="close" label="Exit fullscreen" onClick={onClose} />
        </div>
      )}
    </div>
  );
}
