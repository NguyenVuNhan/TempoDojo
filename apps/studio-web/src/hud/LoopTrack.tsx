import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import './loop-track.css';

export interface LoopTrackProps {
  /** Total length in track units (bars or seconds). */
  length: number;
  /** Loop edges in track units, as distances from the start; null until set. */
  a: number | null;
  b: number | null;
  loopOn: boolean;
  /** Playback position in track units. */
  position: number;
  /** Optional visual readout below the playhead. */
  time?: string;
  /** The rail has been rotated clockwise with the screen. */
  turned?: boolean;
  /** Smallest distance a bracket moves with the arrow keys and snaps to when dragged. */
  step: number;
  /** Shortest loop. */
  minGap: number;
  /** Bar-aligned levels 0–1; without them the track is a plain ruler. */
  levels?: number[];
  /** Ruler marks in track units. */
  marks: number[];
  describe: (edge: 'a' | 'b', value: number) => string;
  /** Commits a new loop, once per drag or key press. */
  onChange: (a: number, b: number) => void;
  /** Lets the rail be tapped to jump, dragged to scrub, and held inside the loop to move it. */
  onSeek?: (time: number) => void;
  /** The moment under a drag, then null when it ends. */
  onPreview?: (time: number | null) => void;
  /** The loop as it stands under the finger, then null once it is let go. */
  onDraft?: (loop: { a: number; b: number } | null) => void;
  /** A tap (or Enter) on a bracket, without a drag: put that edge where the song is now. */
  onMark?: (edge: 'a' | 'b') => void;
}

type Edge = 'a' | 'b';

interface Draft {
  edge: Edge;
  value: number;
  pointer: number;
  startAxis: number;
  /** How far from its edge the bracket was taken, so it doesn't jump to the finger. */
  grab: number;
  /** Past the slop: until then the press may still be a tap. */
  moved: boolean;
}

/** A finger rolls this far on a tap. */
const TAP_SLOP = 6;
/** Held still this long inside the loop, a press picks the whole loop up. */
const HOLD_MS = 300;

/** An arrow key moves the playhead this far, in the track's units. */
const SEEK_STEP = 5;

/** Slider keys as steps; Home and End go all the way. */
const keyStep = (key: string): number =>
  ({ ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, Home: -1e6, End: 1e6 })[key] ?? 0;

/** A press on the rail: a tap until it moves (then it scrubs) or is held still inside the loop (then it carries it). */
interface Press {
  id: number;
  startAxis: number;
  mode: 'tap' | 'scrub' | 'move';
  offset: number;
  hold?: number;
}

