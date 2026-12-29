import { useEffect, useState, type ReactNode } from 'react';
import './fill-screen.css';

export interface FillBarProps {
  playing: boolean;
  onToggle: () => void;
  playDisabled?: boolean;
  loopOn: boolean;
  loopDisabled?: boolean;
  onLoop: (on: boolean) => void;
  drums: boolean;
  onDrums: (on: boolean) => void;
  onExit: () => void;
  onSettings: () => void;
  viewButton?: ReactNode;
  /** Count-in digit shown in the right strip. */
  count?: number | null;
  /** Notices shown at the bottom of the left strip's side, beside the video. */
  notice?: ReactNode;
  /** Name of the section currently playing. */
  now?: string;
  /** Name of the following section, if any. */
  next?: string;
  /** True when a drum fill comes before the following section. */
  fill?: boolean;
  /** True while a modal sheet is open over fullscreen. */
  sheetOpen?: boolean;
}

const DIM_DELAY_MS = 3000;

/** Quiet fullscreen strips placed beside the video: exit and settings on the left; Loop, Play and Drums on the right. */
export function FillBar({
  playing,
  onToggle,
  playDisabled,
  loopOn,
  loopDisabled,
  onLoop,
  drums,
  onDrums,
  onExit,
  onSettings,
  viewButton,
  count,
  notice,
  now,
  next,
  fill = false,
  sheetOpen = false,
}: FillBarProps) {
  const [dimmed, setDimmed] = useState(false);

  useEffect(() => {
    if (!playing || sheetOpen) {
      setDimmed(false);
      return;
    }

    let timer: number | undefined;
    const arm = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setDimmed(true), DIM_DELAY_MS);
    };
    const wake = () => {
      setDimmed(false);
      arm();
    };

    arm();
    window.addEventListener('pointerdown', wake, true);
    window.addEventListener('pointermove', wake, true);
    window.addEventListener('touchstart', wake, { capture: true, passive: true });
    window.addEventListener('keydown', wake, true);
    window.addEventListener('focusin', wake, true);
    window.addEventListener('click', wake, true);

    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pointerdown', wake, true);
      window.removeEventListener('pointermove', wake, true);
      window.removeEventListener('touchstart', wake, true);
      window.removeEventListener('keydown', wake, true);
      window.removeEventListener('focusin', wake, true);
      window.removeEventListener('click', wake, true);
    };
  }, [playing, sheetOpen]);

  const dimAttr = dimmed ? 'true' : undefined;

  return (
    <>
      <div
        className={notice ? 'fill-strip fill-left fill-left--notice' : 'fill-strip fill-left'}
        data-dimmed={dimAttr}
      >
        <button
          type="button"
          className="fill-btn fill-btn--exit"
          aria-label="Exit fill screen"
          onClick={onExit}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <path d="M9 4v5H4M15 4v5h5M20 15h-5v5M4 15h5v5" />
          </svg>
        </button>

        {viewButton}

        {notice ? (
          <div className="fill-notice">{notice}</div>
        ) : (
          now && (
            <div className="fill-words" aria-live="off">
              <p className="fill-word fill-word--now">{now}</p>
              {next && (
                <>
                  <p className="fill-word fill-word--then">then</p>
                  <p className="fill-word fill-word--next">{next}</p>
                </>
              )}
              {fill && <p className="fill-word fill-word--fill">fill</p>}
            </div>
          )
        )}

        <button
          type="button"
          className="fill-btn fill-btn--settings"
          aria-label="All settings"
          aria-haspopup="dialog"
          onClick={onSettings}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <path d="M4 7h16M4 12h16M4 17h16" />
          </svg>
        </button>
      </div>

      <div className="fill-strip fill-right" data-dimmed={dimAttr}>
        {count !== null && count !== undefined && (
          <p className="fill-count" aria-hidden="true">
            {count}
          </p>
        )}

        <div className="fill-transport">
          <button
            type="button"
            className="fill-btn fill-btn--toggle"
            aria-label="Loop"
            aria-pressed={loopOn}
            disabled={loopDisabled}
            onClick={() => onLoop(!loopOn)}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <path d="M17 2l4 4-4 4" />
              <path d="M3 11V9a4 4 0 0 1 4-4h14" />
              <path d="M7 22l-4-4 4-4" />
              <path d="M21 13v2a4 4 0 0 1-4 4H3" />
            </svg>
            <span className="fill-dot" aria-hidden="true" />
          </button>

          <button
            type="button"
            className="fill-btn fill-btn--play"
            aria-label={playing ? 'Stop' : 'Play'}
            aria-pressed={playing}
            aria-keyshortcuts="Space"
            disabled={playDisabled}
            onClick={onToggle}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              {playing ? (
                <>
                  <rect x="6" y="5" width="4" height="14" rx="1" />
                  <rect x="14" y="5" width="4" height="14" rx="1" />
                </>
              ) : (
                <path d="M7 5l12 7-12 7Z" />
              )}
            </svg>
          </button>

          <button
            type="button"
            className="fill-btn fill-btn--toggle"
            aria-label="Drums"
            aria-pressed={drums}
            onClick={() => onDrums(!drums)}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <ellipse cx="12" cy="11" rx="8" ry="3" />
              <path d="M4 11v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6" />
              <path d="M5 4l7 5M19 4l-7 5" />
            </svg>
            <span className="fill-dot" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* The first touch wakes the bar without pausing the video or jumping on the sheet. */}
      <div className="fill-wake" data-dimmed={dimAttr} aria-hidden="true" />
    </>
  );
}
