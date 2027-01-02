import { useEffect, useRef, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { FoundSections, Section } from '@tempodojo/core-songlab';
import { markKeyboardFocus } from '../platform/useKeyboardTransport';
import { formatTime, visibleFoundParts } from './section-marks';
import {
  SECTION_EPS,
  sectionInLoop,
  sectionPartlyInLoop,
  type ChoiceState,
  type LoopBounds,
} from './section-choice';

export { SECTION_EPS };

export interface FillSection {
  id: string;
  title: string;
  /** Video seconds. */
  start: number;
  end: number;
  own: boolean;
}

/** The sections the marks show, found and own, by start time. */
export function fillSections(found: FoundSections | null, own: Section[], duration: number): FillSection[] {
  if (!(duration > 0 && Number.isFinite(duration))) return [];
  const rows: FillSection[] = visibleFoundParts(found, duration).map((part) => ({
    id: `found-${part.id}`,
    title: part.title,
    start: part.videoStart,
    end: part.videoEnd,
    own: false,
  }));
  const clamp = (sec: number) => Math.max(0, Math.min(duration, sec));
  for (const s of own) {
    if (s.range.kind !== 'time') continue;
    const start = clamp(Math.min(s.range.startSec, s.range.endSec));
    const end = clamp(Math.max(s.range.startSec, s.range.endSec));
    if (end > start) rows.push({ id: `own-${s.id}`, title: s.name, start, end, own: true });
  }
  return rows.sort((a, b) => a.start - b.start || a.end - b.end);
}

/** The section at `time`: a found one first, as before; an own one where no found one is. */
export function sectionNow(rows: FillSection[], time: number): FillSection | undefined {
  const here = rows.filter((r) => time >= r.start - SECTION_EPS && (time < r.end || (!r.own && time <= r.end)));
  const found = here.filter((r) => !r.own);
  return (found.length > 0 ? found : here).at(-1);
}

interface FillSectionsProps {
  rows: FillSection[];
  now: FillSection | undefined;
  /** The active loop bounds, or null when off / unset. */
  loop?: LoopBounds | null;
  /** Whether the loop is on. */
  loopOn?: boolean;
  /** Active multi-section choice state, if any. */
  choice?: ChoiceState | null;
  /** Incremented whenever the 4 s wait timer restarts, to restart the countdown bar. */
  timerTick?: number;
  /** True while a finger or pointer is held down, pausing the countdown bar until release. */
  holding?: boolean;
  focusCurrent?: boolean;
  onChoose: (row: FillSection, opts: { byKey: boolean; extend: boolean; source: 'list' }) => void;
  /** Called on scrolling or mouse motion over the list so the 4 s wait restarts. */
  onActivity?: () => void;
  /** A press elsewhere, or Escape: ends the choice and closes the list. */
  onClose: (byKey: boolean) => void;
}

/** A second tap on the name, meant for the button under the list, chooses nothing. */
const OPEN_GUARD_MS = 350;

/** All sections over the left side of the video. */
export function FillSections({
  rows,
  now,
  loop = null,
  loopOn = true,
  choice = null,
  timerTick = 0,
  holding = false,
  focusCurrent,
  onChoose,
  onActivity,
  onClose,
}: FillSectionsProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const lastScrollTopRef = useRef<number | null>(null);
  const openedAt = useRef(performance.now());
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    const sc = scrollRef.current;
    if (!sc) return;
    const current =
      sc.querySelector<HTMLButtonElement>('[data-in="true"]') ??
      sc.querySelector<HTMLButtonElement>('[aria-current="true"]') ??
      sc.querySelector('button');
    current?.scrollIntoView?.({ block: 'nearest' });
    lastScrollTopRef.current = sc.scrollTop;
    if (focusCurrent) current?.focus({ preventScroll: true });
  }, [focusCurrent]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // Before fullscreen hears it, or Escape would leave fullscreen too.
      e.preventDefault();
      e.stopPropagation();
      closeRef.current(true);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, []);

  const firstIn = rows.find((row) => sectionInLoop(loop, loopOn, row));

  const handleRowKeyDown = (e: ReactKeyboardEvent<HTMLButtonElement>, row: FillSection) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      e.stopPropagation();
      e.nativeEvent.stopPropagation();
      markKeyboardFocus();
      const buttons = [...(scrollRef.current?.querySelectorAll<HTMLButtonElement>('button') ?? [])];
      const idx = buttons.indexOf(e.currentTarget);
      if (idx < 0 || buttons.length === 0) return;
      const next =
        e.key === 'Home'
          ? 0
          : e.key === 'End'
            ? buttons.length - 1
            : Math.min(buttons.length - 1, Math.max(0, idx + (e.key === 'ArrowDown' ? 1 : -1)));
      buttons[next]?.focus();
      return;
    }
    if (e.key === 'Enter' && e.shiftKey) {
      e.preventDefault();
      e.stopPropagation();
      e.nativeEvent.stopPropagation();
      onChoose(row, { byKey: true, extend: true, source: 'list' });
    }
  };

  return (
    <>
      {/* Takes the press, so it doesn't also reach the video or a button. */}
      <div className="fill-away" aria-hidden="true" onClick={() => onClose(false)} />
      <div
        className="fill-list"
        role="group"
        aria-label="Sections"
        onPointerMove={(e) => {
          if (e.pointerType === 'mouse' && (e.movementX || e.movementY)) onActivity?.();
        }}
      >
        <div
          ref={scrollRef}
          className="fill-list-scroll"
          onScroll={(e) => {
            const top = e.currentTarget.scrollTop;
            if (lastScrollTopRef.current === null) {
              lastScrollTopRef.current = top;
              return;
            }
            if (Math.abs(top - lastScrollTopRef.current) > 2) {
              lastScrollTopRef.current = top;
              onActivity?.();
            }
          }}
        >
          {rows.map((row) => {
            const inLoop = sectionInLoop(loop, loopOn, row);
            const partly = sectionPartlyInLoop(loop, loopOn, row);
            const isPlaying = row.id === now?.id;
            const isFirstIn = row.id === firstIn?.id;
            const showHint = Boolean(choice?.single && choice.first.id === row.id);
            return (
              <button
                key={row.id}
                type="button"
                data-in={inLoop ? 'true' : undefined}
                data-part={partly ? 'true' : undefined}
                data-now={isPlaying ? 'true' : undefined}
                aria-current={isPlaying ? 'true' : undefined}
                aria-pressed={inLoop}
                onKeyDown={(e) => handleRowKeyDown(e, row)}
                onClick={(e) => {
                  if (e.detail && performance.now() - openedAt.current < OPEN_GUARD_MS) return;
                  onChoose(row, { byKey: e.detail === 0, extend: e.shiftKey, source: 'list' });
                }}
              >
                {isPlaying && (
                  <svg className="fill-list-play" viewBox="0 0 12 14" aria-hidden="true" focusable="false">
                    <path d="M1 0l11 7-11 7z" />
                  </svg>
                )}
                <span>
                  {row.title}
                  {showHint && <em>Tap another to extend</em>}
                </span>
                {partly && <span className="visually-hidden">partly in the loop</span>}
                {isFirstIn && (
                  <svg className="fill-list-loop" viewBox="0 0 24 24" role="img" aria-label="looping">
                    <path d="M17 2l4 4-4 4M3 11V9a4 4 0 0 1 4-4h14M7 22l-4-4 4-4M21 13v2a4 4 0 0 1-4 4H3" />
                  </svg>
                )}
                <time>{formatTime(row.start)}</time>
              </button>
            );
          })}
        </div>
        {choice && !choice.byKey && (
          <i key={timerTick} className="fill-list-left" data-holding={holding || undefined} aria-hidden="true" />
        )}
      </div>
    </>
  );
}
