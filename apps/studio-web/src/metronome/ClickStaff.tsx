import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MetronomeSettings } from '@tempodojo/core-metronome';
import { clickMode, layoutBar, layoutOpenBeat, splitOpen, type Box, type ClickGeometry } from './click-layout';
import { ClickHits, type ClickHit } from './ClickHits';
import { ClickLine } from './ClickNotes';
import { clickBar, describeClickBar, type ClickBeat } from './click-notation';
import '../ladder/staff/staff.css';
import './click-staff.css';

const LINE_SPACING = 8;

interface View {
  box: Box;
  /** The box with no beat open. Opening one can make the staff taller, which must not change how it is tapped. */
  closedBox: Box;
  open: number | null;
  /** The meter and subdivision the open beat belongs to. */
  bar: string;
}

const noteLabel = (beat: number, sub: number, count: number, level: string) =>
  count === 1 ? `Beat ${beat + 1}: ${level}` : `Beat ${beat + 1}, note ${sub + 1}: ${level}`;

/** One target per note; the first and last of a beat also take its padding, so there are no dead gaps. */
function noteHits(beat: ClickBeat, index: number, left: number, top: number, g: ClickGeometry, onPress: (sub: number) => void): ClickHit[] {
  const count = beat.notes.length;
  return beat.notes.map((level, sub) => {
    const from = sub === 0 ? 0 : g.beatPad + sub * g.slot;
    const to = sub === count - 1 ? g.beatWidth : g.beatPad + (sub + 1) * g.slot;
    return {
      key: `${index}-${sub}`,
      label: noteLabel(index, sub, count, level),
      left: (left + from) * g.scale,
      top: top * g.scale,
      width: (to - from) * g.scale,
      height: g.height * g.scale,
      onPress: () => onPress(sub),
    };
  });
}

/**
 * The bar the metronome is playing, broken between beats into the lines that draw it largest. Tapping a note steps its
 * loudness. When the notes are too small for a finger, tapping a beat opens it large, with its notes to tap.
 */
export function ClickStaff({
  settings,
  livePulse,
  silent = false,
  onCycle,
}: {
  settings: MetronomeSettings;
  livePulse: number | null;
  /** The gap trainer has silenced this bar. */
  silent?: boolean;
  onCycle: (beat: number, sub: number) => void;
}) {
  const { meter, subdivision, subdivisionLevel, between, accents } = settings;
  const barKey = `${meter.beatsPerBar}/${meter.denominator} ${meter.beatUnit} ${subdivision}`;
  const [view, setView] = useState<View>(() => {
    const none = { width: 0, height: 0 };
    return { box: none, closedBox: none, open: null, bar: barKey };
  });
  const [tabStop, setTabStop] = useState('');
  const [openTabStop, setOpenTabStop] = useState('');
  const rootRef = useRef<HTMLDivElement | null>(null);

  // Another bar arrived, from the sheet or a preset: the open beat may not exist in it.
  if (view.bar !== barKey) setView({ ...view, bar: barKey, open: null, closedBox: view.box });

  useEffect(() => {
    const el = rootRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([{ contentRect }]) => {
      const box = { width: contentRect.width, height: contentRect.height };
      setView((v) => {
        const turned = Math.abs(box.width - v.box.width) > 1;
        const open = turned ? null : v.open;
        return { ...v, box, open, closedBox: open === null ? box : v.closedBox };
      });
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const bar = useMemo(
    () => clickBar({ meter, subdivision, subdivisionLevel, between, accents }),
    [meter, subdivision, subdivisionLevel, between, accents],
  );
  const toggle = useCallback((beat: number) => setView((v) => ({ ...v, open: v.open === beat ? null : beat })), []);

  const shape = { beats: bar.length, notes: bar[0].notes.length, tuplet: bar[0].value.tuplet !== null };
  const mode = clickMode(shape, view.closedBox);
  const open = mode === 'beats' && view.open !== null && view.open < bar.length ? view.open : null;
  const split = open === null ? null : splitOpen(view.box);
  const geometry = layoutBar(shape, split?.bar ?? view.box);
  const openGeometry = split && layoutOpenBeat(shape, split.beat);

  // The name of a pressed button changes, which not every screen reader speaks.
  const [pressed, setPressed] = useState<{ beat: number; sub: number } | null>(null);
  const cycle = (beat: number, sub: number) => {
    setPressed({ beat, sub });
    onCycle(beat, sub);
  };
  const pressedLevel = pressed && bar[pressed.beat]?.notes[pressed.sub];
  const said = pressed && pressedLevel ? noteLabel(pressed.beat, pressed.sub, bar[pressed.beat].notes.length, pressedLevel) : '';

  const lines: { first: number; beats: ClickBeat[]; hits: ClickHit[] }[] = [];
  for (let first = 0; first < bar.length; first += geometry.beatsPerLine) {
    const beats = bar.slice(first, first + geometry.beatsPerLine);
    const hits = beats.flatMap((beat, i): ClickHit[] => {
      const index = first + i;
      const left = geometry.margin + i * geometry.beatWidth;
      const top = lines.length * (geometry.height + LINE_SPACING);
      if (mode === 'notes') return noteHits(beat, index, left, top, geometry, (sub) => cycle(index, sub));
      return [
        {
          key: `${index}`,
          label: `Beat ${index + 1}`,
          left: left * geometry.scale,
          top: top * geometry.scale,
          width: geometry.beatWidth * geometry.scale,
          height: geometry.height * geometry.scale,
          expanded: open === index,
          onPress: () => toggle(index),
        },
      ];
    });
    lines.push({ first, beats, hits });
  }
  const hits = lines.flatMap((line) => line.hits);

  return (
    <div
      className="staff click-staff"
      ref={rootRef}
      role="group"
      aria-label={describeClickBar(bar).split(':')[0]}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || open === null) return;
        toggle(open);
        rootRef.current?.querySelector<HTMLElement>(`[data-hit="${open}"]`)?.focus();
      }}
      data-silent={silent}
      data-open={open !== null}
      data-side={split?.side ?? false}
    >
      <div
        className="staff-lines"
        data-hits=""
        style={{
          gap: LINE_SPACING * geometry.scale,
          width: (geometry.beatsPerLine * geometry.beatWidth + 2 * geometry.margin) * geometry.scale,
        }}
      >
        {lines.map(({ first, beats }) => (
          <ClickLine
            key={first}
            beats={beats}
            geometry={geometry}
            live={
              livePulse !== null && livePulse >= first && livePulse < first + beats.length
                ? { index: livePulse - first, downbeat: livePulse === 0 }
                : null
            }
            start={first === 0}
            end={first + beats.length === bar.length}
          />
        ))}
        <ClickHits items={hits} tabStop={hits.some((hit) => hit.key === tabStop) ? tabStop : hits[0].key} onTabStop={setTabStop} />
      </div>
      {open !== null && openGeometry && (
        <div className="staff-lines click-open" data-hits="" role="group" aria-label={`Beat ${open + 1} notes`}>
          <ClickLine
            beats={[bar[open]]}
            geometry={openGeometry}
            live={livePulse === open ? { index: 0, downbeat: open === 0 } : null}
            start={false}
            end={false}
          />
          <ClickHits
            items={noteHits(bar[open], open, openGeometry.margin, 0, openGeometry, (sub) => cycle(open, sub))}
            tabStop={openTabStop.startsWith(`${open}-`) ? openTabStop : `${open}-0`}
            onTabStop={setOpenTabStop}
          />
        </div>
      )}
      <p className="visually-hidden" role="status">
        {said}
      </p>
    </div>
  );
}
