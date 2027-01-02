import {
  useCallback,
  useId,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type Ref,
} from 'react';
import type { FillSection } from './FillSections';
import { dockLayout, dockPick, dockRow, type DockLayout } from './section-dock';
import { formatTime } from './section-marks';
import './section-dock.css';

const HOLD_MS = 300;
const SLOP = 8;
/** Sliding this far to the right chooses nothing; more on a wide screen. */
const AWAY = 150;
/** The size of the name on the button, where the chosen name lands. */
const NAME_PX = 20;

interface SectionDockProps {
  rows: FillSection[];
  now: FillSection | undefined;
  turned: boolean;
  onOpen: (open: boolean) => void;
  /** The section under the finger, for the light on the bar. */
  onPick: (row: FillSection | null) => void;
  onChoose: (row: FillSection) => void;
  /** A short tap, Enter or Space. */
  onList: (byKeyboard: boolean) => void;
  /** True while the list is open. */
  listOpen?: boolean;
  /** The name button. */
  ref?: Ref<HTMLButtonElement>;
}

interface Point {
  x: number;
  y: number;
}

interface Hold {
  id: number;
  /** Where the finger went down. */
  p: Point;
  timer: number;
  open?: boolean;
  /** It moved before the names came out. */
  dead?: boolean;
}

/** What the loop reads and writes while the names are out. None of it is React state. */
interface Run {
  rows: FillSection[];
  els: HTMLElement[];
  layout: DockLayout;
  mid: number;
  left: number;
  width: number;
  start: Point;
  finger: number;
  focus: number;
  want: number;
  amp: number;
  open: number;
  phase: 'slide' | 'land';
  now: number;
  land: number;
  pick: number;
  off: boolean;
  armed: boolean;
  last: number;
  frame: number;
}

const calm = () =>
  window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
const clamp = (value: number, low: number, high: number) =>
  Math.min(high, Math.max(low, value));

