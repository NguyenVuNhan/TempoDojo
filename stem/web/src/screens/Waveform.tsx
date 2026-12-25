import { useEffect, useRef, type PointerEvent } from 'react';
import { PEAKS_PER_SECOND, type Beat, type Range } from '../types';
import { useWheel } from './useWheel';
import { NARROWEST, pan, type View } from './view';

const BAR = 4;
const GRAB_MOUSE_PX = 14;
const GRAB_TOUCH_PX = 22;

type Draw = (g: CanvasRenderingContext2D, width: number, height: number, color: (name: string) => string) => void;

/** A canvas that redraws whenever it is resized or `draw` changes what it shows. */
function Canvas({ draw }: { draw: Draw }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const latest = useRef(draw);
  latest.current = draw;

  const paint = () => {
    const canvas = ref.current;
    const g = canvas?.getContext('2d');
    if (!canvas || !g || !canvas.clientWidth) return;
    const ratio = window.devicePixelRatio || 1;
    canvas.width = canvas.clientWidth * ratio;
    canvas.height = canvas.clientHeight * ratio;
    g.scale(ratio, ratio);
    const style = getComputedStyle(canvas);
    latest.current(g, canvas.clientWidth, canvas.clientHeight, (name) => style.getPropertyValue(name));
  };

  useEffect(paint);
  useEffect(() => {
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(paint);
    observer.observe(ref.current!);
    return () => observer.disconnect();
  }, []);

  return <canvas ref={ref} />;
}

function drawBars(peaks: ArrayLike<number>, view: View, colorName: string): Draw {
  return (g, width, height, color) => {
    g.fillStyle = color(colorName);
    const perPixel = ((view.b - view.a) * PEAKS_PER_SECOND) / width;
    for (let x = 0; x < width; x += BAR) {
      const from = Math.floor(view.a * PEAKS_PER_SECOND + x * perPixel);
      const to = Math.max(from + 1, Math.floor(view.a * PEAKS_PER_SECOND + (x + BAR) * perPixel));
      let peak = 0;
      for (let i = from; i < to && i < peaks.length; i++) peak = Math.max(peak, peaks[i]);
      const h = Math.max(1.5, (peak / 99) * (height - 12));
      g.fillRect(x, (height - h) / 2, BAR - 1.5, h);
    }
  };
}

type WaveformProps = {
  label: string;
  peaks: ArrayLike<number>;
  view: View;
  /** Shown darker, for parts that aren't heard. */
  dim?: boolean;
};

export function Waveform({ label, peaks, view, dim }: WaveformProps) {
  return (
    <div className="lane" role="img" aria-label={label}>
      <Canvas draw={drawBars(peaks, view, dim ? '--wave-off' : '--wave')} />
    </div>
  );
}

const percent = (t: number, view: View) => ((t - view.a) / (view.b - view.a)) * 100;

type OverlayProps = {
  view: View;
  loop: (Range & { on: boolean }) | null;
  /** Read on every animation frame. */
  position: () => number;
  /** Told the position on every frame, so the view can follow it. */
  onFrame?: (t: number) => void;
};

