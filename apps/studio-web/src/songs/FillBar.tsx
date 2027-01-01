import { useEffect, useRef, useState, type MutableRefObject, type ReactNode } from 'react';
import { FillSections, SECTION_EPS, sectionNow, type FillSection } from './FillSections';
import { SectionDock } from './SectionDock';
import { MORE_MS, SKIP_SEC, useFillTouch } from './useFillTouch';
import './fill-screen.css';

/** What YouTube's picture tells the controls, with YouTube's button. */
export interface YoutubeTaps {
  /** A finger went into the picture. */
  tap(): void;
  /** Those taps were a skip. */
  skipped(side: -1 | 1): void;
}

export interface FillBarProps {
  playing: boolean;
  touch?: 'ours' | 'youtube' | 'sheet';
  turned?: boolean;
  held?: boolean;
  /** With YouTube's button: filled here, called by the screen. */
  tapRef?: MutableRefObject<YoutubeTaps | null>;
  /** The video has played at some time. */
  played?: boolean;
  onPick?: (row: FillSection | null) => void;
  onSkip?: (seconds: number) => void;
  onToggle: () => void;
  playDisabled?: boolean;
  loopOn: boolean;
  loopDisabled?: boolean;
  onLoop: (on: boolean) => void;
  /** Beside Loop: how to make a loop, or where it is. */
  loopText?: ReactNode;
  /** With it there is a loop, or its start, to remove. */
  onRemoveLoop?: () => void;
  /** Without onDrums there is no Drums switch. */
  drums?: boolean;
  onDrums?: (on: boolean) => void;
  /** The click switch of a recording, where Drums stands otherwise. */
  click?: boolean;
  onClickTrack?: (on: boolean) => void;
  onExit: () => void;
  onSettings: () => void;
  viewButton?: ReactNode;
  /** Count-in digit, on the right. */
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

const ignore = () => undefined;
/** A play or pause this close to a tap came from that tap. */
const PLAY_TAP_MS = 700;
/** With YouTube's button, a tap that would hide waits this long for what else it brings. */
const HIDE_WAIT_MS = 250;

/** Fullscreen controls shared by the picture, recordings and drum sheet. */
export function FillBar({
  playing,
  touch = 'ours',
  turned = false,
  held = false,
  tapRef,
  played: everPlayed = false,
  onPick = ignore,
  onSkip,
  onToggle,
  playDisabled,
  loopOn,
  loopDisabled,
  onLoop,
  loopText,
  onRemoveLoop,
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
  const [dockOpen, setDockOpen] = useState(false);
  const [announcement, setAnnouncement] = useState<ReactNode>(null);
  const [chosen, setChosen] = useState<string>();
  const [listOpen, setListOpen] = useState(false);
  const [keyboardList, setKeyboardList] = useState(false);
  const nameRef = useRef<HTMLButtonElement>(null);
  const settingsRef = useRef<HTMLButtonElement>(null);
  const hasSections = sections.length > 0;
  const isLooping = (row: FillSection) =>
    loop !== null && Math.abs(loop.start - row.start) < SECTION_EPS && Math.abs(loop.end - row.end) < SECTION_EPS;
  // The chosen name can be an own section inside a longer found one.
  const current = sections.find((row) => row.id === chosen && isLooping(row)) ?? sectionNow(sections, time);
  const showList = listOpen && hasSections && !sheetOpen;
  if (listOpen && !showList) setListOpen(false);

  const sheet = touch === 'sheet';
  const { shown, show, set, isShown, layer, skipped, skip } = useFillTouch({
    playing,
    turned,
    sheet,
    busy: held || dockOpen || showList || sheetOpen,
    canSkip: !!onSkip,
    onSkip: onSkip ?? ignore,
  });
  useEffect(() => {
    if (showList || sheetOpen || held) show();
  }, [showList, sheetOpen, held, show]);

  // YouTube's button plays and pauses by itself; the tap on it must not hide what that change showed.
  const played = useRef({ playing, at: -Infinity });
  const hiding = useRef<number | undefined>(undefined);
  const stay = () => {
    window.clearTimeout(hiding.current);
    hiding.current = undefined;
  };
  useEffect(() => {
    if (played.current.playing === playing) return;
    played.current = { playing, at: performance.now() };
    stay();
  }, [playing]);
  useEffect(() => stay, []);

  /** Taps that follow each other closely: how the controls were before them, and the skip they made. */
  const series = useRef({ last: -Infinity, taps: 0, shown: true, side: 0, said: 0 });
  const saySkip = () => {
    const now = series.current;
    const words = `${Math.max(1, now.taps - 1) * SKIP_SEC} seconds ${now.side > 0 ? 'forward' : 'back'}`;
    now.said += 1;
    setAnnouncement(<span key={`youtube-${now.said}`}>{words}</span>);
  };
  const youtube: YoutubeTaps = {
    tap() {
      const at = performance.now();
      const before = series.current;
      const again = at - before.last < MORE_MS;
      series.current = again
        ? { ...before, last: at, taps: before.taps + 1 }
        : { last: at, taps: 1, shown: isShown(), side: 0, said: before.said };
      // After a skip the rest of the taps only add to it.
      if (again && before.side) return saySkip();
      const waiting = hiding.current !== undefined;
      stay();
      if (waiting || !isShown() || at - played.current.at < PLAY_TAP_MS || !(playing || everPlayed)) return show();
      hiding.current = window.setTimeout(() => {
        hiding.current = undefined;
        set(false);
      }, HIDE_WAIT_MS);
    },
    skipped(side) {
      stay();
      series.current.side = side;
      set(series.current.shown);
      saySkip();
    },
  };
  const youtubeRef = useRef(youtube);
  youtubeRef.current = youtube;
  useEffect(() => {
    if (touch !== 'youtube' || !tapRef) return;
    tapRef.current = {
      tap: () => youtubeRef.current.tap(),
      skipped: (side) => youtubeRef.current.skipped(side),
    };
    return () => {
      tapRef.current = null;
    };
  }, [touch, tapRef]);

  useEffect(() => {
    if (sheet || sheetOpen || !onSkip) return;
    const key = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.repeat) return;
      if (
        e.target instanceof HTMLElement &&
        (e.target.isContentEditable || e.target.matches('input, textarea, select'))
      )
        return;
      const letter = e.key.toLowerCase();
      if (letter !== 'j' && letter !== 'l') return;
      e.preventDefault();
      skip(letter === 'j' ? -1 : 1);
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [sheet, sheetOpen, onSkip, skip]);

  useEffect(() => {
    if (skipped) {
      const words = `${skipped.seconds} seconds ${skipped.side > 0 ? 'forward' : 'back'}`;
      setAnnouncement(<span key={skipped.n}>{words}</span>);
    }
  }, [skipped]);

  const choose = (row: FillSection) => {
    setListOpen(false);
    const looping = isLooping(row);
    setChosen(looping ? undefined : row.id);
    onSection?.(row.start, row.end, looping);
    setAnnouncement(looping ? row.title : `${row.title}, looping`);
    show();
  };

  const dimAttr = shown ? undefined : 'true';
  const play = (
    <button
      type="button"
      className="fill-btn fill-btn--play"
      data-dimmed={dimAttr}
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
  );

  return (
    <>
      {touch === 'ours' && (
        // Chrome can retarget the synthetic click after pointerup to a button we just revealed.
        <div
          className="fill-touch"
          aria-hidden="true"
          {...layer}
          onTouchEnd={(e) => e.preventDefault()}
          onContextMenu={(e) => e.preventDefault()}
        />
      )}
      {touch === 'ours' && play}
      {touch === 'youtube' && (
        <>
          <div className="fill-edge fill-edge--left" aria-hidden="true" />
          <div className="fill-edge fill-edge--right" aria-hidden="true" />
        </>
      )}
      {!sheet && (
        <>
          {skipped && (
            <div key={skipped.n} className="fill-skip" data-side={skipped.side} aria-hidden="true">
              <span>
                {skipped.side > 0 ? '+' : '\u2212'}
                {skipped.seconds}
              </span>
              <svg viewBox="0 0 18 22">
                <path d={skipped.side > 0 ? 'M6 4l7 7-7 7' : 'M12 4l-7 7 7 7'} />
              </svg>
            </div>
          )}
          <button
            type="button"
            className="fill-access"
            disabled={!onSkip}
            aria-keyshortcuts="J"
            onClick={() => skip(-1)}
          >
            Back 10 seconds
          </button>
          <button
            type="button"
            className="fill-access"
            disabled={!onSkip}
            aria-keyshortcuts="L"
            onClick={() => skip(1)}
          >
            Forward 10 seconds
          </button>
        </>
      )}
      <div className="fill-access" aria-live="polite" aria-atomic="true">
        {announcement}
      </div>
      <div className="fill-scrim" data-dimmed={dimAttr} aria-hidden="true" />

      <div className="fill-strip fill-left" data-dimmed={dimAttr}>
        <button
          ref={settingsRef}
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
          <SectionDock
            ref={nameRef}
            rows={sections}
            now={current}
            turned={turned}
            listOpen={showList}
            onOpen={(open) => {
              setDockOpen(open);
              show();
            }}
            onPick={onPick}
            onChoose={choose}
            onList={(byKeyboard) => {
              setListOpen(true);
              setKeyboardList(byKeyboard);
            }}
          />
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

        {(loopText || onRemoveLoop) && (
          <div className="fill-loop">
            {loopText && <p>{loopText}</p>}
            {onRemoveLoop && (
              <button
                type="button"
                className="fill-btn"
                aria-label="Remove loop"
                onClick={() => {
                  onRemoveLoop();
                  // Loop has nothing to switch now.
                  settingsRef.current?.focus({ preventScroll: true });
                }}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                  <path d="M6 6l12 12M18 6L6 18" />
                </svg>
              </button>
            )}
          </div>
        )}

        {notice && <div className="fill-notice">{notice}</div>}
      </div>

      <div className="fill-strip fill-right" data-dimmed={dimAttr}>
        {viewButton}

        {count !== null && count !== undefined && (
          <p className="fill-count" aria-hidden="true">
            {count}
          </p>
        )}

        {sheet && play}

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

        <button type="button" className="fill-btn fill-btn--exit" aria-label="Exit fill screen" onClick={onExit}>
          <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <path d="M9 4v5H4M15 4v5h5M20 15h-5v5M4 15h5v5" />
          </svg>
        </button>
      </div>

      {showList && (
        <FillSections
          rows={sections}
          now={current}
          focusCurrent={keyboardList}
          onChoose={choose}
          onClose={(byKey) => {
            setListOpen(false);
            if (byKey) nameRef.current?.focus({ preventScroll: true });
          }}
        />
      )}
    </>
  );
}
