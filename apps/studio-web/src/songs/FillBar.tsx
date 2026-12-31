import { useEffect, useRef, useState, type ReactNode } from 'react';
import { FillSections, SECTION_EPS, sectionNow, type FillSection } from './FillSections';
import './fill-screen.css';

export interface FillBarProps {
  playing: boolean;
  onToggle: () => void;
  playDisabled?: boolean;
  loopOn: boolean;
  loopDisabled?: boolean;
  onLoop: (on: boolean) => void;
  /** Without onDrums there is no Drums switch. */
  drums?: boolean;
  onDrums?: (on: boolean) => void;
  /** The click switch of a recording, where Drums stands otherwise. */
  click?: boolean;
  onClickTrack?: (on: boolean) => void;
  onExit: () => void;
  onSettings: () => void;
  viewButton?: ReactNode;
  /** Count-in digit, on the right above Play. */
  count?: number | null;
  /** Notices and errors, in a panel at the left above the bar. */
  notice?: ReactNode;
  /** All sections; without any there is no name and no list. */
  sections?: FillSection[];
  /** Current video time in seconds. */
  time?: number;
  /** The loop that is on, in video seconds. */
  loop?: { start: number; end: number } | null;
  /** A section was chosen: the same as pressing its mark. */
  onSection?: (start: number, end: number, looping: boolean) => void;
  /** True while a modal sheet is open over fullscreen. */
  sheetOpen?: boolean;
}

const DIM_DELAY_MS = 3000;

/** Fullscreen controls over the video: settings, the section and Loop on the left; the view, Play, Drums and Exit on the right. */
export function FillBar({
  playing,
  onToggle,
  playDisabled,
  loopOn,
  loopDisabled,
  onLoop,
  drums,
  onDrums,
  click,
  onClickTrack,
  onExit,
  onSettings,
  viewButton,
  count,
  notice,
  sections = [],
  time = 0,
  loop = null,
  onSection,
  sheetOpen = false,
}: FillBarProps) {
  const [dimmed, setDimmed] = useState(false);
  const [listOpen, setListOpen] = useState(false);
  const nameRef = useRef<HTMLButtonElement>(null);
  const hasSections = sections.length > 0;
  const current = sectionNow(sections, time);
  const showList = listOpen && hasSections && !sheetOpen;
  if (listOpen && !showList) setListOpen(false);

  useEffect(() => {
    if (!playing || sheetOpen || showList) {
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
  }, [playing, sheetOpen, showList]);

  const dimAttr = dimmed ? 'true' : undefined;

  return (
    <>
      <div className="fill-scrim" data-dimmed={dimAttr} aria-hidden="true" />

      <div className="fill-strip fill-left" data-dimmed={dimAttr}>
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

        {hasSections && (
          <button
            ref={nameRef}
            type="button"
            className="fill-now"
            aria-label="All sections"
            aria-expanded={showList}
            onClick={() => setListOpen(true)}
          >
            <span>{current?.title ?? 'Sections'}</span>
          </button>
        )}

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

        {notice && <div className="fill-notice">{notice}</div>}
      </div>

      <div className="fill-strip fill-right" data-dimmed={dimAttr}>
        {viewButton}

        {count !== null && count !== undefined && (
          <p className="fill-count" aria-hidden="true">
            {count}
          </p>
        )}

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

        {onDrums && (
          <button
            type="button"
            className="fill-btn fill-btn--toggle"
            aria-label="Drums"
            aria-pressed={Boolean(drums)}
            onClick={() => onDrums(!drums)}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <ellipse cx="12" cy="11" rx="8" ry="3" />
              <path d="M4 11v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6" />
              <path d="M5 4l7 5M19 4l-7 5" />
            </svg>
            <span className="fill-dot" aria-hidden="true" />
          </button>
        )}

        {onClickTrack && (
          <button
            type="button"
            className="fill-btn fill-btn--toggle"
            aria-label="Click"
            aria-pressed={Boolean(click)}
            onClick={() => onClickTrack(!click)}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <path d="M6 20L10 4h4l4 16H6z" />
              <path d="M12 16l4-9" />
              <path d="M8 16h8" />
            </svg>
            <span className="fill-dot" aria-hidden="true" />
          </button>
        )}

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
      </div>

      {showList && (
        <FillSections
          rows={sections}
          now={current}
          onChoose={(row) => {
            setListOpen(false);
            const looping =
              loop !== null &&
              Math.abs(loop.start - row.start) < SECTION_EPS &&
              Math.abs(loop.end - row.end) < SECTION_EPS;
            onSection?.(row.start, row.end, looping);
          }}
          onClose={(byKey) => {
            setListOpen(false);
            if (byKey) nameRef.current?.focus({ preventScroll: true });
          }}
        />
      )}

      {/* The first touch wakes the controls without pausing the video or jumping on the sheet. */}
      <div className="fill-wake" data-dimmed={dimAttr} aria-hidden="true" />
    </>
  );
}
