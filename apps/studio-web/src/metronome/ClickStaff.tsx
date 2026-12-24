import { useEffect, useMemo, useRef, useState } from 'react';
import type { MetronomeSettings } from '@tempodojo/core-metronome';
import { layoutBar } from './click-layout';
import { ClickHits, type ClickHit } from './ClickHits';
import { ClickLine } from './ClickNotes';
import { clickBar, describeClickBar } from './click-notation';
import '../ladder/staff/staff.css';
import './click-staff.css';

const LINE_SPACING = 8;

/** The bar the metronome is playing, broken between beats into the lines that draw it largest. */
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
  const [box, setBox] = useState({ width: 0, height: 0 });
  const [tabStop, setTabStop] = useState('0-0');
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = rootRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([{ contentRect }]) =>
      setBox({ width: contentRect.width, height: contentRect.height }),
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const { meter, subdivision, subdivisionLevel, between, accents } = settings;
  const bar = useMemo(
    () => clickBar({ meter, subdivision, subdivisionLevel, between, accents }),
    [meter, subdivision, subdivisionLevel, between, accents],
  );

  const { value, notes } = bar[0];
  const geometry = layoutBar({ beats: bar.length, notes: notes.length, tuplet: value.tuplet !== null }, box);

  const lines: { first: number; beats: typeof bar; items: ClickHit[] }[] = [];
  for (let first = 0; first < bar.length; first += geometry.beatsPerLine) {
    const beats = bar.slice(first, first + geometry.beatsPerLine);
    const items: ClickHit[] = [];
    beats.forEach((beat, i) => {
      const beatIndex = first + i;
      const n = beat.notes.length;
      const beatStart = geometry.margin + i * geometry.beatWidth;
      beat.notes.forEach((level, sub) => {
        const key = `${beatIndex}-${sub}`;
        const label = n === 1 ? `Beat ${beatIndex + 1}: ${level}` : `Beat ${beatIndex + 1}, note ${sub + 1}: ${level}`;
        const x0 = sub === 0 ? beatStart : beatStart + geometry.beatPad + sub * geometry.slot;
        const x1 = sub === n - 1 ? beatStart + geometry.beatWidth : beatStart + geometry.beatPad + (sub + 1) * geometry.slot;
        items.push({
          key,
          label,
          left: x0 * geometry.scale,
          width: (x1 - x0) * geometry.scale,
          onPress: () => {
            setTabStop(key);
            onCycle(beatIndex, sub);
          },
        });
      });
    });
    lines.push({ first, beats, items });
  }

  const allItems = lines.flatMap((line) => line.items);
  const activeTabStop = allItems.some((item) => item.key === tabStop) ? tabStop : (allItems[0]?.key ?? '0-0');

  return (
    <div className="staff click-staff" ref={rootRef} role="group" aria-label={describeClickBar(bar)} data-silent={silent}>
      <div
        className="staff-lines"
        data-hits=""
        style={{
          gap: LINE_SPACING * geometry.scale,
          width: (geometry.beatsPerLine * geometry.beatWidth + 2 * geometry.margin) * geometry.scale,
        }}
      >
        {lines.map(({ first, beats, items }) => {
          const live =
            livePulse !== null && livePulse >= first && livePulse < first + beats.length
              ? { index: livePulse - first, downbeat: livePulse === 0 }
              : null;
          return (
            <ClickLine
              key={first}
              beats={beats}
              geometry={geometry}
              live={live}
              start={first === 0}
              end={first + beats.length === bar.length}
            >
              <ClickHits items={items} tabStop={activeTabStop} onTabStop={setTabStop} />
            </ClickLine>
          );
        })}
      </div>
    </div>
  );
}
