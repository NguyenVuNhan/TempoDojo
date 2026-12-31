import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { familyOf, MERGE_WINDOW_SEC, type SheetBar, type SheetBeat, type SheetNote } from '@tempodojo/core-drumsheet';
import type { SheetTools } from '../stem/useDrumSheet';
import { lettersOf, ROWS, type Choice, type DrumRow, type Family } from './drum-choices';
import { DrumChoices } from './DrumChoices';
import { useHold } from './useHold';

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
  taps?: Partial<Record<Family, Choice>>;
  grid: ReturnType<typeof beatColumns>;
  onDivide: (division: number) => void;
  hits?: SheetTools['hits'];
  onBlocked: (blocked: boolean) => void;
  setTap: (family: Family, choice: Choice) => void;
}

interface Panel {
  row: DrumRow;
  anchor: HTMLButtonElement;
  field?: { t: number; place: string };
}

function Field({ label, note, unsure, blocked, open, tap, move }: {
  blocked: boolean;
  label: string;
  note?: SheetNote;
  unsure: boolean;
  open?: (button: HTMLButtonElement) => void;
  tap: () => void;
  move: (event: KeyboardEvent<HTMLButtonElement>) => void;
}) {
  const hold = useHold(open, tap);
  const letters = note && open && lettersOf(note);
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={!!note}
      aria-disabled={blocked || undefined}
      className={unsure ? 'beat-field unsure' : 'beat-field'}
      {...hold}
      onKeyDown={event => { hold.onKeyDown(event); move(event); }}
    >
      {letters && <span className={letters.main.length > 3 ? 'beat-many' : undefined}>{letters.main}</span>}
      {letters && letters.corner && <i>{letters.corner}</i>}
      {unsure && '?'}
    </button>
  );
}

export function beatColumns(bar: SheetBar, beat: number, chosen?: number, corrections?: SheetNote[]) {
  const current = bar.beats[beat];
  const division = chosen ?? (current.places.length < 3 ? 4 : current.places.length);
  const span = (bar.beats[beat + 1]?.t ?? bar.to) - current.t;
  const columns: SheetNote[][] = Array.from({ length: division }, () => []);
  // Keep the sheet's assignment, especially hits just before the beat. On a different
  // grid use the hit time so a newly added triplet still lands under the same finger.
  current.places.forEach((place, i) => {
    for (const note of place.notes) {
      const column = chosen && division !== current.places.length
        ? Math.round((note.t - current.t) * division / span)
        : i * division / current.places.length;
      columns[Math.min(division - 1, Math.max(0, column))].push(note);
    }
  });
  // A sparse beat can be engraved in quarters even when the player chose eight
  // columns. Keep exact corrections the engraving moved or grouped out of sight.
  if (chosen && division !== current.places.length) {
    for (const note of corrections ?? []) {
      const position = (note.t - current.t) * division / span;
      const column = columns[Math.round(position)];
      if (column && Math.abs(position - Math.round(position)) < 1e-6 &&
          !column.some(item => item.t === note.t && item.kind === note.kind)) column.push(note);
    }
  }

  const columnTime = (column: number) => current.t + column * span / division;
  return { division, columns, columnTime, span, labels: counts[division] };
}

export function BeatChoices({ bar, beat, onBeat, division, onDivide }: Pick<BeatGridProps, 'bar' | 'beat' | 'onBeat'> & {
  division?: number;
  onDivide?: (division: number) => void;
}) {
  return (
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
      {division && onDivide && (
        <button type="button" onClick={() => onDivide(divisions[(divisions.indexOf(division) + 1) % divisions.length])}>
          <small>Notes</small> {division}
        </button>
      )}
    </div>
  );
}

