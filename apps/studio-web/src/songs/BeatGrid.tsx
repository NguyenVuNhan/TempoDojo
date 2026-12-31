import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { familyOf, type SheetBar, type SheetBeat, type SheetNote } from '@tempodojo/core-drumsheet';
import type { SheetTools } from '../stem/useDrumSheet';

const drums = [
  ['cymbal', 'Cymbal'],
  ['hihat', 'Hi-hat'],
  ['tom', 'Tom'],
  ['snare', 'Snare'],
  ['kick', 'Kick'],
];
const divisions = [3, 4, 6, 8];
const counts: Record<number, string[]> = {
  3: ['', 'trip', 'let'],
  4: ['', 'e', '&', 'a'],
  6: ['', 'trip', 'let', '&', 'trip', 'let'],
  8: ['', '+', 'e', '+', '&', '+', 'a', '+'],
};

function greyCount(beat: SheetBeat) {
  return beat.places.reduce((sum, place) => sum + place.notes.filter(note => !note.sure).length, 0);
}

interface BeatGridProps {
  bar: SheetBar;
  time: (() => number) | null;
  beat: number;
  onBeat: (beat: number) => void;
  say: SheetTools['say'];
}

export function BeatGrid({ bar, beat, time, onBeat, say }: BeatGridProps) {
  const current = bar.beats[beat];
  const [choices, setChoices] = useState<Record<number, number>>({});
  const division = choices[beat] ?? (current.places.length < 3 ? 4 : current.places.length);
  const span = (bar.beats[beat + 1]?.t ?? bar.to) - current.t;
  const frame = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = frame.current;
    if (!time || !el) return;
    let id: number;
    let previous = -1;
    const follow = () => {
      const offset = time() - current.t;
      const column = offset >= 0 && offset < span ? Math.floor(offset * division / span) : -1;
      if (column !== previous) {
        el.hidden = column < 0;
        if (column >= 0) el.style.gridColumn = `${column + 2} / ${column + 3}`;
        previous = column;
      }
      id = requestAnimationFrame(follow);
    };
    follow();
    return () => {
      cancelAnimationFrame(id);
      el.hidden = true;
    };
  }, [time, current.t, division, span]);

  const columns: SheetNote[][] = Array.from({ length: division }, () => []);
  // Keep the sheet's assignment, especially hits just before the beat. On a different
  // grid use the hit time so a newly added triplet still lands under the same finger.
  current.places.forEach((place, i) => {
    for (const note of place.notes) {
      const column = choices[beat] && division !== current.places.length
        ? Math.round((note.t - current.t) * division / span)
        : i * division / current.places.length;
      columns[Math.min(division - 1, Math.max(0, column))].push(note);
    }
  });

  const press = (column: number, kind: string, notes: SheetNote[]) => {
    const range: [number, number] = [bar.from, bar.to];
    if (notes.length === 0) {
      say([{ say: 'is', bar: range, kind, t: current.t + column * span / division }]);
      return;
    }
    // Narrowing the grid can put several notes of one family together. One tap is one undo.
    const grey = notes.filter(note => !note.sure);
    say((grey.length ? grey : notes).map(note => ({
      say: grey.length ? 'is' : 'not', bar: range, kind, t: note.t,
    })));
  };

  const move = (event: KeyboardEvent<HTMLButtonElement>, row: number, column: number) => {
    switch (event.key) {
      case 'ArrowLeft': column--; break;
      case 'ArrowRight': column++; break;
      case 'ArrowUp': row--; break;
      case 'ArrowDown': row++; break;
      default: return;
    }
    event.preventDefault();
    if (column < 0 || column >= division || row < 0 || row >= drums.length) return;
    event.currentTarget.closest('.beat-grid')?.querySelectorAll('button')[row * division + column]?.focus();
  };

  return (
    <div className="beat-editor">
      <div className="beat-choices">
        {bar.beats.map((item, i) => {
          const grey = greyCount(item);
          return (
            <button
              type="button"
              key={item.t}
              aria-pressed={i === beat}
              aria-label={`Beat ${i + 1}${grey ? `, ${grey} unsure` : ''}`}
              onClick={() => onBeat(i)}
            >
              {i + 1}
              <span className="beat-dots" aria-hidden="true">{'•'.repeat(grey)}</span>
            </button>
          );
        })}
        <button type="button" onClick={() => setChoices({
          ...choices, [beat]: divisions[(divisions.indexOf(division) + 1) % divisions.length],
        })}>
          <small>Notes</small> {division}
        </button>
      </div>
      <div className="beat-grid" style={{ gridTemplateColumns: `auto repeat(${division}, minmax(0, 1fr))` }}>
        {time && <div ref={frame} hidden aria-hidden="true" className="beat-frame" />}
        <span />
        {counts[division].map((label, i) => <span key={i} aria-hidden="true">{label || beat + 1}</span>)}
        {drums.map(([kind, name], row) => (
          <div className="beat-row" key={kind}>
            <span>{name}</span>
            {columns.map((column, i) => {
              const notes = column.filter(note => familyOf(note.kind) === kind);
              const unsure = notes.some(note => !note.sure);
              const label = counts[division][i].replace('&', 'and');
              const place = division > 4 ? `place ${i + 1} of ${division}` : label;
              return (
                <button
                  type="button"
                  key={i}
                  aria-label={`${name}, ${beat + 1}${place ? ' ' + place : ''}${unsure ? ', unsure' : ''}`}
                  aria-pressed={notes.length > 0}
                  className={unsure ? 'unsure' : undefined}
                  onKeyDown={(event) => move(event, row, i)}
                  onClick={() => press(i, kind, notes)}
                >
                  {unsure && '?'}
                </button>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
