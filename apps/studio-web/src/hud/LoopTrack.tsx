import { useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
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
  onSeek?: (time: number) => void;
  onPreview?: (time: number | null) => void;
  /** A tap (or Enter) on a bracket, without a drag: put that edge where the song is now. */
  onMark?: (edge: 'a' | 'b') => void;
}

type Edge = 'a' | 'b';

interface Draft {
  edge: Edge;
  value: number;
  pointer: number;
  startX: number;
  /** Past the slop: until then the press may still be a tap. */
  moved: boolean;
}

/** A finger rolls this far on a tap. */
const TAP_SLOP = 6;

/** The song from end to end with a playhead and draggable [A — B] brackets. */
export function LoopTrack({ length, a, b, loopOn, position, step, minGap, levels, marks, describe, onChange, onMark, onSeek, onPreview }: LoopTrackProps) {
  const rail = useRef<HTMLDivElement>(null);
  const press = useRef<{ id: number; x: number; time: number; moved: boolean; offset: number } | null>(null);
  const [offset, setOffset] = useState(0);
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
  const pct = (v: number) => (usable ? Math.min(100, Math.max(0, (v / length) * 100)) : 0);

  const clampEdge = (edge: Edge, raw: number) => {
    const snapped = Math.round(raw / step) * step;
    return edge === 'a' ? Math.max(0, Math.min(end - minGap, snapped)) : Math.min(length, Math.max(start + minGap, snapped));
  };

  const valueAt = (clientX: number) => {
    const box = rail.current?.getBoundingClientRect();
    return box && box.width > 0 ? ((clientX - box.left) / box.width) * length : 0;
  };

  const commit = (edge: Edge, value: number) => onChange(edge === 'a' ? value : start, edge === 'b' ? value : end);

  const finishPress = (e: PointerEvent<HTMLDivElement>, cancel = false) => {
    const p = press.current;
    if (!p || p.id !== e.pointerId) return;
    press.current = null;
    setOffset(0);
    if (cancel) return;
    if (!p.moved) onSeek?.(Math.max(0, Math.min(length, valueAt(e.clientX))));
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
      'aria-valuemin': 0,
      'aria-valuemax': length,
      'aria-valuenow': value,
      'aria-valuetext': describe(edge, value),
      'aria-disabled': !usable,
      onPointerDown: (e: PointerEvent<HTMLDivElement>) => {
        e.stopPropagation();
        if (!usable || e.button > 0 || press.current || draftRef.current) return;
        e.currentTarget.setPointerCapture?.(e.pointerId);
        setDraft({ edge, value, pointer: e.pointerId, startX: e.clientX, moved: false });
      },
      onPointerMove: (e: PointerEvent<HTMLDivElement>) => {
        const d = draftRef.current;
        if (d?.edge !== edge || d.pointer !== e.pointerId) return;
        if (!d.moved && Math.abs(e.clientX - d.startX) < TAP_SLOP) return;
        const next = clampEdge(edge, valueAt(e.clientX));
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
        const dir = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
        if (!dir || !usable) return;
        e.preventDefault();
        commit(edge, clampEdge(edge, value + dir * step * (e.shiftKey ? 4 : 1)));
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
    <div className="loop-track" data-loop={loopOn} data-dragging={draft !== null}>
      <div
        className="loop-rail"
        ref={rail}
        data-seekable={usable && !!onSeek}
        data-moving={offset !== 0}
        onPointerDown={(e) => {
          if (!usable || !onSeek || e.button > 0 || press.current || draftRef.current) return;
          e.currentTarget.setPointerCapture?.(e.pointerId);
          press.current = { id: e.pointerId, x: e.clientX, time: e.timeStamp, moved: false, offset: 0 };
        }}
        onPointerMove={(e) => {
          const p = press.current;
          if (!p || p.id !== e.pointerId) return;
          if (!p.moved && Math.abs(e.clientX - p.x) < TAP_SLOP) return;
          p.moved = true;
          if (a === null || b === null || e.timeStamp - p.time < 300) return;
          const delta = Math.round((valueAt(e.clientX) - valueAt(p.x)) / step) * step;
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
        <div className="loop-playhead" style={{ transform: `translateX(${pct(onPreview && draft?.moved ? draft.value : position)}%)` }} aria-hidden="true" />
        <div className="loop-bracket" data-edge="a" style={{ left: `${pct(start)}%` }} {...handle('a')}>
          <span aria-hidden="true">A</span>
        </div>
        <div className="loop-bracket" data-edge="b" style={{ left: `${pct(end)}%` }} {...handle('b')}>
          <span aria-hidden="true">B</span>
        </div>
      </div>
    </div>
  );
}
