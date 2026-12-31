import { useEffect, useRef, useState } from 'react';
import type { DrumSheet } from '@tempodojo/core-drumsheet';
import type { SheetColors, SheetView } from '@tempodojo/notation';
import type { SheetTools } from '../stem/useDrumSheet';
import { scoreLayout } from './score-layout';
import type { SwellFocus } from './LouderSofter';
import { SheetCorrect, type Correction } from './SheetCorrect';
import type { PlayerFactories } from './types';
import './sheet-stage.css';

interface ScoreProps {
  create: NonNullable<PlayerFactories['sheet']>;
  turned: boolean;
  sectionAt: (t: number) => string | undefined;
  playing: boolean;
  /** All times here, including the loop and taps, are in the split. */
  time: () => number;
  loop: { a: number; b: number } | null;
  onTap: (t: number) => void;
  editing: Correction | null;
  onReady: (ready: boolean) => void;
}

interface SheetStageProps extends ScoreProps {
  tools: SheetTools;
  anyway: boolean;
  count: number | null;
  onShow: () => void;
  onVideo: () => void;
  onEdit: (next: Correction | null) => void;
}

function sheetColors(): SheetColors {
  const style = getComputedStyle(document.documentElement);
  const read = (name: string) => style.getPropertyValue(name).trim();
  const note = read('--fg');
  const lime = read('--lime');
  return {
    note,
    grey: read('--fg-dim'),
    staffLine: read('--staff-line'),
    barLine: note,
    barNumber: note,
    cursor: read('--amber'),
    playingBar: `color-mix(in srgb, ${lime} 15%, transparent)`,
    loop: `color-mix(in srgb, ${lime} 8%, transparent)`,
    frame: lime,
  };
}