/** The song from end to end with a playhead and draggable [A — B] brackets. */
export function LoopTrack({ length, a, b, loopOn, position, time, turned, step, minGap, levels, marks, describe, onChange, onMark, onSeek, onPreview, onDraft }: LoopTrackProps) {
  const rail = useRef<HTMLDivElement>(null);
  /** The rail as it lay when the finger came down: a notice that moves it must not move what is being dragged. */
  const held = useRef<DOMRect | null>(null);
  const press = useRef<Press | null>(null);
  const [offset, setOffset] = useState(0);
  const [carrying, setCarrying] = useState(false);
  const [scrub, setScrub] = useState<number | null>(null);
  useEffect(() => () => window.clearTimeout(press.current?.hold), []);
  const [draft, setDraftState] = useState<Draft | null>(null);
  // Moves and the release can arrive before the next render, so the handlers read the drag from here.
  const draftRef = useRef<Draft | null>(null);
  const setDraft = (next: Draft | null) => {
    draftRef.current = next;
    setDraftState(next);
  };

  const usable = length > 0;
  const start = draft?.edge === 'a' ? draft.value : (a ?? 0) + offset;
  const end = draft?.edge === 'b' ? draft.value : (b ?? length) + offset;
  const drafting = draft?.moved === true || offset !== 0;
  const onDraftRef = useRef(onDraft);
  onDraftRef.current = onDraft;
  useEffect(() => onDraftRef.current?.(drafting ? { a: start, b: end } : null), [drafting, start, end]);
  const pct = (v: number) => (usable ? Math.min(100, Math.max(0, (v / length) * 100)) : 0);

  const clampEdge = (edge: Edge, raw: number) => {
    const snapped = Math.round(raw / step) * step;
    return edge === 'a' ? Math.max(0, Math.min(end - minGap, snapped)) : Math.min(length, Math.max(start + minGap, snapped));
  };

  const pointerAxis = (e: PointerEvent<HTMLDivElement>) => (turned ? e.clientY : e.clientX);

  const valueAt = (axis: number) => {
    const box = held.current ?? rail.current?.getBoundingClientRect();
    if (!box) return 0;
    const size = turned ? box.height : box.width;
    const origin = turned ? box.top : box.left;
    return size > 0 ? ((axis - origin) / size) * length : 0;
  };

  const timeAt = (axis: number) => Math.max(0, Math.min(length, valueAt(axis)));

  const commit = (edge: Edge, value: number) => onChange(edge === 'a' ? value : start, edge === 'b' ? value : end);

  const finishPress = (e: PointerEvent<HTMLDivElement>, cancel = false) => {
    const p = press.current;
    if (!p || p.id !== e.pointerId) return;
    press.current = null;
    window.clearTimeout(p.hold);
    setOffset(0);
    setCarrying(false);
    setScrub(null);
    if (p.mode === 'scrub') onPreview?.(null);
    if (cancel) return;
    if (p.mode !== 'move') onSeek?.(timeAt(pointerAxis(e)));
    else if (p.offset && a !== null && b !== null) onChange(a + p.offset, b + p.offset);
  };

  const handle = (edge: Edge) => {
    const value = edge === 'a' ? start : end;
    const cancel = (e: PointerEvent<HTMLDivElement>) => {
      const d = draftRef.current;
      if (d?.edge !== edge || d.pointer !== e.pointerId) return;
      setDraft(null);
      if (d.moved) onPreview?.(null);
    };
    return {
      role: 'slider',
      tabIndex: usable ? 0 : -1,
      'aria-label': edge === 'a' ? 'Loop start A' : 'Loop end B',
      'aria-valuemin': edge === 'a' ? 0 : Math.min(length, start + minGap),
      'aria-valuemax': edge === 'a' ? Math.max(0, end - minGap) : length,
      'aria-valuenow': value,
      'aria-valuetext': (edge === 'a' ? a : b) === null ? 'Not set' : describe(edge, value),
      'aria-disabled': !usable,
      onPointerDown: (e: PointerEvent<HTMLDivElement>) => {
        e.stopPropagation();
        if (!usable || e.button > 0 || press.current || draftRef.current) return;
        e.currentTarget.setPointerCapture?.(e.pointerId);
        held.current = rail.current?.getBoundingClientRect() ?? null;
        const startAxis = pointerAxis(e);
        setDraft({ edge, value, pointer: e.pointerId, startAxis, grab: valueAt(startAxis) - value, moved: false });
      },
      onPointerMove: (e: PointerEvent<HTMLDivElement>) => {
        const d = draftRef.current;
        if (d?.edge !== edge || d.pointer !== e.pointerId) return;
        const axis = pointerAxis(e);
        if (!d.moved && Math.abs(axis - d.startAxis) < TAP_SLOP) return;
        const next = clampEdge(edge, valueAt(axis) - d.grab);
        if (!d.moved || next !== d.value) onPreview?.(next);
        setDraft({ ...d, moved: true, value: next });
      },
      onPointerUp: (e: PointerEvent<HTMLDivElement>) => {
        const d = draftRef.current;
        if (d?.edge !== edge || d.pointer !== e.pointerId) return;
        setDraft(null);
        if (d.moved) onPreview?.(null);
        if (!d.moved) onMark?.(edge);
        else if (d.value !== (edge === 'a' ? a : b)) commit(edge, d.value);
      },
      onPointerCancel: cancel,
      onLostPointerCapture: cancel,
      onKeyDown: (e: KeyboardEvent<HTMLDivElement>) => {
        if (e.key === 'Enter' && usable && onMark) {
          e.preventDefault();
          onMark(edge);
          return;
        }
        const by = keyStep(e.key);
        if (!by || !usable) return;
        e.preventDefault();
        // Up and Down are the speed everywhere else on the screen.
        e.stopPropagation();
        const move = by * step * (e.shiftKey ? 4 : 1);
        if (e.ctrlKey && a !== null && b !== null) {
          const shift = Math.max(-a, Math.min(length - b, move));
          if (shift) onChange(a + shift, b + shift);
        } else commit(edge, clampEdge(edge, value + move));
      },
    } as const;
  };

  const wave = useMemo(() => {
    if (!levels || levels.length === 0) return null;
    const n = levels.length;
    // Mirrored filled envelope contour + thin spiky inner bars, all derived strictly from levels.
    const heights = levels.map((v) => Math.max(2, Math.min(1, v) * 90));
    const top = heights.map((h, i) => `L${(i + 0.5).toFixed(2)} ${(50 - h / 2).toFixed(2)}`).join('');
    const bottom = heights
      .map((h, i) => `L${(i + 0.5).toFixed(2)} ${(50 + h / 2).toFixed(2)}`)
      .reverse()
      .join('');
    const contour = `M0 50${top}L${n} 50${bottom}Z`;
    const bars = heights
      .map((h, i) => `M${(i + 0.28).toFixed(2)} ${(50 - h / 2).toFixed(2)}h.44v${h.toFixed(2)}h-.44z`)
      .join('');
    return (
      <svg viewBox={`0 0 ${n} 100`} preserveAspectRatio="none" aria-hidden="true" focusable="false">
        <path className="loop-wave-fill" d={contour} />
        <path className="loop-wave-bars" d={bars} />
      </svg>
    );
  }, [levels]);

  const inset = `inset(0 ${100 - pct(end)}% 0 ${pct(start)}%)`;

  return (
    <div className="loop-track" data-loop={loopOn} data-dragging={draft !== null} data-scrubbing={scrub !== null}>
      <div
        className="loop-rail"
        ref={rail}
        data-seekable={usable && !!onSeek}
        data-moving={carrying}
        onPointerDown={(e) => {
          if (!usable || !onSeek || e.button > 0 || press.current || draftRef.current) return;
          e.currentTarget.setPointerCapture?.(e.pointerId);
          held.current = rail.current?.getBoundingClientRect() ?? null;
          const p: Press = { id: e.pointerId, startAxis: pointerAxis(e), mode: 'tap', offset: 0 };
          press.current = p;
          const at = valueAt(p.startAxis);
          if (a !== null && b !== null && at >= a && at <= b) {
            p.hold = window.setTimeout(() => {
              p.mode = 'move';
              setCarrying(true);
            }, HOLD_MS);
          }
        }}
        onPointerMove={(e) => {
          const p = press.current;
          if (!p || p.id !== e.pointerId) return;
          const axis = pointerAxis(e);
          if (p.mode === 'tap') {
            if (Math.abs(axis - p.startAxis) < TAP_SLOP) return;
            window.clearTimeout(p.hold);
            p.mode = 'scrub';
          }
          if (p.mode === 'scrub') {
            const time = timeAt(axis);
            setScrub(time);
            onPreview?.(time);
            return;
          }
          if (a === null || b === null) return;
          const delta = Math.round((valueAt(axis) - valueAt(p.startAxis)) / step) * step;
          p.offset = Math.max(-a, Math.min(length - b, delta));
          setOffset(p.offset);
        }}
        onPointerUp={(e) => finishPress(e)}
        onPointerCancel={(e) => finishPress(e, true)}
        onLostPointerCapture={(e) => finishPress(e, true)}
      >
        <div className="loop-wave">{wave}</div>
        <div className="loop-wave loop-wave-in" style={{ clipPath: inset }}>
          {wave}
        </div>
        {marks.map((m) => (
          <span key={m} className="loop-mark" style={{ left: `${pct(m)}%` }} aria-hidden="true" />
        ))}
        <div
          className="loop-playhead"
          style={{ transform: `translateX(${pct(scrub ?? (onPreview && draft?.moved ? draft.value : position))}%)` }}
          {...(onSeek
            ? {
                role: 'slider',
                tabIndex: usable ? 0 : -1,
                'aria-label': 'Position',
                'aria-valuemin': 0,
                'aria-valuemax': length,
                'aria-valuenow': Math.round(position),
                'aria-valuetext': describe('a', position),
                'aria-disabled': !usable,
                onKeyDown: (e: KeyboardEvent<HTMLDivElement>) => {
                  const by = keyStep(e.key);
                  if (!by || !usable) return;
                  e.preventDefault();
                  e.stopPropagation();
                  onSeek(Math.max(0, Math.min(length, position + by * SEEK_STEP * (e.shiftKey ? 4 : 1))));
                },
              }
            : { 'aria-hidden': true })}
        />
        <div className="loop-bracket" data-edge="a" style={{ left: `${pct(start)}%` }} {...handle('a')}>
          <span aria-hidden="true">A</span>
        </div>
        <div className="loop-bracket" data-edge="b" style={{ left: `${pct(end)}%` }} {...handle('b')}>
          <span aria-hidden="true">B</span>
        </div>
        {/* Last, so that no bracket or playhead runs through the digits. */}
        {time && <span className="loop-time" aria-hidden="true">{time}</span>}
      </div>
    </div>
  );
}
