import { useEffect, useLayoutEffect, useRef } from 'react';
import type { SheetNote, Sign } from '@tempodojo/core-drumsheet';
import { EXTRA, kindsOf, LOUDNESS, SIGNS, type Choice, type DrumRow } from './drum-choices';

interface DrumChoicesProps {
  row: DrumRow;
  anchor: HTMLButtonElement;
  close: () => void;
  target:
    | { tap: Choice; select: (choice: Choice) => void }
    | {
        note: SheetNote;
        place: string;
        change: (kinds: string[], signs: Sign[]) => void;
        remove: () => void;
      };
}

export function DrumChoices({ row, anchor, target, close }: DrumChoicesProps) {
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    heading.current?.focus({ preventScroll: true });
    return () => anchor.focus({ preventScroll: true });
  }, [anchor]);
  useEffect(() => {
    const outside = (event: Event) => {
      // The field consumes this tap to dismiss the panel, without editing the note.
      if (event.target instanceof Element && event.target.closest('.beat-field')) return;
      if (event.target instanceof Node && !heading.current?.closest('section')?.contains(event.target)) close();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      close();
    };
    document.addEventListener('pointerdown', outside);
    window.addEventListener('keydown', escape, true);
    return () => {
      document.removeEventListener('pointerdown', outside);
      window.removeEventListener('keydown', escape, true);
    };
  }, [close]);

  const field = 'note' in target ? target : null;
  const selected = 'tap' in target ? [target.tap.kind] : kindsOf(target.note);
  const choose = (choice: Choice) => {
    if ('tap' in target) {
      target.select(choice);
      close();
      return;
    }
    const { note } = target;
    let kinds = [choice.kind];
    if (row.many) {
      const takingOff = selected.includes(choice.kind);
      if (takingOff && selected.length === 1 && note.sure) return;
      const next = takingOff ? selected.filter(kind => kind !== choice.kind) : [...selected, choice.kind];
      // Keep the row's order whichever drum was pressed first. The last stays on.
      const known = row.which.map(item => item.kind).filter(kind => next.includes(kind));
      if (known.length) kinds = known;
    } else if (choice.kind === 'snare' && note.kind !== 'snare') {
      kinds = ['snare.normal'];
    }
    target.change(kinds, note.signs ?? []);
  };

  const signGroup = (name: string, normal: string, group: readonly Sign[]) => {
    if (!field) return null;
    const options = group.filter(sign => row.signs.includes(sign));
    if (!options.length) return null;
    const { kind, also, signs = [] } = field.note;
    const active = signs.find(sign => group.includes(sign));
    const set = (sign?: Sign) => {
      const remaining = signs.filter(s => !group.includes(s));
      if (sign) remaining.push(sign);
      field.change([kind, ...(also ?? [])], remaining.sort((a, b) =>
        Number(EXTRA.includes(a)) - Number(EXTRA.includes(b))));
    };
    return (
      <div role="group" aria-label={name}>
        <h3>{name}</h3>
        <div className="drum-options" style={{ gridTemplateColumns: `repeat(${group.length + 1}, 1fr)` }}>
          <button type="button" aria-pressed={!active} onClick={() => set()}>{normal}</button>
          {options.map(sign => (
            <button type="button" key={sign} aria-pressed={active === sign} onClick={() => set(sign)}>
              {SIGNS[sign].name}
            </button>
          ))}
        </div>
      </div>
    );
  };

  const which = row.many ? 'Which one, or more at once' : row.family === 'snare' ? 'How it is hit' : 'Which one';
  return (
    <section className="drum-choices" aria-labelledby="drum-heading">
      <header>
        <h2 id="drum-heading" tabIndex={-1} ref={heading} onContextMenu={event => event.preventDefault()}>
          {field ? `${row.name} at ${field.place}` : `${row.name}: a tap writes`}
        </h2>
        <button type="button" onClick={close}>Done</button>
      </header>
      {!!row.which.length && (
        <div role="group" aria-label={field ? which : row.name}>
          {field && <h3>{which}</h3>}
          <div className="drum-options" style={{ gridTemplateColumns: `repeat(${row.which.length > 3 ? 2 : 3}, 1fr)` }}>
            {row.which.map(choice => (
              <button type="button" key={choice.kind} aria-pressed={selected.includes(choice.kind)}
                onClick={() => choose(choice)}>
                {choice.name}
              </button>
            ))}
          </div>
        </div>
      )}
      {field ? (
        <>
          {signGroup('Loudness', 'Normal', LOUDNESS)}
          {signGroup('Flam, drag or buzz', 'None', EXTRA)}
          <button type="button" onClick={() => { field.remove(); close(); }}>Remove this note</button>
        </>
      ) : <p>To change one field or add a stroke, press it and hold.</p>}
    </section>
  );
}
