import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  fillsBefore,
  sectionEnd,
  sectionTitles,
  shownList,
  type FoundSection,
  type FoundSections,
  type Section,
} from '@tempodojo/core-songlab';
import './section-strip.css';

export interface SectionStripProps {
  found: FoundSections | null;
  own: Section[];
  /** Current video time in seconds. */
  time: number;
  /** Video duration in seconds. */
  duration: number;
  /** The loop that is on, in video seconds. */
  loop?: { start: number; end: number } | null;
  /** A mark was pressed. Times are video seconds; `looping` says that this is the loop now. */
  onLoop?: (start: number, end: number, looping: boolean) => void;
  /** LoopTrack sits between the found strip above and own sections below. */
  children?: ReactNode;
}

const MIN_LETTER_PX = 12;
/** Width of one letter of an own section's name under the timeline. */
const NAME_LETTER_PX = 7;
const BOUND_EPS = 1e-4;
/** Loop points are kept in tenths of a second. */
const LOOP_EPS = 0.06;

function isPartChanged(part: FoundSection, found: FoundSections): boolean {
  if (!found.mine) return false;
  const orig = found.list.find((s) => s.id === part.id);
  if (!orig) return true;
  const origName = orig.name?.trim() || undefined;
  const partName = part.name?.trim() || undefined;
  return (
    Math.abs(orig.start - part.start) > BOUND_EPS ||
    orig.kind !== part.kind ||
    origName !== partName
  );
}

interface OwnItem {
  id: string;
  name: string;
  start: number;
  end: number;
}

/** Puts sections whose bars or names would touch on separate lines. */
function packOwnLanes(items: OwnItem[], secPerPx: number): OwnItem[][] {
  // A name is centred under its bar and may be wider than it.
  const over = (item: OwnItem) =>
    Math.max(0, (item.name.length * NAME_LETTER_PX * secPerPx - (item.end - item.start)) / 2);
  const sorted = [...items].sort((a, b) => a.start - b.start || a.end - b.end);
  const lanes: OwnItem[][] = [];
  for (const item of sorted) {
    const lane = lanes.find((row) => {
      const last = row[row.length - 1];
      return last.end + over(last) <= item.start - over(item);
    });
    if (lane) lane.push(item);
    else lanes.push([item]);
  }
  return lanes;
}

