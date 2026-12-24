import { memo, useEffect, useMemo, useRef, useState } from 'react';
import type { AccentLevel, MetronomeSettings } from '@tempodojo/core-metronome';
import { fitStaff } from '../ladder/staff/fit';
import { clickBar, describeClickBar, type ClickBeat, type NoteValue } from './click-notation';
import '../ladder/staff/staff.css';
import './click-staff.css';

/** Drawing units. One line instead of a staff: the click has one voice, and the notes get the room. */
const MARGIN = 10;
const BEAT_PAD = 5;
const STEM_X = 6.4;
const STEM = 35;
const BEAM_STEP = 8;
const LINE_SPACING = 8;
const MAX_SCALE = 2.2;

const slotWidth = (notes: number) => (notes === 1 ? 38 : notes === 2 ? 28 : 22);

/** The bar the metronome is playing, broken between beats into the lines that draw it largest. Read, not pressed. */
export function ClickStaff({
  settings,
  livePulse,
  silent = false,
}: {
  settings: MetronomeSettings;
  livePulse: number | null;
  /** The gap trainer has silenced this bar. */
  silent?: boolean;
}) {
  const [box, setBox] = useState({ width: 0, height: 0 });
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

  const { meter, subdivision, subdivisionLevel, accents } = settings;
  const bar = useMemo(
    () => clickBar({ meter, subdivision, subdivisionLevel, accents }),
    [meter, subdivision, subdivisionLevel, accents],
  );

  const { value, notes } = bar[0];
  const beatWidth = notes.length * slotWidth(notes.length) + 2 * BEAT_PAD;
  const accentBand = accents.includes('accent') ? 14 : 2;
  const beamY = accentBand + (value.tuplet ? 13 : 0);
  const noteY = beamY + STEM;
  const height = noteY + 14;
  const lineWidth = (beats: number) => beats * beatWidth + 2 * MARGIN;
  const fit = fitStaff({
    beats: bar.length,
    width: box.width,
    height: box.height,
    lineWidth,
    lineHeight: height,
    gap: LINE_SPACING,
    maxScale: MAX_SCALE,
  });

  const lines: number[] = [];
  for (let first = 0; first < bar.length; first += fit.beatsPerLine) lines.push(first);

  return (
    <div className="staff click-staff" ref={rootRef} role="img" aria-label={describeClickBar(bar)} data-silent={silent}>
      <div className="staff-lines" style={{ gap: LINE_SPACING * fit.scale, width: lineWidth(fit.beatsPerLine) * fit.scale }}>
        {lines.map((first) => {
          const beats = bar.slice(first, first + fit.beatsPerLine);
          const width = lineWidth(beats.length);
          const live = livePulse !== null && livePulse >= first && livePulse < first + beats.length ? livePulse - first : null;
          const last = first + beats.length === bar.length;
          return (
            <div className="staff-system" key={first} style={{ width: width * fit.scale }}>
              {live !== null && (
                <div
                  className="staff-live"
                  data-downbeat={livePulse === 0}
                  style={{
                    width: beatWidth * fit.scale,
                    transform: `translateX(${(MARGIN + live * beatWidth) * fit.scale}px)`,
                  }}
                />
              )}
              <svg data-system aria-hidden="true" focusable="false" viewBox={`0 0 ${width} ${height}`}>
                <line className="staff-line" x1={2} y1={noteY} x2={width - 2} y2={noteY} />
                {first === 0 && <line className="staff-barline" x1={2} y1={noteY - 12} x2={2} y2={noteY + 12} />}
                {last && <line className="staff-barline" x1={width - 2} y1={noteY - 12} x2={width - 2} y2={noteY + 12} />}
                {beats.map((beat, i) => (
                  <Beat
                    key={i}
                    beat={beat}
                    x={MARGIN + i * beatWidth + BEAT_PAD}
                    beamY={beamY}
                    noteY={noteY}
                    live={live === i}
                  />
                ))}
              </svg>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Memoised: on a tick only the beat that lights and the one that goes out are drawn again. */
const Beat = memo(function Beat({
  beat: { value, notes },
  x,
  beamY,
  noteY,
  live,
}: {
  beat: ClickBeat;
  x: number;
  beamY: number;
  noteY: number;
  live: boolean;
}) {
  const w = slotWidth(notes.length);
  const cx = (i: number) => x + (i + 0.5) * w;
  const sounding = notes.flatMap((level, i) => (level === 'mute' ? [] : [i]));
  const from = sounding[0];
  const to = sounding[sounding.length - 1];
  const beamed = value.beams > 0 && sounding.length > 1;
  const beamClass = live ? 'staff-beam staff-beam-live' : 'staff-beam';
  const levels = Array.from({ length: value.beams }, (_, k) => beamY + k * BEAM_STEP);

  return (
    <g data-beat className={live ? 'staff-slot-live' : undefined}>
      {beamed &&
        levels.map((y) => (
          <rect key={y} className={beamClass} x={cx(from) + STEM_X - 1.1} y={y} width={cx(to) - cx(from) + 2.2} height={5} />
        ))}
      {value.tuplet && (
        <text className="staff-tuplet" x={(cx(0) + cx(notes.length - 1)) / 2 + STEM_X} y={beamY - 3}>
          {value.tuplet}
        </text>
      )}
      {notes.map((level, i) =>
        level === 'mute' ? (
          <Rest key={i} value={value} x={cx(i)} y={noteY} />
        ) : (
          <g key={i}>
            <line className="staff-stem" x1={cx(i) + STEM_X} y1={noteY - 2} x2={cx(i) + STEM_X} y2={beamY + 1} />
            {!beamed &&
              levels.map((y) => (
                <path
                  key={y}
                  className="click-flag"
                  d={`M ${cx(i) + STEM_X} ${y} q 1 6 6 9 q 4 4 1 9 q 0 -6 -7 -9 Z`}
                />
              ))}
            <Head level={level} open={value.open} small={i > 0} x={cx(i)} y={noteY} />
            {value.dotted && <circle className="click-dot" cx={cx(i) + 11.5} cy={noteY - 4} r={1.9} />}
          </g>
        ),
      )}
    </g>
  );
});

function Head({ level, open, small, x, y }: { level: AccentLevel; open: boolean; small: boolean; x: number; y: number }) {
  const ghost = level === 'ghost';
  // A quiet click between beats is a smaller head; brackets on every one would bury the beats.
  const shrink = ghost && small ? 0.76 : 1;
  return (
    <>
      <ellipse
        className="staff-note-normal"
        data-note
        data-ghost={ghost || undefined}
        data-open={open || undefined}
        cx={x + STEM_X * (1 - shrink)}
        cy={y}
        rx={7.2 * shrink}
        ry={5.2 * shrink}
        transform={`rotate(-20 ${x} ${y})`}
      />
      {ghost && !small && (
        <>
          <text data-paren x={x - 11} y={y + 5}>
            (
          </text>
          <text data-paren x={x + 12} y={y + 5}>
            )
          </text>
        </>
      )}
      {level === 'accent' && <path data-accent className="staff-accent" d={`M ${x - 5} 2 L ${x + 7} 6.5 L ${x - 5} 11`} />}
    </>
  );
}

function Rest({ value, x, y }: { value: NoteValue; x: number; y: number }) {
  const hooks = Array.from({ length: value.beams }, (_, k) => y - 9 + k * 6);
  return (
    <g data-rest>
      {value.open ? (
        <rect className="click-dot" x={x - 7} y={y - 6} width={14} height={6} />
      ) : hooks.length === 0 ? (
        <path
          className="staff-rest"
          d={`M ${x - 3} ${y - 16} L ${x + 5} ${y - 6} Q ${x - 3} ${y} ${x + 5} ${y + 8} Q ${x - 7} ${y + 5} ${x} ${y + 12}`}
        />
      ) : (
        <>
          <line className="click-rest-stem" x1={x + 5} y1={y - 10} x2={x - 1} y2={y + 11} />
          {hooks.map((hy, k) => (
            <g key={hy}>
              <circle className="click-dot" cx={x - 4.5 - k * 1.6} cy={hy} r={2.4} />
              <path className="click-rest-stem" d={`M ${x - 4.5 - k * 1.6} ${hy + 1.5} Q ${x} ${hy + 4} ${x + 4.5 - k * 1.7} ${hy}`} />
            </g>
          ))}
        </>
      )}
      {value.dotted && <circle className="click-dot" cx={x + 11.5} cy={y - 4} r={1.9} />}
    </g>
  );
}