export function BeatGrid({ bar, beat, time, onBeat, say, taps, setTap, grid, onDivide, hits, onBlocked }: BeatGridProps) {
  const current = bar.beats[beat];
  const [panel, setPanel] = useState<Panel>();
  const { division, columns, columnTime, span } = grid;
  const nearby = hits?.filter(hit => hit.t >= current.t - MERGE_WINDOW_SEC &&
    hit.t <= current.t + span + MERGE_WINDOW_SEC);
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

  const range: [number, number] = [bar.from, bar.to];
  const tapFor = (row: DrumRow) => taps?.[row.family] ?? row.which[0];
  const press = (column: number, row: DrumRow, notes: SheetNote[]) => {
    const kind = row.family;
    if (notes.length === 0) {
      say([{ say: 'is', bar: range, kind: taps ? tapFor(row)?.kind ?? kind : kind,
        t: columnTime(column), ...(taps && { signs: [] }) }]);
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
    if (column < 0 || column >= division || row < 0 || row >= ROWS.length) return;
    event.currentTarget.closest('.beat-grid')?.querySelectorAll<HTMLButtonElement>('.beat-field')[row * division + column]?.focus();
  };

  const selected = panel?.field && columns.flat().find(note =>
    note.t === panel.field?.t && familyOf(note.kind) === panel.row.family);
  // Keyboard Undo can remove the anchor note without a pointerdown outside.
  if (panel?.field && !selected) setPanel(undefined);
  return (
    <div className="beat-editor">
      <BeatChoices {...{ bar, beat, onBeat, division, onDivide }} />
      <div className="beat-grid" data-choices={taps ? division : undefined}
        style={{ gridTemplateColumns: `${taps ? '84px' : 'auto'} repeat(${division}, minmax(0, 1fr))` }}>
        {time && <div ref={frame} hidden aria-hidden="true" className="beat-frame" />}
        <span />
        {counts[division].map((label, i) => <span key={i} aria-hidden="true">{label || beat + 1}</span>)}
        {ROWS.map((row, index) => (
          <div className="beat-row" key={row.family}>
            {taps && row.which.length ? (
              <button type="button" className="beat-name" onClick={event => setPanel({ row, anchor: event.currentTarget })}
                aria-label={`${row.name}, a tap writes ${tapFor(row).name}`}>
                {row.name}
                <small>{tapFor(row).name}<svg viewBox="0 0 8 6" aria-hidden="true"><path d="M0 0h8L4 6z" /></svg></small>
              </button>
            ) : <span>{row.name}</span>}
            {columns.map((column, i) => {
              const notes = column.filter(note => familyOf(note.kind) === row.family);
              const t = columnTime(i);
              notes.sort((a, b) => Math.abs(a.t - t) - Math.abs(b.t - t));
              const note = notes[0];
              const blocked = !!taps && !note && !!nearby?.some(hit =>
                familyOf(hit.kind) === row.family && Math.abs(hit.t - t) <= MERGE_WINDOW_SEC);
              const unsure = notes.some(note => !note.sure);
              const label = counts[division][i].replace('&', 'and');
              const place = division > 4 ? `place ${i + 1} of ${division}` : label;
              return (
                <Field
                  key={i}
                  label={`${row.name}, ${beat + 1}${place ? ' ' + place : ''}${unsure ? ', unsure' : ''}`}
                  note={note}
                  blocked={blocked}
                  unsure={unsure}
                  move={event => move(event, index, i)}
                  tap={() => {
                    onBlocked(blocked);
                    if (panel) setPanel(undefined);
                    else if (!blocked) press(i, row, notes);
                  }}
                  open={taps && (anchor => {
                    onBlocked(blocked);
                    if (blocked) return;
                    if (!note) press(i, row, []);
                    const count = counts[division][i];
                    setPanel({ row, anchor, field: { t: note?.t ?? t, place: `${beat + 1}${count ? ' ' + count : ''}` } });
                  })}
                />
              );
            })}
          </div>
        ))}
      </div>
      {taps && panel && (!panel.field || selected) && (
        <DrumChoices
          anchor={panel.anchor}
          row={panel.row}
          close={() => setPanel(undefined)}
          target={panel.field && selected ? {
            note: selected,
            place: panel.field.place,
            change: ([kind, ...also], signs) => say([{
              say: 'is', bar: range, t: selected.t, kind, ...(also.length && { also }), signs,
            }]),
            remove: () => say([{ say: 'not', bar: range, t: selected.t, kind: panel.row.family }]),
          } : {
            tap: tapFor(panel.row),
            select: choice => setTap(panel.row.family, choice),
          }}
        />
      )}
    </div>
  );
}
