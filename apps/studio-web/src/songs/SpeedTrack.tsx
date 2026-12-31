import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import {
  nextSpeed,
  snapSpeed,
  SPEED_MARKS,
  SPEED_MAX,
  SPEED_MIN,
  speedStops,
  type SpeedSteps,
} from '@tempodojo/core-songlab';
import './speed-panel.css';

export type SpeedHandle = 'speed' | 'start' | 'target';

export interface SpeedTrackProps {
  steps: SpeedSteps;
  /** What plays. */
  now: number;
  /** Two brackets instead of the handle. */
  range: { start: number; target: number } | null;
  disabled?: boolean;
  /** The track has been turned a quarter clockwise with the screen, as on the loop track. */
  turned?: boolean;
  /** At 100 %, for the spoken value. */
  bpm: number | null;
  /** Each step under the finger. */
  onSlide: (which: SpeedHandle, percent: number) => void;
  /** Let go, tap or key. */
  onDone: (which: SpeedHandle, percent: number) => void;
  onCancel: () => void;
}

/** A finger this close to the handle or a bracket takes hold of it. */
const GRAB = 28;
const GRAB_BRACKET = 50;
/** A finger that only taps this near the middle of the handle has taken hold of it, and means no other speed. */
const CENTRE = 12;

interface Held {
  id: number;
  which: SpeedHandle;
  x: number;
  y: number;
  /** From the finger to the handle it took hold of; kept while sliding. */
  off: number;
  grabbed: boolean;
  moving: boolean;
  /** The finger came down on a number under the line. */
  onNumber: boolean;
  /** The last speed given to onSlide. */
  value?: number;
}

const clamp = (p: number): number => Math.min(SPEED_MAX, Math.max(SPEED_MIN, p));
const at = (p: number): number => ((clamp(p) - SPEED_MIN) / (SPEED_MAX - SPEED_MIN)) * 100;

