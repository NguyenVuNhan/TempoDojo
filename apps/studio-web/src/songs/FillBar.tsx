import { useEffect, useId, useRef, useState, type MutableRefObject, type ReactNode } from 'react';
import { FillSections, SECTION_EPS, sectionNow, type FillSection } from './FillSections';
import { type ChoiceState, type UndoOffer } from './section-choice';
import { useSectionChoice, type TapOptions } from './useSectionChoice';
import { SectionDock } from './SectionDock';
import { MORE_MS, SKIP_SEC, useFillTouch } from './useFillTouch';
import { formatTime } from './section-marks';
import { useBrief } from './useBrief';
import './fill-screen.css';

/** What YouTube tells the controls about the taps it got itself, beside our layer. */
export interface YoutubeTaps {
  /** A finger went into the picture. */
  tap(): void;
  /** Those taps were a skip. */
  skipped(side: -1 | 1): void;
}

export interface LoopWas {
  start: number;
  end: number;
  on: boolean;
}

export interface FillBarProps {
  playing: boolean;
  touch?: 'ours' | 'sheet';
  /** YouTube keeps its whole picture for now: no layer and no Play of ours. */
  waiting?: boolean;
  turned?: boolean;
  held?: boolean;
  editing?: boolean;
  /** Over a YouTube picture: filled here, called by the screen. */
  tapRef?: MutableRefObject<YoutubeTaps | null>;
  onPick?: (row: FillSection | null) => void;
  onSkip?: (seconds: number) => void;
  onToggle: () => void;
  playDisabled?: boolean;
  loopOn: boolean;
  loopDisabled?: boolean;
  onLoop: (on: boolean) => void;
  /** In the Loop button: how to make a loop, or where it is. */
  loopText?: ReactNode;
  /** Accessible description for the Loop button (always has both name and times). */
  loopDescription?: string;
  /** Where the loop stands, also while it is off. */
  points?: { a: number | null; b: number | null };
  /** Puts that edge where the song is: what the Loop button does until there is a loop to switch. */
  onMark?: (edge: 'a' | 'b') => void;
  /** Brings back a loop that was removed, or replaced by a section. */
  onUndoLoop?: (was: LoopWas) => void;
  /** The speed, beside All settings while it is not 100 %. */
  percent?: number;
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
  /** Opens the sections sheet; stands where the name would be while there are none. */
  onAddSection?: () => void;
  /** Current video time in seconds. */
  time?: number;
  duration?: number;
  /** The loop that is on, in video seconds. */
  loop?: { start: number; end: number } | null;
  /** A section was chosen: the same as pressing its mark. */
  onSection?: (start: number, end: number, looping: boolean) => void;
  /** Shared multi-section choice state when managed by the parent screen. */
  choice?: ChoiceState | null;
  choiceTimerTick?: number;
  choiceHolding?: boolean;
  onChooseSection?: (row: FillSection, opts: TapOptions) => void;
  onChooseSingle?: (row: FillSection) => void;
  onEndChoice?: (byKey?: boolean) => void;
  onChoiceActivity?: () => void;
  choiceUndo?: UndoOffer | null;
  onClearChoiceUndo?: () => void;
  choiceAnnouncement?: { id: number; text: string } | null;
  /** True while a modal sheet is open over fullscreen. */
  sheetOpen?: boolean;
}

const ignore = () => undefined;

