import { useEffect, useRef } from 'react';
import { familyOf, ROUNDING_SEC, setSwell, type DrumSheet, type Swell } from '@tempodojo/core-drumsheet';
import type { SheetTools } from '../stem/useDrumSheet';
import { BeatChoices, beatColumns } from './BeatGrid';
import { ROWS } from './drum-choices';
import './louder-softer.css';

export interface SwellFocus { from: number; to?: number }
type Endpoint = 'from' | 'to';

export interface SwellEdit {
  way: Swell['way'];
  focus?: SwellFocus;
  moving?: Endpoint;
  message?: string;
}

interface LouderSofterProps extends ReturnType<typeof beatColumns> {
  sheet: DrumSheet;
  bar: number;
  beat: number;
  divisions: Record<number, number>;
  edit: SwellEdit;
  setEdit: (edit: SwellEdit) => void;
  onGo: (bar: number, beat: number) => void;
  onSwell?: (focus: SwellFocus | null) => void;
  say: SheetTools['say'];
  close: () => void;
}

export function Wedge({ way }: { way: Swell['way'] }) {
  return (
    <svg viewBox="0 0 22 10" aria-hidden="true">
      <path d={way === 'louder' ? 'M21 1 1 5l20 4' : 'M1 1l20 4L1 9'} />
    </svg>
  );
}

function sameTime(t: number, other?: number) {
  return other !== undefined && Math.abs(t - other) <= ROUNDING_SEC;
}

function locate(sheet: DrumSheet, t: number) {
  const index = sheet.bars.findIndex(item => item.to > t);
  const bar = index < 0 ? sheet.bars.length - 1 : index;
  const measure = sheet.bars[bar];
  let beat = 0;
  while (measure.beats[beat + 1]?.t <= t) beat++;
  return { bar, measure, beat };
}

function count(beat: number, labels: string[], i: number) {
  const suffix = i > 0 && labels.length > 4 ? `place ${i + 1} of ${labels.length}` : labels[i];
  return suffix ? `${beat + 1} ${suffix}` : String(beat + 1);
}

export function LouderSofter({
  sheet, bar, beat, divisions, division, columns, labels, columnTime, edit, setEdit, onGo, onSwell, say, close,
}: LouderSofterProps) {
  const measure = sheet.bars[bar];
  const firstColumn = useRef<HTMLButtonElement>(null);
  useEffect(() => { firstColumn.current?.focus({ preventScroll: true }); }, []);
  const swells = sheet.swells ?? [];
  const { focus, moving = 'to' } = edit;
  const selected = swells.find(item => sameTime(item.from, focus?.from) && sameTime(item.to, focus?.to));
  const way = selected?.way ?? edit.way;
  const marked = swells.some(item => item.from < measure.to && item.to > measure.from);

  useEffect(() => {
    if (focus?.to !== undefined && !selected) setEdit({ way });
  }, [focus, selected, setEdit, way]);
  useEffect(() => {
    onSwell?.(focus ?? null);
    return () => onSwell?.(null);
  }, [focus, onSwell]);

  const message = edit.message ?? (selected
    ? `Tap a note to move the ${moving === 'from' ? 'start' : 'end'}.`
    : focus ? 'Now tap where it ends. ‹ › change bar.'
    : marked ? 'Tap where it starts, or a marked one.' : 'Tap the note where it starts.');

  const save = (next: Swell | null, endpoint: Endpoint = 'to') => {
    const marks = setSwell(selected ?? null, next, t => {
      const { measure } = locate(sheet, t);
      return [measure.from, measure.to];
    });
    if (say(marks) === undefined) return;
    if (!next) firstColumn.current?.focus({ preventScroll: true });
    setEdit(next
      ? { way: next.way, focus: { from: next.from, to: next.to }, moving: endpoint }
      : { way, message: 'Removed. Undo brings it back.' });
  };

  const pick = (t: number) => {
    if (!focus) {
      // The end itself can start a touching wedge.
      const current = swells.find(item => item.from <= t + ROUNDING_SEC && t < item.to - ROUNDING_SEC);
      setEdit(current
        ? { way: current.way, focus: { from: current.from, to: current.to } }
        : { way, focus: { from: t } });
      return;
    }
    if (sameTime(t, selected?.[moving])) return;
    const fixed = selected && moving === 'from' ? selected.to : focus.from;
    if (sameTime(t, fixed)) {
      setEdit({ ...edit, message: 'Start and end need two notes.' });
      return;
    }
    save({ from: Math.min(fixed, t), to: Math.max(fixed, t), way }, selected && t < fixed ? 'from' : 'to');
  };

  const endpoint = (key: Endpoint, title: string) => {
    const t = focus?.[key];
    const at = t === undefined ? undefined : locate(sheet, t);
    let label = '–';
    if (at && t !== undefined) {
      const start = at.measure.beats[at.beat].t;
      const grid = beatColumns(at.measure, at.beat, divisions[start]);
      const index = Math.min(grid.division - 1, Math.round((t - start) * grid.division / grid.span));
      label = `bar ${at.measure.number}, ${count(at.beat, grid.labels, index)}`;
    }
    return (
      <button type="button" disabled={!selected} aria-pressed={!!selected && moving === key} onClick={() => {
        if (!at) return;
        setEdit({ way, focus, moving: key });
        onGo(at.bar, at.beat);
      }}>
        {title} <small>{label}</small>
      </button>
    );
  };

  const style = { gridTemplateColumns: `repeat(${division}, minmax(0, 1fr))` };
  return (
    <div className="beat-editor louder-softer">
      <BeatChoices bar={measure} beat={beat} onBeat={i => onGo(bar, i)} />
      <p role="status">{message}</p>
      <div className="swell-counts" style={style} aria-hidden="true">
        {labels.map((label, i) => <span key={i}>{label || beat + 1}</span>)}
      </div>
      <div className="swell-columns" style={style}>
        {columns.map((notes, i) => {
          const t = columnTime(i);
          const edge = sameTime(t, focus?.from) ? 'Start' : sameTime(t, focus?.to) ? 'End' : '';
          const inside = !focus ? swells.some(item => item.from <= t + ROUNDING_SEC && t <= item.to + ROUNDING_SEC)
            : selected && selected.from < t && t < selected.to;
          const suffix = edge === 'Start' ? ', starts here' : edge ? ', ends here' : '';
          return (
            <button key={i} ref={i === 0 ? firstColumn : undefined} type="button" className={edge ? 'endpoint' : inside ? 'marked' : undefined}
              aria-label={`bar ${measure.number}, ${count(beat, labels, i)}${suffix}`} onClick={() => pick(t)}>
              {ROWS.map(row => <span key={row.family}
                className={notes.some(note => familyOf(note.kind) === row.family) ? 'hit' : undefined} />)}
              {edge && <em>{edge}</em>}
            </button>
          );
        })}
      </div>
      <div className="swell-keys">
        {(['louder', 'softer'] as const).map(direction => (
          <button type="button" key={direction} aria-pressed={way === direction} onClick={() => {
            if (direction === way) return;
            if (selected) save({ ...selected, way: direction }, moving);
            else setEdit({ ...edit, way: direction });
          }}>
            <Wedge way={direction} />{direction === 'louder' ? 'Louder' : 'Softer'}
          </button>
        ))}
        {endpoint('from', 'Start')}
        {endpoint('to', 'End')}
        {selected && <button type="button" onClick={() => save(null)}>Remove</button>}
        <button type="button" className={selected ? undefined : 'wide'} onClick={close}>
          {focus && !selected ? 'Cancel' : 'Done'}
        </button>
      </div>
    </div>
  );
}