/** The line from 50 to 150 %, with one handle or the two brackets of the loop trainer. */
export function SpeedTrack({ steps, now, range, disabled, turned, bpm, onSlide, onDone, onCancel }: SpeedTrackProps) {
  const rail = useRef<HTMLDivElement>(null);
  const held = useRef<Held | null>(null);
  const [holding, setHolding] = useState<SpeedHandle | null>(null);

  // A track that goes while the finger is on it, such as with a closing sheet, breaks the touch off.
  const cancelRef = useRef(onCancel);
  cancelRef.current = onCancel;
  useEffect(
    () => () => {
      if (held.current?.value !== undefined) cancelRef.current();
      held.current = null;
    },
    [],
  );

  const valueOf = (which: SpeedHandle) => (which === 'speed' || !range ? now : range[which]);
  const box = () => (rail.current as HTMLDivElement).getBoundingClientRect();
  /** Where the finger, or the rail, is measured along the track as it stands on the screen. */
  const along = (e: PointerEvent) => (turned ? e.clientY : e.clientX);
  const span = () => {
    const b = box();
    return turned ? { from: b.top, size: b.height } : { from: b.left, size: b.width };
  };
  const speedAt = (axis: number) => {
    const { from, size } = span();
    return snapSpeed(SPEED_MIN + ((axis - from) / size) * (SPEED_MAX - SPEED_MIN), steps);
  };
  const axisOf = (p: number) => {
    const { from, size } = span();
    return from + (size * at(p)) / 100;
  };

  const slide = (h: Held, percent: number) => {
    if (percent === (h.value ?? valueOf(h.which))) return;
    h.value = percent;
    onSlide(h.which, percent);
  };

  const release = () => {
    const h = held.current;
    held.current = null;
    setHolding(null);
    return h;
  };

  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (disabled || e.button || held.current) return;
    const axis = along(e);
    let which: SpeedHandle = 'speed';
    if (range) {
      const middle = (axisOf(range.start) + axisOf(range.target)) / 2;
      which = axis < middle === range.start <= range.target ? 'start' : 'target';
    }
    const handle = axisOf(valueOf(which));
    const grab = Math.abs(axis - handle) <= (range ? GRAB_BRACKET : GRAB);
    const h: Held = {
      id: e.pointerId,
      which,
      x: e.clientX,
      y: e.clientY,
      off: grab ? handle - axis : 0,
      grabbed: grab,
      moving: grab,
      onNumber: (e.target as Element).closest('.speed-number') !== null,
    };
    held.current = h;
    setHolding(which);
    e.currentTarget.setPointerCapture?.(e.pointerId);
    // Beside the handle a finger may still be going to scroll the sheet: wait until it moves along the line or lets go.
    if (!grab && e.pointerType === 'mouse') {
      h.moving = true;
      slide(h, speedAt(axis));
    }
  };

  const move = (e: PointerEvent) => {
    const h = held.current;
    if (!h || e.pointerId !== h.id) return;
    const moved = Math.abs(along(e) - (turned ? h.y : h.x));
    if (!h.moving && moved > 6) h.moving = true;
    // A small shake of the finger on the handle changes nothing.
    if (!h.moving || (h.grabbed && h.value === undefined && moved < 3)) return;
    slide(h, speedAt(along(e) + h.off));
  };

  const up = (e: PointerEvent) => {
    if (e.pointerId !== held.current?.id) return;
    const h = release() as Held;
    // Holding the handle without sliding it is a tap too, if it was aimed at another speed.
    const still = h.value === undefined && Math.hypot(e.clientX - h.x, e.clientY - h.y) < 10;
    const to = speedAt(along(e));
    const aimed = h.onNumber || Math.abs(along(e) - axisOf(valueOf(h.which))) > CENTRE;
    if (still && (!h.grabbed || (aimed && to !== valueOf(h.which)))) onDone(h.which, to);
    else if (h.value !== undefined) onDone(h.which, h.value);
  };

  const cancel = (e: PointerEvent) => {
    if (e.pointerId !== held.current?.id) return;
    if (release()?.value !== undefined) onCancel();
  };

  const keyed = (key: string, value: number): number | undefined => {
    const dir = {
      ArrowRight: 1,
      ArrowUp: 1,
      ArrowLeft: -1,
      ArrowDown: -1,
    } as const;
    if (key in dir) {
      const d = dir[key as keyof typeof dir];
      if (d > 0 ? value >= SPEED_MAX : value <= SPEED_MIN) return undefined;
      return nextSpeed(value, d, steps);
    }
    if (key === 'PageUp') return SPEED_MARKS.find((m) => m > value);
    if (key === 'PageDown') return [...SPEED_MARKS].reverse().find((m) => m < value);
    if (key === 'Home') return SPEED_MIN;
    if (key === 'End') return SPEED_MAX;
    return undefined;
  };

  const keys = (which: SpeedHandle) => (e: KeyboardEvent) => {
    if (!/^(Arrow|Page|Home$|End$)/.test(e.key)) return;
    // The screen behind changes the speed on these too.
    e.preventDefault();
    e.stopPropagation();
    if (disabled) return;
    const next = keyed(e.key, valueOf(which));
    if (next !== undefined) onDone(which, next);
  };

  const slider = (which: SpeedHandle, label: string, className: string) => {
    const value = valueOf(which);
    return (
      <div
        className={className}
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={SPEED_MIN}
        aria-valuemax={SPEED_MAX}
        aria-valuenow={clamp(value)}
        aria-valuetext={`${value} %${bpm ? `, ${Math.round((bpm * value) / 100)} BPM` : ''}`}
        aria-disabled={disabled || undefined}
        data-held={holding === which}
        style={{ left: `${at(value)}%` }}
        onKeyDown={keys(which)}
      />
    );
  };

  /** The opening or closing bracket, whichever side this end of the range is on. */
  const bracket = (which: 'start' | 'target', label: string) => {
    if (!range) return null;
    const low = which === 'start' ? range.start <= range.target : range.target < range.start;
    return slider(which, label, `speed-bracket ${low ? 'lo' : 'hi'}`);
  };

  const [from, to] = range ? [range.start, range.target] : [100, now];
  return (
    <div className="speed-track" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={cancel}>
      <div className="speed-rail" ref={rail}>
        <i className="speed-line" />
        <i
          className="speed-on"
          style={{
            left: `${at(Math.min(from, to))}%`,
            width: `${Math.abs(at(from) - at(to))}%`,
          }}
        />
        {speedStops(steps).map((p) => (
          <i
            key={p}
            className={p === 100 ? 'speed-tick centre' : p % 25 === 0 ? 'speed-tick mark' : 'speed-tick'}
            style={{ left: `${at(p)}%` }}
          />
        ))}
        {SPEED_MARKS.map((p) => (
          <span
            key={p}
            className={p === 100 ? 'speed-number centre' : 'speed-number'}
            aria-hidden="true"
            style={{ left: `${at(p)}%` }}
          >
            {p}
          </span>
        ))}
        {range ? (
          <>
            <i className="speed-dot" style={{ left: `${at(now)}%` }} />
            {bracket('start', 'Trainer start')}
            {bracket('target', 'Trainer target')}
          </>
        ) : (
          slider('speed', 'Speed', 'speed-handle')
        )}
      </div>
    </div>
  );
}
