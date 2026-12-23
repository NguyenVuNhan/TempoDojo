import { useEffect, useRef, useState, Fragment } from 'react';
import type { Exercise } from '@tempodojo/core-ladder';
import { pulsesPerBar } from '@tempodojo/core-metronome';
import { fitStaff } from './fit';
import { describeStaff, layoutStaff, STAFF_STEP } from './layout';
import './staff.css';

export interface PatternLive {
  bar: number;
  pulse: number;
}

/** A drag's two grace notes need more room before the main note. */
const SLOT_WIDTH = 38;
const DRAG_SLOT_WIDTH = 44;
const MARGIN_LEFT = 24;
const MARGIN_RIGHT = 16;
/** Largest on-screen scale (CSS px per drawing unit), so a short bar is not blown up. */
const MAX_SCALE = 2.2;
/** Space between lines of a broken bar, in drawing units. */
const LINE_SPACING = 10;
const COUNT_BAND = 20;
/** One sticking row (letter height). */
const STICK_ROW = 32;
/** Accent wedge above the beams. */
const ACCENT_BAND = 12;
const TUPLET_BAND = 12;
const LINE_GAP = 11;
const HALF_SPACE = LINE_GAP / 2;

/** One bar of drum notation, broken between beats into as many lines as draws it largest in its panel. */
export function StaffView({
  exercise,
  live = null,
  showCounts = false,
}: {
  exercise: Exercise;
  live?: PatternLive | null;
  showCounts?: boolean;
}) {
  const [box, setBox] = useState({ width: 0, height: 0 });
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (typeof ResizeObserver === 'undefined') {
      return;
    }
    const el = rootRef.current;
    if (!el) {
      return;
    }
    const observer = new ResizeObserver(() => setBox({ width: el.clientWidth, height: el.clientHeight }));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const beats = pulsesPerBar(exercise.meter);
  const allSlots = layoutStaff(exercise, beats)[0].slots;

  // Vertical bands, top to bottom: counts, accents, tuplet, beams, staff, sticking rows, feet.
  const C = showCounts ? COUNT_BAND : 0;
  const hasAccents = allSlots.some((sl) => sl.sticking.some((l) => l.accent));
  const hasTuplet = exercise.subdivision === 3 || exercise.subdivision === 6;
  const stickRows = Math.max(0, ...allSlots.map((sl) => sl.sticking.length));
  const beamY = C + (hasAccents ? ACCENT_BAND : 0) + (hasTuplet ? TUPLET_BAND : 0) + 4;
  const L0 = beamY + 36;
  // Down stems (kick, hi-hat foot) hang below the staff; hands alone don't need the room.
  const hasFeet = allSlots.some((sl) => sl.notes.some((n) => n.stem === 'down'));
  const hasFootLetters = allSlots.some((sl) => sl.foot);
  const stickTop = L0 + (hasFeet ? 70 : 4 * LINE_GAP + 8);
  const bottomOfSticking = stickTop + stickRows * STICK_ROW;
  const footY = bottomOfSticking + 22;
  const viewBoxHeight = hasFootLetters
    ? bottomOfSticking + 30
    : Math.max(bottomOfSticking + 8, L0 + (hasFeet ? 74 : 4 * LINE_GAP + 12));

  const slotWidth = allSlots.some((sl) => sl.notes.some((n) => n.grace === 'drag')) ? DRAG_SLOT_WIDTH : SLOT_WIDTH;
  const beatWidth = exercise.subdivision * slotWidth;
  const lineWidth = (n: number) => n * beatWidth + MARGIN_LEFT + MARGIN_RIGHT;
  const fit = fitStaff({
    beats,
    width: box.width,
    height: box.height,
    lineWidth,
    lineHeight: viewBoxHeight,
    gap: LINE_SPACING,
    maxScale: MAX_SCALE,
  });
  const systems = layoutStaff(exercise, fit.beatsPerLine);

  return (
    <div className="staff" ref={rootRef} role="img" aria-label={describeStaff(exercise)}>
      <div className="staff-lines" style={{ gap: `${LINE_SPACING * fit.scale}px`, width: `${lineWidth(fit.beatsPerLine) * fit.scale}px` }}>
        {systems.map((system) => {
          const viewBoxWidth = lineWidth(system.beats.length);
          const staffLeft = 12;
          const staffRight = viewBoxWidth - 12;
          const liveIndex = live ? system.beats.indexOf(live.pulse) : -1;
          return (
            <div className="staff-system" key={system.beats[0]} style={{ width: `${viewBoxWidth * fit.scale}px` }}>
              {liveIndex >= 0 && (
                <div
                  className="staff-live"
                  data-downbeat={live?.pulse === 0}
                  style={{
                    width: `${beatWidth * fit.scale}px`,
                    transform: `translateX(${(MARGIN_LEFT + liveIndex * beatWidth) * fit.scale}px)`,
                  }}
                />
              )}
              <svg data-system aria-hidden="true" focusable="false" viewBox={`0 0 ${viewBoxWidth} ${viewBoxHeight}`}>
              {/* Staff lines */}
              {[0, 1, 2, 3, 4].map((k) => (
                <line
                  key={k}
                  className="staff-line"
                  x1={staffLeft}
                  y1={L0 + k * LINE_GAP}
                  x2={staffRight}
                  y2={L0 + k * LINE_GAP}
                />
              ))}

              {/* Barlines at both ends */}
              <line
                className="staff-barline"
                x1={staffLeft}
                y1={L0}
                x2={staffLeft}
                y2={L0 + 4 * LINE_GAP}
              />
              <line
                className="staff-barline"
                x1={staffRight}
                y1={L0}
                x2={staffRight}
                y2={L0 + 4 * LINE_GAP}
              />

              {/* Beams per beat */}
              {system.beats.map((beat) => {
                const beatSlots = system.slots.filter((s) => s.beat === beat);
                const upStemSlots = beatSlots.filter((s) =>
                  s.notes.some((n) => n.stem === 'up'),
                );

                if (upStemSlots.length === 0 || exercise.subdivision === 1) {
                  return null;
                }

                const firstSlot = upStemSlots[0];
                const lastSlot = upStemSlots[upStemSlots.length - 1];
                const firstIndex = system.slots.indexOf(firstSlot);
                const lastIndex = system.slots.indexOf(lastSlot);

                const isLiveBeat = live !== null && beat === live.pulse;

                const stemX1 = MARGIN_LEFT + (firstIndex + 0.5) * slotWidth + 6.4;
                const rawStemX2 = MARGIN_LEFT + (lastIndex + 0.5) * slotWidth + 6.4;
                const stemX2 = firstIndex === lastIndex ? stemX1 + 10 : rawStemX2;

                const beamX1 = stemX1 - 1.1;
                const beamWidth = stemX2 - stemX1 + 2.2;

                const showTuplet =
                  exercise.subdivision === 3 || exercise.subdivision === 6;

                return (
                  <Fragment key={`beam-${beat}`}>
                    <rect
                      className={isLiveBeat ? 'staff-beam staff-beam-live' : 'staff-beam'}
                      x={beamX1}
                      y={beamY}
                      width={beamWidth}
                      height={5.5}
                    />
                    {exercise.subdivision >= 4 && (
                      <rect
                        className={isLiveBeat ? 'staff-beam staff-beam-live' : 'staff-beam'}
                        x={beamX1}
                        y={beamY + 9}
                        width={beamWidth}
                        height={5.5}
                      />
                    )}
                    {showTuplet && (
                      <text
                        className="staff-tuplet"
                        x={(stemX1 + stemX2) / 2}
                        y={beamY - 3}
                      >
                        {exercise.subdivision}
                      </text>
                    )}
                  </Fragment>
                );
              })}

              {/* A silent beat shows a quarter rest, so it does not read as a missing one. */}
              {exercise.meter.beatUnit === 'quarter' &&
                system.beats.map((beat, beatIndex) => {
                  if (system.slots.some((sl) => sl.beat === beat && sl.notes.length > 0)) return null;
                  const x = MARGIN_LEFT + (beatIndex * exercise.subdivision + 0.5) * slotWidth;
                  const y = L0 + 2 * LINE_GAP;
                  return (
                    <path
                      key={`rest-${beat}`}
                      data-rest
                      className="staff-rest"
                      d={`M ${x - 3} ${y - 16} L ${x + 5} ${y - 6} Q ${x - 3} ${y} ${x + 5} ${y + 8} Q ${x - 7} ${y + 5} ${x} ${y + 16}`}
                    />
                  );
                })}

              {/* Slots */}
              {system.slots.map((slot, slotIndex) => {
                const cx = MARGIN_LEFT + (slotIndex + 0.5) * slotWidth;

                const upNotes = slot.notes.filter((n) => n.stem === 'up');
                const downNotes = slot.notes.filter((n) => n.stem === 'down');

                const lowestUpNote =
                  upNotes.length > 0
                    ? upNotes.reduce((a, b) => (a.step > b.step ? a : b))
                    : null;
                const lowestUpY = lowestUpNote ? L0 + lowestUpNote.step * HALF_SPACE : null;

                const highestDownNote =
                  downNotes.length > 0
                    ? downNotes.reduce((a, b) => (a.step < b.step ? a : b))
                    : null;
                const lowestDownNote =
                  downNotes.length > 0
                    ? downNotes.reduce((a, b) => (a.step > b.step ? a : b))
                    : null;

                const highestDownY = highestDownNote
                  ? L0 + highestDownNote.step * HALF_SPACE
                  : null;
                const lowestDownY = lowestDownNote
                  ? L0 + lowestDownNote.step * HALF_SPACE
                  : null;

                const hasCrash = slot.notes.some((n) => n.step <= -2);
                const isLiveSlot = live !== null && slot.beat === live.pulse;

                return (
                  <g
                    data-slot={slot.slot}
                    className={isLiveSlot ? 'staff-slot-live' : undefined}
                    key={slot.slot}
                  >
                    {/* Ledger line for step <= -2 (crash) */}
                    {hasCrash && (
                      <line
                        className="staff-ledger"
                        x1={cx - 11}
                        y1={L0 + STAFF_STEP.crash * HALF_SPACE}
                        x2={cx + 11}
                        y2={L0 + STAFF_STEP.crash * HALF_SPACE}
                      />
                    )}

                    {/* Up stem */}
                    {lowestUpY !== null && (
                      <line
                        className="staff-stem"
                        x1={cx + 6.4}
                        y1={lowestUpY}
                        x2={cx + 6.4}
                        y2={beamY}
                      />
                    )}

                    {/* Down stem */}
                    {highestDownY !== null && lowestDownY !== null && (
                      <line
                        className="staff-stem"
                        x1={cx - 6.4}
                        y1={highestDownY}
                        x2={cx - 6.4}
                        y2={Math.max(lowestDownY + 18, L0 + 62)}
                      />
                    )}

                    {/* Noteheads */}
                    {slot.notes.map((note, noteIdx) => {
                      const noteY = L0 + note.step * HALF_SPACE;

                      return (
                        <Fragment key={noteIdx}>
                          {note.head === 'x' ? (
                            <path
                              className="staff-note-x"
                              data-ghost={note.ghost || undefined}
                              d={`M ${cx - 5} ${noteY - 5} L ${cx + 5} ${noteY + 5} M ${cx - 5} ${noteY + 5} L ${cx + 5} ${noteY - 5}`}
                            />
                          ) : (
                            <ellipse
                              className="staff-note-normal"
                              data-ghost={note.ghost || undefined}
                              cx={cx}
                              cy={noteY}
                              rx={7.2}
                              ry={5.2}
                              transform={`rotate(-20 ${cx} ${noteY})`}
                            />
                          )}

                          {note.ghost && (
                            <>
                              <text
                                data-paren
                                className="staff-paren"
                                x={cx - 12}
                                y={noteY + 5}
                              >
                                (
                              </text>
                              <text
                                data-paren
                                className="staff-paren"
                                x={cx + 12}
                                y={noteY + 5}
                              >
                                )
                              </text>
                            </>
                          )}

                          {note.grace === 'flam' && (
                            <g className="staff-grace-group">
                              {note.head === 'x' ? (
                                <path
                                  className="staff-note-x"
                                  d={`M ${cx - 17 - 3.5} ${noteY - 3.5} L ${cx - 17 + 3.5} ${noteY + 3.5} M ${cx - 17 - 3.5} ${noteY + 3.5} L ${cx - 17 + 3.5} ${noteY - 3.5}`}
                                  strokeWidth={1.5}
                                />
                              ) : (
                                <ellipse
                                  className="staff-grace-head"
                                  cx={cx - 17}
                                  cy={noteY}
                                  rx={4.5}
                                  ry={3.2}
                                  transform={`rotate(-20 ${cx - 17} ${noteY})`}
                                />
                              )}
                              <line
                                className="staff-grace-stem"
                                x1={cx - 17 + 4}
                                y1={noteY}
                                x2={cx - 17 + 4}
                                y2={noteY - 13}
                              />
                              <line
                                className="staff-grace-slash"
                                x1={cx - 17 + 1}
                                y1={noteY - 5}
                                x2={cx - 17 + 7}
                                y2={noteY - 9}
                              />
                            </g>
                          )}

                          {note.grace === 'drag' && (
                            <g className="staff-grace-group">
                              {[-24, -16].map((dx, i) => (
                                <Fragment key={i}>
                                  {note.head === 'x' ? (
                                    <path
                                      className="staff-note-x"
                                      d={`M ${cx + dx - 3.5} ${noteY - 3.5} L ${cx + dx + 3.5} ${noteY + 3.5} M ${cx + dx - 3.5} ${noteY + 3.5} L ${cx + dx + 3.5} ${noteY - 3.5}`}
                                      strokeWidth={1.5}
                                    />
                                  ) : (
                                    <ellipse
                                      className="staff-grace-head"
                                      cx={cx + dx}
                                      cy={noteY}
                                      rx={4.5}
                                      ry={3.2}
                                      transform={`rotate(-20 ${cx + dx} ${noteY})`}
                                    />
                                  )}
                                  <line
                                    className="staff-grace-stem"
                                    x1={cx + dx + 4}
                                    y1={noteY}
                                    x2={cx + dx + 4}
                                    y2={noteY - 13}
                                  />
                                </Fragment>
                              ))}
                              <line
                                className="staff-grace-slash"
                                x1={cx - 23}
                                y1={noteY - 5}
                                x2={cx - 13}
                                y2={noteY - 9}
                              />
                            </g>
                          )}

                          {note.grace === 'buzz' && (
                            <text
                              className="staff-buzz"
                              x={cx + 6}
                              y={(noteY + beamY) / 2 + 4}
                            >
                              z
                            </text>
                          )}
                        </Fragment>
                      );
                    })}

                    {/* Counts at the very top */}
                    {showCounts && (
                      <text
                        data-count
                        data-downbeat={slot.slot % exercise.subdivision === 0 || undefined}
                        className="staff-count"
                        x={cx}
                        y={14}
                      >
                        {slot.count}
                      </text>
                    )}

                    {/* Sticking letters row */}
                    {slot.sticking.map((letter, letterIdx) => {
                      const rowTop = stickTop + letterIdx * STICK_ROW;
                      const letY = rowTop + 26;
                      const graceY = letY - 2;
                      const graceX = cx - (letter.ghost ? 9 : 11);

                      return (
                        <Fragment key={letterIdx}>
                          {letterIdx === 0 && slot.sticking.some((l) => l.accent) && (
                            <path
                              data-accent
                              className="staff-accent"
                              d={`M ${cx - 6} ${C + 2} L ${cx + 6} ${C + 6.5} L ${cx - 6} ${C + 11}`}
                            />
                          )}
                          {letter.grace && (
                            <text
                              data-grace
                              className="staff-grace"
                              x={graceX}
                              y={graceY}
                            >
                              {letter.grace}
                            </text>
                          )}
                          <text
                            data-stick
                            data-ghost={letter.ghost || undefined}
                            className="staff-stick"
                            x={cx}
                            y={letY}
                          >
                            {letter.text}
                          </text>
                        </Fragment>
                      );
                    })}

                    {/* Foot sticking letter */}
                    {slot.foot && (
                      <text
                        data-foot
                        data-ghost={slot.foot.ghost || undefined}
                        className="staff-foot"
                        x={cx}
                        y={footY}
                      >
                        {slot.foot.text}
                      </text>
                    )}
                  </g>
                );
              })}
              </svg>
            </div>
          );
        })}
      </div>
    </div>
  );
}
