import { memo, type ReactNode } from 'react';
import type { AccentLevel } from '@tempodojo/core-metronome';
import type { ClickGeometry } from './click-layout';
import type { ClickBeat, NoteValue } from './click-notation';

const STEM_X = 6.4;
const BEAM_STEP = 8;

/** One line of the click staff: optional live highlight, SVG notation, and interactive overlays. */
export function ClickLine({
  beats,
  geometry,
  live,
  start,
  end,
  children,
}: {
  beats: ClickBeat[];
  geometry: ClickGeometry;
  live: { index: number; downbeat: boolean } | null;
  start: boolean;
  end: boolean;
  children?: ReactNode;
}) {
  const width = beats.length * geometry.beatWidth + 2 * geometry.margin;
  return (
    <div className="staff-system" style={{ width: width * geometry.scale }}>
      {live !== null && (
        <div
          className="staff-live"
          data-downbeat={live.downbeat}
          style={{
            width: geometry.beatWidth * geometry.scale,
            transform: `translateX(${(geometry.margin + live.index * geometry.beatWidth) * geometry.scale}px)`,
          }}
        />
      )}
      <svg data-system aria-hidden="true" focusable="false" viewBox={`0 0 ${width} ${geometry.height}`}>
        <line className="staff-line" x1={2} y1={geometry.noteY} x2={width - 2} y2={geometry.noteY} />
        {start && <line className="staff-barline" x1={2} y1={geometry.noteY - 12} x2={2} y2={geometry.noteY + 12} />}
        {end && <line className="staff-barline" x1={width - 2} y1={geometry.noteY - 12} x2={width - 2} y2={geometry.noteY + 12} />}
        {beats.map((beat, i) => (
          <Beat
            key={i}
            beat={beat}
            x={geometry.margin + i * geometry.beatWidth + geometry.beatPad}
            slot={geometry.slot}
            beamY={geometry.beamY}
            noteY={geometry.noteY}
            live={live?.index === i}
          />
        ))}
      </svg>
      {children}
    </div>
  );
}

/** Memoised: on a tick only the beat that lights and the one that goes out are drawn again. */
const Beat = memo(function Beat({
  beat: { value, notes },
  x,
  slot,
  beamY,
  noteY,
  live,
}: {
  beat: ClickBeat;
  x: number;
  slot: number;
  beamY: number;
  noteY: number;
  live: boolean;
}) {
  const cx = (i: number) => x + (i + 0.5) * slot;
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
            <Head level={level} open={value.open} x={cx(i)} y={noteY} />
            {value.dotted && <circle className="click-dot" cx={cx(i) + 11.5} cy={noteY - 4} r={1.9} />}
          </g>
        ),
      )}
    </g>
  );
});

function Head({ level, open, x, y }: { level: AccentLevel; open: boolean; x: number; y: number }) {
  const ghost = level === 'ghost';
  const shrink = ghost ? 0.8 : 1;
  const cx = x + STEM_X * (1 - shrink);
  return (
    <>
      <ellipse
        className="staff-note-normal"
        data-note
        data-ghost={ghost || undefined}
        data-open={open || undefined}
        cx={cx}
        cy={y}
        rx={7.2 * shrink}
        ry={5.2 * shrink}
        transform={`rotate(-20 ${cx} ${y})`}
      />
      {ghost && (
        <>
          <text data-paren x={cx - 8} y={y + 4.5} style={{ fontSize: 12 }}>
            (
          </text>
          <text data-paren x={cx + 8.6} y={y + 4.5} style={{ fontSize: 12 }}>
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