/** Strip above and below LoopTrack: section letters and own sections, which loop when pressed, and drum marks. */
export function SectionStrip({ found, own, time, duration, loop = null, onLoop, children }: SectionStripProps) {
  const railRef = useRef<HTMLDivElement>(null);
  const [railWidth, setRailWidth] = useState(0);

  const usable = duration > 0 && Number.isFinite(duration);
  const ready = usable && found !== null && found.state === 'ready';

  useLayoutEffect(() => {
    const el = railRef.current;
    if (!el) return;

    const measure = () => {
      const w = el.getBoundingClientRect().width;
      setRailWidth((prev) => (prev === w ? prev : w));
    };
    measure();

    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver((entries) => {
        const entry = entries[0];
        const w = entry ? entry.contentRect.width : el.getBoundingClientRect().width;
        setRailWidth((prev) => (prev === w ? prev : w));
      });
      ro.observe(el);
      return () => ro.disconnect();
    }

    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [ready, own.length]);

  const looping = (start: number, end: number) =>
    loop !== null && Math.abs(loop.start - start) < LOOP_EPS && Math.abs(loop.end - end) < LOOP_EPS;

  const pct = (sec: number) => Math.min(100, Math.max(0, (sec / duration) * 100));

  const foundView = useMemo(() => {
    if (!ready || !found) return null;
    const list = shownList(found);
    if (list.length === 0) return null;

    const titles = sectionTitles(list);
    const shift = found.shift;
    const parts: {
      id: string;
      title: string;
      letter: string;
      videoStart: number;
      videoEnd: number;
      changed: boolean;
    }[] = [];

    for (let i = 0; i < list.length; i += 1) {
      const part = list[i];
      const end = sectionEnd(list, i, found.duration);
      const videoStart = Math.max(0, Math.min(duration, part.start + shift));
      const videoEnd = Math.max(0, Math.min(duration, end + shift));
      if (videoEnd <= videoStart) continue;
      parts.push({
        id: part.id,
        title: titles[i],
        letter: Array.from(titles[i])[0]?.toUpperCase() ?? '',
        videoStart,
        videoEnd,
        changed: isPartChanged(part, found),
      });
    }

    const changes = found.drums.changes
      .map((t) => t + shift)
      .filter((t) => Number.isFinite(t) && t >= 0 && t <= duration);

    const fills = fillsBefore(found)
      .map((f) => ({
        start: Math.max(0, Math.min(duration, f.from + shift)),
        end: Math.max(0, Math.min(duration, f.to + shift)),
      }))
      .filter((f) => f.end > f.start);

    return { parts, changes, fills };
  }, [ready, found, duration]);

  const ownLanes = useMemo(() => {
    if (!usable || own.length === 0) return [];
    const items: OwnItem[] = [];
    for (const s of own) {
      if (s.range.kind !== 'time') continue;
      const rawStart = Math.min(s.range.startSec, s.range.endSec);
      const rawEnd = Math.max(s.range.startSec, s.range.endSec);
      const start = Math.max(0, Math.min(duration, rawStart));
      const end = Math.max(0, Math.min(duration, rawEnd));
      if (end <= start) continue;
      items.push({ id: s.id, name: s.name, start, end });
    }
    return packOwnLanes(items, railWidth > 0 ? duration / railWidth : 0);
  }, [usable, own, duration, railWidth]);

  const hasParts = Boolean(foundView && foundView.parts.length > 0);
  const hasMarks = Boolean(
    foundView && (foundView.changes.length > 0 || foundView.fills.length > 0),
  );

  return (
    <>
      {hasParts && foundView && (
        <div className="section-strip" role="group" aria-label="Sections of the song">
          <div ref={railRef} className="section-strip-rail section-strip-letters">
            {foundView.parts.map((part, i) => {
              const leftPct = pct(part.videoStart);
              const widthPct = pct(part.videoEnd) - leftPct;
              const isLast = i + 1 === foundView.parts.length;
              const playing =
                time >= part.videoStart && (isLast ? time <= part.videoEnd : time < part.videoEnd);
              const showLetter = railWidth <= 0 || (widthPct / 100) * railWidth >= MIN_LETTER_PX;

              return (
                <button
                  key={part.id}
                  type="button"
                  className="section-strip-part"
                  aria-label={`Loop ${part.title}`}
                  aria-pressed={looping(part.videoStart, part.videoEnd)}
                  onClick={() => onLoop?.(part.videoStart, part.videoEnd, looping(part.videoStart, part.videoEnd))}
                  data-changed={part.changed ? 'true' : undefined}
                  data-playing={playing ? 'true' : undefined}
                  style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                >
                  {showLetter ? part.letter : ''}
                </button>
              );
            })}
          </div>

          {hasMarks && (
            <div className="section-strip-rail section-strip-marks" aria-hidden="true">
              {foundView.fills.map((fill, i) => {
                const leftPct = pct(fill.start);
                const widthPct = pct(fill.end) - leftPct;
                return (
                  <span
                    key={`fill-${i}`}
                    className="section-strip-fill"
                    style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                  />
                );
              })}
              {foundView.changes.map((t, i) => (
                <span
                  key={`change-${i}`}
                  className="section-strip-change"
                  style={{ left: `${pct(t)}%` }}
                />
              ))}
            </div>
          )}
        </div>
      )}

      {children}

      {ownLanes.length > 0 && (
        <div className="section-strip-own" role="group" aria-label="My sections">
          {ownLanes.map((lane, laneIdx) => (
            <div
              key={laneIdx}
              ref={laneIdx === 0 && !hasParts ? railRef : undefined}
              className="section-strip-rail section-strip-own-lane"
            >
              {lane.map((item) => {
                const leftPct = pct(item.start);
                const widthPct = pct(item.end) - leftPct;
                return (
                  <button
                    key={item.id}
                    type="button"
                    className="section-strip-own-item"
                    aria-label={`Loop ${item.name}`}
                    aria-pressed={looping(item.start, item.end)}
                    onClick={() => onLoop?.(item.start, item.end, looping(item.start, item.end))}
                    style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                  >
                    <span className="section-strip-own-bar" />
                    <span className="section-strip-own-name">{item.name}</span>
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      )}
    </>
  );
}