/** Fullscreen controls shared by the picture, recordings and drum sheet. */
export function FillBar({
  playing,
  touch = 'ours',
  waiting = false,
  turned = false,
  held = false,
  editing = false,
  tapRef,
  onPick = ignore,
  onSkip,
  onToggle,
  playDisabled,
  loopOn,
  loopDisabled,
  onLoop,
  loopText,
  loopDescription,
  points,
  onMark,
  onUndoLoop,
  percent = 100,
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
  onAddSection,
  time = 0,
  duration = 0,
  loop = null,
  onSection,
  choice: externalChoice,
  choiceTimerTick: externalTimerTick,
  choiceHolding: externalHolding,
  onChooseSection,
  onChooseSingle,
  onEndChoice,
  onChoiceActivity,
  choiceUndo,
  onClearChoiceUndo,
  choiceAnnouncement,
  sheetOpen = false,
}: FillBarProps) {
  const [dockOpen, setDockOpen] = useState(false);
  const [announcement, setAnnouncement] = useState<ReactNode>(null);
  const [chosen, setChosen] = useState<string>();
  const [listOpen, setListOpen] = useState(false);
  const [keyboardList, setKeyboardList] = useState(false);
  const nameRef = useRef<HTMLButtonElement>(null);
  const settingsRef = useRef<HTMLButtonElement>(null);
  const speedId = useId();
  const loopTextId = useId();
  const loopDescId = useId();
  const [undo, setUndo] = useBrief<{ text: string; was: LoopWas }>();
  const whole =
    points && points.a !== null && points.b !== null ? { start: points.a, end: points.b, on: loopOn } : null;
  const activeLoop = loop ?? (loopOn && whole ? { start: whole.start, end: whole.end } : null);
  /** The edge a loop still misses. */
  const next = !points || whole ? null : points.a === null ? 'a' : 'b';
  const hasSections = sections.length > 0;
  const isLooping = (row: FillSection) =>
    activeLoop !== null &&
    Math.abs(activeLoop.start - row.start) < SECTION_EPS &&
    Math.abs(activeLoop.end - row.end) < SECTION_EPS;
  // The chosen name can be an own section inside a longer found one.
  const current = sections.find((row) => row.id === chosen && isLooping(row)) ?? sectionNow(sections, time);

  const keyboardListRef = useRef(keyboardList);
  keyboardListRef.current = keyboardList;
  const closeListFromChoice = (byKey: boolean) => {
    setListOpen(false);
    if (byKey || keyboardListRef.current) nameRef.current?.focus({ preventScroll: true });
  };

  const controlled = Boolean(onChooseSection);
  const localChoice = useSectionChoice({
    rows: sections,
    loop: whole ?? (activeLoop ? { ...activeLoop, on: true } : null),
    getPlayhead: () => time,
    onApplyLoop: (start, end) => onSection?.(start, end, false),
    onChoiceEnd: closeListFromChoice,
  });

  const activeChoice = controlled ? (externalChoice ?? null) : localChoice.choice;
  const activeTimerTick = controlled ? (externalTimerTick ?? 0) : localChoice.timerTick;
  const activeHolding = controlled ? Boolean(externalHolding) : localChoice.holding;
  const activeUndo = undo ?? (controlled ? (choiceUndo ?? null) : localChoice.undo);
  const clearAllUndo = () => {
    setUndo(null);
    if (controlled) onClearChoiceUndo?.();
    else localChoice.setUndo(null);
  };
  const endActiveChoice = (byKey = false) => {
    if (controlled) onEndChoice?.(byKey);
    else localChoice.endChoice(byKey);
  };

  // Close the list when a parent-managed choice finishes (e.g. 4 s timer or list change).
  const hadChoiceRef = useRef(false);
  useEffect(() => {
    if (controlled && hadChoiceRef.current && !activeChoice && listOpen) {
      closeListFromChoice(false);
    }
    hadChoiceRef.current = Boolean(activeChoice);
  }, [controlled, activeChoice, listOpen]);

  // End any active choice when touching the bar/brackets.
  useEffect(() => {
    if (held && activeChoice) endActiveChoice(false);
  }, [held]);

  // Forward choice announcements into the live region.
  const activeChoiceAnn = controlled ? (choiceAnnouncement ?? null) : localChoice.announcement;
  useEffect(() => {
    if (activeChoiceAnn) {
      setAnnouncement(<span key={`choice-${activeChoiceAnn.id}`}>{activeChoiceAnn.text}</span>);
    }
  }, [activeChoiceAnn]);

  // Removal and section selection change the points and issue a new Undo together.
  // Only a subsequent edit invalidates that offer. Seeking also holds the rail.
  const previousUndo = useRef(activeUndo);
  useEffect(() => {
    if (activeUndo && (editing || activeUndo === previousUndo.current)) clearAllUndo();
    previousUndo.current = activeUndo;
  }, [points?.a, points?.b, editing, activeUndo]);

  const step = !points ? undefined : (next ?? 'set');
  const lastStep = useRef(step);
  useEffect(() => {
    const before = lastStep.current;
    lastStep.current = step;
    if (!step || !before || before === step) return;
    setAnnouncement(step === 'a' ? 'Loop removed' : step === 'b' ? 'Loop start set' : 'Loop set');
  }, [step]);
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
      show();
    },
    skipped(side) {
      series.current.side = side;
      set(series.current.shown);
      saySkip();
    },
  };
  const youtubeRef = useRef(youtube);
  youtubeRef.current = youtube;
  useEffect(() => {
    if (sheet || !tapRef) return;
    tapRef.current = {
      tap: () => youtubeRef.current.tap(),
      skipped: (side) => youtubeRef.current.skipped(side),
    };
    return () => {
      tapRef.current = null;
    };
  }, [sheet, tapRef]);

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

  const choose = (row: FillSection, opts: TapOptions = {}) => {
    setChosen(row.id);
    setUndo(null);
    const withSource: TapOptions = { ...opts, source: 'list' };
    if (controlled) onChooseSection?.(row, withSource);
    else localChoice.tapSection(row, withSource);
    show();
  };

  const chooseFromDock = (row: FillSection) => {
    setListOpen(false);
    setChosen(row.id);
    setUndo(null);
    if (controlled) (onChooseSingle ?? onChooseSection)?.(row, { byKey: false, extend: false, source: 'list' });
    else localChoice.chooseSingle(row);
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
      onClick={() => {
        endActiveChoice(false);
        onToggle();
      }}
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
      {!sheet && !waiting && (
        <>
          {/* Chrome can retarget the synthetic click after pointerup to a button we just revealed. */}
          <div
            className="fill-touch"
            aria-hidden="true"
            {...layer}
            onTouchEnd={(e) => e.preventDefault()}
            onContextMenu={(e) => e.preventDefault()}
          />
          {play}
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
            onClick={() => {
              endActiveChoice(false);
              skip(-1);
            }}
          >
            Back 10 seconds
          </button>
          <button
            type="button"
            className="fill-access"
            disabled={!onSkip}
            aria-keyshortcuts="L"
            onClick={() => {
              endActiveChoice(false);
              skip(1);
            }}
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
          aria-describedby={percent !== 100 ? speedId : undefined}
          onClick={() => {
            endActiveChoice(false);
            onSettings();
          }}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <path d="M4 7h16M4 12h16M4 17h16" />
          </svg>
          {percent !== 100 && <span id={speedId}>{`${percent} %`}</span>}
        </button>

        {duration > 0 && (
          <span className="fill-time">
            {formatTime(time)} / {formatTime(duration)}
          </span>
        )}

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
            onChoose={chooseFromDock}
            onList={(byKeyboard) => {
              setListOpen(true);
              setKeyboardList(byKeyboard);
            }}
          />
        )}

        {!hasSections && onAddSection && (
          <button
            type="button"
            className="fill-now"
            aria-haspopup="dialog"
            onClick={() => {
              endActiveChoice(false);
              onAddSection();
            }}
          >
            <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
              <path d="M8 3v10M3 8h10" />
            </svg>
            <span>Add section</span>
          </button>
        )}

        <div className="fill-loop">
          <button
            type="button"
            className="fill-btn fill-btn--toggle"
            aria-label="Loop"
            aria-describedby={loopDescription ? loopDescId : loopText ? loopTextId : undefined}
            aria-pressed={loopOn}
            disabled={loopDisabled && !(next && onMark)}
            onClick={() => {
              endActiveChoice(false);
              if (next && onMark) onMark(next);
              else onLoop(!loopOn);
            }}
          >
            <span className="fill-face">
              <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                <path d="M17 2l4 4-4 4" />
                <path d="M3 11V9a4 4 0 0 1 4-4h14" />
                <path d="M7 22l-4-4 4-4" />
                <path d="M21 13v2a4 4 0 0 1-4 4H3" />
              </svg>
              {loopText && <span id={loopTextId}>{loopText}</span>}
            </span>
          </button>

          {onRemoveLoop && (
            <button
              type="button"
              className="fill-btn fill-btn--remove"
              aria-label="Remove loop"
              onClick={() => {
                endActiveChoice(false);
                if (whole && onUndoLoop) setUndo({ text: 'Loop removed.', was: whole });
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
        {loopDescription && (
          <span id={loopDescId} className="visually-hidden">
            {loopDescription}
          </span>
        )}

        {(notice || (activeUndo && !showList)) && (
          <div className="fill-notice">
            {notice}
            {activeUndo && !showList && (
              <div className="fill-undo">
                <p>{activeUndo.text}</p>
                <button
                  type="button"
                  className="text-button"
                  onClick={() => {
                    const was = activeUndo.was;
                    clearAllUndo();
                    onUndoLoop?.(was);
                  }}
                >
                  Undo
                </button>
              </div>
            )}
          </div>
        )}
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
            onClick={() => {
              endActiveChoice(false);
              onDrums(!drums);
            }}
          >
            <span className="fill-face">
              <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                <ellipse cx="12" cy="11" rx="8" ry="3" />
                <path d="M4 11v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6" />
                <path d="M5 4l7 5M19 4l-7 5" />
                {!drums && <path className="fill-off" d="M3 22L21 2" />}
              </svg>
              <span>Drums</span>
            </span>
          </button>
        )}

        {onClickTrack && (
          <button
            type="button"
            className="fill-btn fill-btn--toggle"
            aria-label="Click"
            aria-pressed={Boolean(click)}
            onClick={() => {
              endActiveChoice(false);
              onClickTrack(!click);
            }}
          >
            <span className="fill-face">
              <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                <path d="M6 20L10 4h4l4 16H6z" />
                <path d="M12 16l4-9" />
                <path d="M8 16h8" />
                {!click && <path className="fill-off" d="M3 22L21 2" />}
              </svg>
              <span>Click</span>
            </span>
          </button>
        )}

        <button
          type="button"
          className="fill-btn fill-btn--exit"
          aria-label="Exit fill screen"
          onClick={() => {
            endActiveChoice(false);
            onExit();
          }}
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
          loop={activeLoop}
          loopOn={Boolean(activeLoop)}
          choice={activeChoice}
          timerTick={activeTimerTick}
          holding={activeHolding}
          focusCurrent={keyboardList}
          onChoose={choose}
          onActivity={controlled ? onChoiceActivity : localChoice.resetTimer}
          onClose={(byKey) => {
            if (activeChoice) endActiveChoice(byKey);
            setListOpen(false);
            if (byKey || keyboardList) nameRef.current?.focus({ preventScroll: true });
          }}
        />
      )}
    </>
  );
}