/** The loop and the playhead, drawn over one or more lanes. */
export function LoopOverlay({ view, loop, position, onFrame }: OverlayProps) {
  const head = useRef<HTMLDivElement>(null);
  const latest = useRef({ view, position, onFrame });
  latest.current = { view, position, onFrame };

  useEffect(() => {
    let frame = 0;
    const tick = () => {
      const now = latest.current;
      const t = now.position();
      // The element is as wide as the lanes, so a percentage moves its left edge to the right place.
      if (head.current) head.current.style.transform = `translateX(${percent(t, now.view)}%)`;
      now.onFrame?.(t);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, []);

  return (
    <div className="overlay" aria-hidden="true">
      {loop && (
        <div className={loop.on ? 'loop' : 'loop off'} style={{ left: `${percent(loop.a, view)}%`, width: `${percent(loop.b, view) - percent(loop.a, view)}%` }} />
      )}
      <div className="playhead" ref={head} />
    </div>
  );
}

type OverviewProps = { peaks: ArrayLike<number>; view: View; duration: number; loop: Range | null; onView: (view: View) => void };

/** The whole song in a thin strip. Dragging the middle moves the view; dragging an edge zooms it. */
export function Overview({ peaks, view, duration, loop, onView }: OverviewProps) {
  const whole = { a: 0, b: duration };
  const strip = useRef<HTMLDivElement>(null);
  useWheel(strip, view, duration, onView, true);
  const drag = useRef<{ pointerId: number; mode: 'move' | 'a' | 'b'; view: View } | null>(null);
  const box = (r: Range) => ({ left: `${percent(r.a, whole)}%`, width: `${percent(r.b, whole) - percent(r.a, whole)}%` });

  const down = (event: PointerEvent) => {
    event.currentTarget.setPointerCapture?.(event.pointerId);
    const rect = event.currentTarget.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const left = (view.a / duration) * rect.width;
    const right = (view.b / duration) * rect.width;
    // Always leaves the middle of a narrow window to move it by.
    const reach = event.pointerType === 'touch' ? GRAB_TOUCH_PX : GRAB_MOUSE_PX;
    // At the side of the strip only the inner half can be touched, so it is wider there.
    const inside = (toSide: number) => Math.min(reach + Math.max(0, reach - toSide), (right - left) / 3);
    const onLeft = x >= left - reach && x <= left + inside(left);
    const onRight = x >= right - inside(rect.width - right) && x <= right + reach;
    if (onLeft || onRight) {
      drag.current = { pointerId: event.pointerId, mode: onLeft ? 'a' : 'b', view };
    } else {
      drag.current = { pointerId: event.pointerId, mode: 'move', view };
      onView(pan(view, (x / rect.width) * duration, duration));
    }
  };

  const move = (event: PointerEvent) => {
    if (!drag.current || drag.current.pointerId !== event.pointerId) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const t = ((event.clientX - rect.left) / rect.width) * duration;
    const start = drag.current.view;
    const minSpan = Math.min(duration, NARROWEST);
    if (drag.current.mode === 'move') {
      onView(pan(start, t, duration));
    } else if (drag.current.mode === 'a') {
      onView({ a: Math.max(0, Math.min(start.b - minSpan, t)), b: start.b });
    } else {
      onView({ a: start.a, b: Math.min(duration, Math.max(start.a + minSpan, t)) });
    }
  };

  const end = (event: PointerEvent) => {
    if (drag.current?.pointerId === event.pointerId) drag.current = null;
  };

  return (
    <div
      ref={strip}
      className="overview"
      role="group"
      aria-label="Position in the song"
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={end}
      onPointerCancel={end}
    >
      <Canvas draw={drawBars(peaks, whole, '--wave-off')} />
      {loop && <div className="loop" style={box(loop)} />}
      <div className="window" style={box(view)} />
    </div>
  );
}

/** One tick per click, taller on bar starts. */
export function BeatRow({ beats, view, on }: { beats: Beat[]; view: View; on: boolean }) {
  return (
    <div className="lane beats">
      <Canvas
        draw={(g, width, height, color) => {
          g.fillStyle = color(on ? '--accent' : '--wave-off');
          for (const beat of beats) {
            if (beat.t < view.a || beat.t > view.b) continue;
            const inset = beat.down ? 6 : 13;
            g.fillRect((percent(beat.t, view) / 100) * width, inset, 1.5, height - inset * 2);
          }
        }}
      />
    </div>
  );
}

type RulerProps = {
  view: View;
  position: () => number;
  duration: number;
  onScrub: (t: number, done: boolean) => void;
  onView: (view: View) => void;
};

/** Times along the top. */
export function Ruler({ view, position, duration, onScrub, onView }: RulerProps) {
  const lane = useRef<HTMLDivElement>(null);
  useWheel(lane, view, duration, onView);
  const head = useRef<HTMLDivElement>(null);
  const latest = useRef({ view, position });
  latest.current = { view, position };
  const held = useRef<{ pointerId: number; t: number } | null>(null);

  useEffect(() => {
    let frame = 0;
    const tick = () => {
      const now = latest.current;
      if (head.current) head.current.style.transform = `translateX(${percent(now.position(), now.view)}%)`;
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, []);

  const scrub = (event: PointerEvent) => {
    const box = event.currentTarget.getBoundingClientRect();
    const part = Math.min(1, Math.max(0, (event.clientX - box.left) / box.width));
    const t = Math.min(duration, view.a + part * (view.b - view.a));
    held.current = { pointerId: event.pointerId, t };
    onScrub(t, false);
  };
  /** Ends where it last was: an interrupted touch no longer says where the finger is. */
  const end = (event: PointerEvent) => {
    if (held.current?.pointerId !== event.pointerId) return;
    const { t } = held.current;
    held.current = null;
    onScrub(t, true);
  };

  return (
    <div
      ref={lane}
      className="lane ruler"
      aria-hidden="true"
      onPointerDown={(event) => {
        if (event.button !== 0 || held.current) return;
        event.currentTarget.setPointerCapture?.(event.pointerId);
        scrub(event);
      }}
      onPointerMove={(event) => held.current?.pointerId === event.pointerId && scrub(event)}
      onPointerUp={end}
      onPointerCancel={end}
      onLostPointerCapture={end}
    >
      <Canvas
        draw={(g, width, _height, color) => {
          const span = view.b - view.a;
          const step = [1, 2, 5, 10, 15, 30, 60].find((s) => span / s <= width / 70) ?? 120;
          g.fillStyle = color('--dim');
          g.font = '12px "Segoe UI", system-ui, sans-serif';
          for (let t = Math.ceil(view.a / step) * step; t <= view.b; t += step) {
            g.fillText(formatTime(t), (percent(t, view) / 100) * width + 4, 21);
          }
        }}
      />
      <div className="ruler-head" ref={head} />
    </div>
  );
}

export function formatTime(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}