/** The name of the section on the video; held, all names unfold out of it and one is chosen by sliding. */
export function SectionDock(props: SectionDockProps) {
  const { now, turned, listOpen = false, ref } = props;
  const [held, setHeld] = useState<{
    rows: FillSection[];
    now: number;
    start: Point;
  } | null>(null);
  const label = useRef<HTMLSpanElement>(null);
  const nowId = useId();
  const overlay = useRef<HTMLDivElement>(null);
  const run = useRef<Run | null>(null);
  const hold = useRef<Hold | null>(null);
  // Includes the time between the timer firing and React mounting the names.
  const opened = useRef(false);
  /** When the last hold ended, so that its click opens no list. */
  const spent = useRef(-1e9);
  const latest = useRef(props);
  latest.current = props;

  // The fullscreen of an upright phone is turned a quarter clockwise, so its own x runs down the glass.
  const at = (e: ReactPointerEvent): Point =>
    latest.current.turned
      ? { x: e.clientY, y: window.innerWidth - e.clientX }
      : { x: e.clientX, y: e.clientY };

  const pick = (r: Run, index: number, buzz = true) => {
    if (index === r.pick) return;
    delete r.els[r.pick]?.dataset.on;
    r.pick = index;
    if (index >= 0) {
      r.els[index].dataset.on = 'true';
      if (buzz) navigator.vibrate?.(6);
    }
    latest.current.onPick(r.rows[index] ?? null);
  };

  const setOff = useCallback((r: Run, off: boolean) => {
    r.off = off;
    if (off) overlay.current?.setAttribute('data-off', 'true');
    else overlay.current?.removeAttribute('data-off');
  }, []);

  const letGo = useCallback(
    (cancel: boolean) => {
      const r = run.current;
      if (!r || r.phase !== 'slide') return;
      const chosen = cancel || !r.armed ? -1 : r.pick;
      r.phase = 'land';
      r.land = chosen >= 0 ? chosen : r.now;
      setOff(r, false);
      for (const el of r.els)
        (el.lastElementChild as HTMLElement).style.opacity = '0';
      if (chosen >= 0) latest.current.onChoose(r.rows[chosen]);
    },
    [setOff],
  );

  const dropHold = () => {
    window.clearTimeout(hold.current?.timer);
    hold.current = null;
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.button || hold.current || opened.current) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    const p = at(e);
    const timer = window.setTimeout(() => {
      const h = hold.current;
      const all = latest.current.rows;
      if (!h || all.length === 0) return;
      h.open = true;
      opened.current = true;
      setHeld({
        rows: all,
        now: all.findIndex((row) => row.id === latest.current.now?.id),
        start: h.p,
      });
      navigator.vibrate?.(12);
      latest.current.onOpen(true);
    }, HOLD_MS);
    hold.current = { id: e.pointerId, p, timer };
  };

  const onPointerMove = (e: ReactPointerEvent) => {
    const h = hold.current;
    if (!h || h.id !== e.pointerId) return;
    const p = at(e);
    if (!h.open) {
      if (Math.hypot(p.x - h.p.x, p.y - h.p.y) > SLOP) {
        window.clearTimeout(h.timer);
        h.dead = true;
      }
      return;
    }
    const r = run.current;
    if (!r || r.phase !== 'slide') return;
    r.finger = p.x;
    if (
      !r.armed &&
      Math.abs(p.y - r.start.y) < SLOP &&
      Math.abs(p.x - r.start.x) < SLOP
    )
      return;
    r.armed = true;
    const off = p.x > r.start.x + Math.max(AWAY, r.width * 0.22);
    if (off !== r.off) setOff(r, off);
    if (off) return pick(r, -1);
    const index = dockPick(r.layout, p.y, r.rows.length);
    const yOf = (i: number) => dockRow(r.layout, i, 0, 0).y;
    r.want = calm() ? yOf(index) : clamp(p.y, yOf(0), yOf(r.rows.length - 1));
    pick(r, index);
  };

  const onPointerEnd = (e: ReactPointerEvent) => {
    const h = hold.current;
    if (!h || h.id !== e.pointerId) return;
    dropHold();
    if (h.open) letGo(e.type !== 'pointerup');
    spent.current = h.open || h.dead ? performance.now() : -1e9;
  };

  const onKeyDown = (e: ReactKeyboardEvent) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    // No click follows, and Space doesn't also play or stop.
    e.preventDefault();
    e.stopPropagation();
    latest.current.onList(true);
  };

  useLayoutEffect(() => {
    const box = overlay.current;
    if (!held || !box) return;
    const safe = (side: string) =>
      box.querySelector<HTMLElement>(`[data-safe="${side}"]`)?.offsetHeight ??
      0;
    const { turned } = latest.current;
    const height = turned ? window.innerWidth : window.innerHeight;
    const layout = dockLayout(
      height,
      safe('top'),
      safe('bottom'),
      held.rows.length,
    );
    const els = [...box.querySelectorAll<HTMLElement>('.fill-dock-row')];
    for (const el of els) el.style.fontSize = `${layout.font}px`;
    // Measure the label once in the rotated stage's axes.
    const text = label.current;
    const rect = text?.getBoundingClientRect();
    const style = text && getComputedStyle(text);
    const nameScale =
      (parseFloat(style?.fontSize ?? '') || NAME_PX) / layout.font;
    const nameLeft = rect ? (turned ? rect.top : rect.left) : 0;
    // The names unfold from the button in the bottom row.
    const nameMid = rect?.height
      ? turned
        ? window.innerWidth - (rect.left + rect.right) / 2
        : (rect.top + rect.bottom) / 2
      : height / 2;
    const nameWidth = text?.offsetWidth ?? 0;
    const focus = dockRow(layout, Math.max(held.now, 0), 0, 0).y;
    const r: Run = {
      rows: held.rows,
      els,
      layout,
      mid: nameMid,
      left: 30 + safe('left'),
      width: turned ? window.innerHeight : window.innerWidth,
      start: held.start,
      finger: held.start.x,
      focus,
      want: focus,
      amp: 0,
      open: 0,
      phase: 'slide',
      now: held.now,
      land: held.now,
      pick: -1,
      off: false,
      armed: false,
      last: 0,
      frame: 0,
    };
    run.current = r;
    if (hold.current?.open) pick(r, held.now, false);
    else letGo(true);

    let landingX: number | undefined;
    const draw = (time: number) => {
      const dt = r.last ? Math.min(50, time - r.last) : 16;
      r.last = time;
      const still = calm();
      const go = (from: number, to: number, tau: number) =>
        still ? to : from + (to - from) * (1 - Math.exp(-dt / tau));
      const sliding = r.phase === 'slide';
      r.focus = go(r.focus, r.want, 32);
      r.amp = go(r.amp, sliding && !r.off ? 1 : 0, r.off ? 60 : 70);
      r.open = go(r.open, sliding ? 1 : 0, sliding ? 60 : 55);
      const bulge = clamp(r.finger + 34 - r.left, 40, 110);
      const e = r.open;
      r.els.forEach((el, i) => {
        const row = dockRow(r.layout, i, r.focus, r.amp);
        const landing = !sliding && i === r.land;
        let { y, scale } = row;
        let x = r.left + bulge * row.weight;
        let opacity = r.off ? 0.4 : 0.62 + 0.38 * row.weight;
        // Out of the name when it opens; the chosen one goes back into the name when it lands.
        if (sliding || landing) y = r.mid + (y - r.mid) * e;
        if (landing) {
          if (landingX === undefined) {
            const width =
              (el.firstElementChild as HTMLElement).offsetWidth * nameScale;
            const inset =
              style?.textAlign === 'center'
                ? Math.max(0, (nameWidth - width) / 2)
                : 0;
            landingX = nameLeft + inset;
          }
          scale = nameScale + (scale - nameScale) * e;
          x = landingX + (x - landingX) * e;
          opacity = 1;
        } else opacity *= sliding ? e : e * e;
        el.style.transform = `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0) scale(${scale.toFixed(4)})`;
        el.style.opacity = opacity.toFixed(3);
      });
      const shade = box.querySelector<HTMLElement>('.fill-dock-shade');
      if (shade) shade.style.opacity = e.toFixed(3);
      if (!sliding && e < 0.02) {
        pick(r, -1);
        run.current = null;
        opened.current = false;
        setHeld(null);
        latest.current.onOpen(false);
        return;
      }
      r.frame = requestAnimationFrame(draw);
    };
    r.frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(r.frame);
    // Everything else the loop needs is read through refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [held]);

  useEffect(() => {
    const cancel = () => {
      if (!opened.current) return;
      dropHold();
      spent.current = performance.now();
      letGo(true);
    };
    const onEscape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !opened.current) return;
      // Before fullscreen hears it, or Escape would leave fullscreen too.
      e.preventDefault();
      e.stopPropagation();
      cancel();
    };
    window.addEventListener('keydown', onEscape, true);
    window.addEventListener('resize', cancel);
    return () => {
      window.removeEventListener('keydown', onEscape, true);
      window.removeEventListener('resize', cancel);
    };
  }, [letGo]);

  // Turning the phone chooses nothing.
  const wasTurned = useRef(turned);
  useEffect(() => {
    if (wasTurned.current === turned) return;
    wasTurned.current = turned;
    if (hold.current && !hold.current.open) {
      window.clearTimeout(hold.current.timer);
      hold.current.dead = true;
    }
    letGo(true);
  });

  useEffect(
    () => () => {
      dropHold();
      if (!opened.current) return;
      opened.current = false;
      run.current = null;
      latest.current.onPick(null);
      latest.current.onOpen(false);
    },
    [],
  );

  return (
    <>
      <button
        ref={ref}
        type="button"
        className="fill-now fill-dock-name"
        aria-label="All sections"
        aria-describedby={nowId}
        aria-expanded={listOpen}
        data-dock={held ? 'true' : undefined}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        onLostPointerCapture={onPointerEnd}
        onContextMenu={(e) => e.preventDefault()}
        onKeyDown={onKeyDown}
        onClick={(e) => {
          if (performance.now() - spent.current > 400)
            latest.current.onList(e.detail === 0);
        }}
      >
        <span ref={label} id={nowId}>{now?.title ?? 'Sections'}</span>
        <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
          <path d="M3 10.5l5-5 5 5" />
        </svg>
      </button>

      {held && (
        <div ref={overlay} className="fill-dock" aria-hidden="true">
          {['top', 'bottom', 'left'].map((side) => (
            <i
              key={side}
              data-safe={side}
              style={{ height: `var(--fill-safe-${side})` }}
            />
          ))}
          <div className="fill-dock-shade" />
          <div className="fill-dock-off">Let go: nothing changes</div>
          {held.rows.map((row, i) => (
            <div
              key={row.id}
              className="fill-dock-row"
              data-now={i === held.now ? 'true' : undefined}
            >
              <span>{row.title}</span>
              <time>{formatTime(row.start)}</time>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
