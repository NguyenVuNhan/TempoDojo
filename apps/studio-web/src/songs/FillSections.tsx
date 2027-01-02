import { useEffect, useRef } from 'react';
import type { FoundSections, Section } from '@tempodojo/core-songlab';
import { formatTime, visibleFoundParts } from './section-marks';

export interface FillSection {
  id: string;
  title: string;
  /** Video seconds. */
  start: number;
  end: number;
  own: boolean;
}

/** Loop points are kept in tenths of a second. */
export const SECTION_EPS = 0.06;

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
  /** The section the loop is on. */
  looping?: FillSection;
  focusCurrent?: boolean;
  onChoose: (row: FillSection) => void;
  /** A press elsewhere, or Escape: only the list closes. */
  onClose: (byKey: boolean) => void;
}

/** A second tap on the name, meant for the button under the list, chooses nothing. */
const OPEN_GUARD_MS = 350;

/** All sections over the left side of the video. */
export function FillSections({ rows, now, looping, focusCurrent, onChoose, onClose }: FillSectionsProps) {
  const listRef = useRef<HTMLDivElement>(null);
  const openedAt = useRef(performance.now());
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    const current =
      listRef.current?.querySelector<HTMLButtonElement>('[aria-current="true"]') ??
      listRef.current?.querySelector('button');
    current?.scrollIntoView?.({ block: 'nearest' });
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

  return (
    <>
      {/* Takes the press, so it doesn't also reach the video or a button. */}
      <div className="fill-away" aria-hidden="true" onClick={() => onClose(false)} />
      <div ref={listRef} className="fill-list" role="group" aria-label="Sections">
        {rows.map((row) => (
          <button
            key={row.id}
            type="button"
            aria-current={row.id === now?.id ? 'true' : undefined}
            onClick={(e) => {
              if (e.detail && performance.now() - openedAt.current < OPEN_GUARD_MS) return;
              onChoose(row);
            }}
          >
            <span>{row.title}</span>
            {row.id === looping?.id && (
              <svg viewBox="0 0 24 24" role="img" aria-label="looping">
                <path d="M17 2l4 4-4 4M3 11V9a4 4 0 0 1 4-4h14M7 22l-4-4 4-4M21 13v2a4 4 0 0 1-4 4H3" />
              </svg>
            )}
            <time>{formatTime(row.start)}</time>
          </button>
        ))}
      </div>
    </>
  );
}