function Score({ create, sheet, turned, sectionAt, playing, time, loop, onTap, onFailure, editing, onReady, swell }: ScoreProps & {
  swell: SwellFocus | null;
  sheet: DrumSheet;
  onFailure: () => void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const latest = useRef({ time, sectionAt, onTap, onFailure });
  latest.current = { time, sectionAt, onTap, onFailure };
  const [view, setView] = useState<SheetView | null>(null);
  const [bar, setBar] = useState(0);
  const [section, setSection] = useState<string>();

  useEffect(() => {
    const el = surfaceRef.current;
    if (!turned || !el) return;
    // alphaTab subtracts the surface's top left from the mouse position. Undo the
    // shell's clockwise turn for a completed tap, using the scrolled surface bounds.
    let forwarding = false;
    const blockPress = (event: MouseEvent) => {
      if (!forwarding) event.stopPropagation();
    };
    const tap = (event: MouseEvent) => {
      const surface = el.querySelector('.at-surface');
      if (!surface || !(event.target instanceof Node) || !surface.contains(event.target)) return;
      const rect = surface.getBoundingClientRect();
      const point = {
        clientX: rect.left + event.clientY - rect.top,
        clientY: rect.top + rect.right - event.clientX,
        bubbles: true,
      };
      forwarding = true;
      surface.dispatchEvent(new MouseEvent('mousedown', { ...point, buttons: 1 }));
      surface.dispatchEvent(new MouseEvent('mouseup', point));
      forwarding = false;
    };
    el.addEventListener('mousedown', blockPress, true);
    el.addEventListener('click', tap);
    return () => {
      el.removeEventListener('mousedown', blockPress, true);
      el.removeEventListener('click', tap);
    };
  }, [turned]);

  useEffect(() => {
    const scroll = scrollRef.current;
    const surface = surfaceRef.current;
    if (!scroll || !surface) return;
    // A late alphaTab import clears its entire host on destroy. Give each mount
    // its own host so it cannot erase a newer view (including Strict Mode).
    const el = document.createElement('div');
    surface.append(el);
    let closed = false;
    let created: SheetView | undefined;
    let resize: ResizeObserver | undefined;
    let offTap: (() => void) | undefined;
    const layout = () => {
      const { clientWidth: width, clientHeight: height } = scroll;
      // Fit the single bar (including its frame) in the 104px minimum on short phones.
      if (scroll.closest('[aria-modal]') && height > 0 && height < 140) {
        const margin = scroll.parentElement?.querySelector('.swell-open, .louder-softer') ? 24 : 10;
        return { barsPerRow: 1, scale: (height - margin) / 92 };
      }
      const size = scoreLayout(width, height);
      // Dense sixteenths otherwise push a second bar out even on a sideways phone.
      return size.scale === 1.4 ? { ...size, barsPerRow: width < 600 ? 1 : 2 } : size;
    };
    void create(el, {
      ...layout(),
      scrollElement: scroll,
      fontDirectory: new URL('/font/', window.location.href).href,
      colors: sheetColors(),
    }).then((next) => {
      if (closed) {
        next.destroy();
        return;
      }
      created = next;
      offTap = next.onTap((t) => latest.current.onTap(t));
      if (typeof ResizeObserver !== 'undefined') {
        resize = new ResizeObserver(() => {
          if (scroll.clientWidth > 0) next.setLayout(layout());
        });
        resize.observe(scroll);
      }
      setView(next);
    }).catch(() => {
      if (!closed) latest.current.onFailure();
    });
    return () => {
      closed = true;
      resize?.disconnect();
      offTap?.();
      created?.destroy();
      el.remove();
    };
  }, [create]);

  useEffect(() => {
    view?.show(sheet);
  }, [view, sheet]);

  useEffect(() => {
    if (!view) return;
    onReady(true);
    return () => onReady(false);
  }, [view, onReady]);

  const selectedBar = editing?.bar;
  const selectedBeat = editing?.beat;
  useEffect(() => {
    const scroll = scrollRef.current;
    if (scroll && selectedBar !== undefined) scroll.scrollTop = 0;
    view?.setBar(selectedBar === undefined || selectedBeat === undefined ? null : { bar: selectedBar, beat: selectedBeat });
  }, [view, selectedBar, selectedBeat]);

  useEffect(() => {
    view?.setSwell?.(swell);
  }, [view, swell]);

  const a = loop?.a;
  const b = loop?.b;
  useEffect(() => {
    view?.setLoop(a !== undefined && b !== undefined ? { a, b } : null);
  }, [view, a, b]);

  useEffect(() => {
    if (!view || (editing && !editing.hearing)) return;
    let frame: number;
    let last = -Infinity;
    let index = -1;
    const follow = (now: number) => {
      // The split owns the clock, including jumps, changes of speed and returns to A.
      // Every second frame on most screens, so that the line keeps up with the sound.
      if (now - last >= 30) {
        last = now;
        const t = latest.current.time();
        view.follow(t, playing || Boolean(editing));
        if (!editing) {
          setSection(latest.current.sectionAt(t));
          const current = sheet.bars[index];
          if (!current || t < current.from || t >= current.to) {
            const next = sheet.bars.findIndex((item) => item.to > t);
            index = next < 0 ? sheet.bars.length - 1 : next;
            setBar(index);
          }
        }
      }
      frame = requestAnimationFrame(follow);
    };
    frame = requestAnimationFrame(follow);
    return () => cancelAnimationFrame(frame);
  }, [view, sheet, playing, editing]);

  return (
    <>
      <p className="sheet-position">
        <strong>Bar {sheet.bars[bar]?.number}</strong>
        {section && <span> · {section}</span>}
      </p>
      <div ref={scrollRef} className="gp-score" role="region" aria-label="Drum sheet" tabIndex={editing ? -1 : 0}>
        <div ref={surfaceRef} className="gp-score-surface" />
        {!view && <p className="sheet-loading" role="status">Loading the sheet…</p>}
      </div>
    </>
  );
}

export function SheetStage({ tools, anyway, onVideo, onShow, count, onEdit, ...score }: SheetStageProps) {
  const [swell, setSwell] = useState<SwellFocus | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  const { state, doubt, sheet, look } = tools;

  useEffect(() => {
    if (state !== 'waiting') return;
    look();
    const timer = window.setInterval(look, 30_000);
    return () => window.clearInterval(timer);
  }, [state, look]);

  useEffect(() => {
    // Colours belong to the view for its lifetime. A new theme needs a fresh view.
    const refresh = () => setAttempt((n) => n + 1);
    const scheme = window.matchMedia?.('(prefers-color-scheme: dark)');
    scheme?.addEventListener('change', refresh);
    const observer = new MutationObserver(refresh);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => {
      observer.disconnect();
      scheme?.removeEventListener('change', refresh);
    };
  }, []);

  const retry = () => {
    setFailed(false);
    setAttempt((n) => n + 1);
  };
  const doubtful = state === 'doubtful' && !anyway;
  const ready = sheet && !doubtful && !failed;
  const { editing } = score;
  return (
    <div
      className="sheet-stage"
      data-hearing={editing?.hearing ?? undefined}
      role={editing ? 'dialog' : undefined}
      aria-modal={editing ? true : undefined}
      aria-label={editing ? 'Correct drum sheet' : undefined}
    >
      {ready ? (
        <>
          <Score key={attempt} swell={swell} {...score} sheet={sheet} onFailure={() => setFailed(true)} />
          {editing && <SheetCorrect onSwell={setSwell} time={score.time} sheet={sheet} tools={tools} at={editing} onChange={onEdit} />}
        </>
      ) : (
        <div className="sheet-message">
          <div role="status">
            {failed ? (
              <h2>The sheet could not be loaded.</h2>
            ) : state === 'waiting' ? (
              <>
                <h2>The drum sheet isn&apos;t written yet.</h2>
                <p>STEM does that when the PC has nothing else to do. It appears here by itself.</p>
              </>
            ) : doubtful ? (
              doubt === 'bars' ? (
                <h2>STEM can&apos;t find steady bars in this song.</h2>
              ) : (
                <>
                  <h2>No drum sheet for this song.</h2>
                  <p>Most of the drums are too soft or unclear for STEM: brushes, hand drums, or none at all.</p>
                </>
              )
            ) : (
              <h2>STEM couldn&apos;t write this drum sheet.</h2>
            )}
          </div>
          <div className="sheet-actions">
            {failed && <button type="button" onClick={retry}>Try again</button>}
            <button type="button" onClick={onVideo}>Back to the video</button>
            {doubtful && <button type="button" onClick={onShow}>Show it anyway</button>}
          </div>
        </div>
      )}
      {count !== null && <p className="stage-count" aria-hidden="true">{count}</p>}
    </div>
  );
}
