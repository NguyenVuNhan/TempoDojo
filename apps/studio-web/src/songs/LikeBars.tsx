import { useEffect, useMemo, useRef, useState } from 'react';
import {
  changeAgain, changesIn, familyOf, putBack,
  type DrumSheet, type LikeBar, type NoteChange, type SharedStep,
} from '@tempodojo/core-drumsheet';
import type { SheetTools } from '../stem/useDrumSheet';
import { EXTRA, kindsOf, LOUDNESS, ROWS, SIGNS } from './drum-choices';

export function barCount(n: number) {
  return `${n} ${n === 1 ? 'bar' : 'bars'}`;
}

function describe({ before, after, beat, share }: NoteChange, writes: boolean) {
  const family = familyOf(after?.kind ?? before?.kind ?? '');
  const row = ROWS.find(item => item.family === family);
  const name = row?.name ?? family;
  const action = !before ? 'added' : !after ? 'removed' : before.kind === after.kind ? 'made sure' : 'changed';
  const count = new Map([
    [0, ''], [1 / 4, ' e'], [1 / 2, ' &'], [3 / 4, ' a'], [1 / 3, ' trip'], [2 / 3, ' let'],
  ]).get(share);
  const division = Number.isInteger(share * 6) ? 6 : 8;
  const place = count ?? ` place ${Math.round(share * division) + 1} of ${division}`;
  const when = `at beat ${beat + 1}${place}`;
  const details: string[] = [];
  if (writes && row && after) {
    const kinds = kindsOf(after);
    if (!before || kindsOf(before).join() !== kinds.join()) {
      const drums = row.which.filter(item => kinds.includes(item.kind)).map(item => item.name);
      if (drums.length) details.push(drums.join(' + '));
    }
    for (const group of [LOUDNESS, EXTRA]) {
      const old = before?.signs?.find(sign => group.includes(sign));
      const next = after.signs?.find(sign => group.includes(sign));
      if (next !== old && next) details.push(SIGNS[next].name);
      else if (old && !next && !details.length) details.push(group === LOUDNESS ? 'Normal' : 'None');
    }
  }
  return details.length ? `${name} ${when}: ${details.join(', ')}` : `${name} ${action} ${when}`;
}

// Compare the step with its own cancellations already applied. Later edits, even
// restoring the whole step, must not change the description in an open list.
function stepChanges(step: SharedStep, { marks, sheetWith }: Pick<SheetTools, 'marks' | 'sheetWith'>) {
  const then = marks.filter(mark => mark.at <= step.at);
  const before = sheetWith(then.filter(mark => mark.at < step.at || mark.say === 'undo'));
  const after = sheetWith(then);
  if (!before || !after) return [];
  const changes = new Map<string, NoteChange>();
  for (const { bar } of step.bars) {
    for (const change of changesIn(before.bars[bar], after.bars[bar])) {
      const note = change.after ?? change.before;
      if (note) changes.set(`${change.beat}/${change.share}/${familyOf(note.kind)}`, change);
    }
  }
  return [...changes.values()];
}

interface LikeBarsProps {
  sheet: DrumSheet;
  tools: SheetTools;
  options?: LikeBar[];
  changes?: NoteChange[];
  step?: SharedStep;
  hearing: boolean;
  preview: (index: number, play: boolean) => void;
  apply: (bars: number[]) => void;
  close: () => void;
}

export function LikeBars({ sheet, tools, options = [], changes, step, hearing, preview, apply, close }: LikeBarsProps) {
  const [chosen, setChosen] = useState(() => options.filter(item => item.chosen).map(item => item.bar));
  const [selected, setSelected] = useState<number>();
  const [restored, setRestored] = useState<number>();
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => { first.current?.focus({ preventScroll: true }); }, []);
  const { marks, sheetWith, say, writes } = tools;
  const summary = useMemo(() => {
    const edits = step ? stepChanges(step, { marks, sheetWith }) : changes ?? [];
    return edits.length > 2 ? [`${edits.length} changes`] : edits.map(edit => describe(edit, writes));
  }, [step, changes, marks, sheetWith, writes]);
  const bars = step?.bars ?? options.map(({ bar }) => ({ bar, state: chosen.includes(bar) ? 'on' : 'back' }));
  // A fresh sync can remove a choice (for example, another device called it right).
  const included = bars.filter(item => item.state === 'on').map(item => item.bar);
  const state = bars.find(item => item.bar === selected)?.state;
  const number = selected === undefined ? undefined : sheet.bars[selected].number;

  const toggle = (bar: number) => {
    if (step) {
      const restore = state === 'on';
      say((restore ? putBack : changeAgain)(sheet, marks, step.at, [bar]));
      setRestored(restore ? sheet.bars[bar].number : undefined);
    } else {
      setChosen(state === 'on' ? chosen.filter(i => i !== bar) : [...chosen, bar]);
    }
  };

  return (
    <div className="like-bars">
      <div>
        <strong>{step ? 'Changed together' : 'Same change in these bars'}</strong>
        {summary.map((line, i) => <div key={i}>{line}</div>)}
      </div>
      <div className="like-options">
        {bars.map(({ bar, state }, index) => (
          <button
            type="button"
            key={bar}
            ref={index === 0 ? first : undefined}
            aria-pressed={state === 'on'}
            aria-current={selected === bar ? 'true' : undefined}
            aria-label={`Bar ${sheet.bars[bar].number}, ${state === 'on' ? 'chosen' : 'not chosen'}`}
            onClick={() => { setSelected(bar); preview(bar, true); }}
          >
            {sheet.bars[bar].number}
          </button>
        ))}
      </div>
      <div className="like-preview">
        {selected !== undefined && state && (
          <>
            <button type="button" onClick={() => preview(selected, !hearing)}>
              {hearing ? '❚❚' : '▶'} Bar {number}
            </button>
            {state === 'right' ? <span>You called bar {number} right.</span> : (
              <button type="button" onClick={() => toggle(selected)}>
                {step ? (state === 'on' ? `Put bar ${number} back` : 'Change it again')
                  : (state === 'on' ? 'Leave out' : 'Take in')}
              </button>
            )}
          </>
        )}
      </div>
      <div className="like-actions">
        {step ? (
          <>
            <button type="button" disabled={!included.length} onClick={() => {
              say(putBack(sheet, marks, step.at, included));
              setRestored(undefined);
            }}>Put all back</button>
            <button type="button" onClick={close}>Done</button>
          </>
        ) : (
          <>
            <button type="button" onClick={close}>Cancel</button>
            <button type="button" disabled={!included.length} onClick={() => apply(included)}>Change {barCount(included.length)}</button>
          </>
        )}
      </div>
      <div role="status">
        {step ? (
          <>
            {restored !== undefined && <div>Bar {restored} was put back.</div>}
            Your other corrections in these bars stay.
          </>
        ) : (
          <>Near bars are chosen already, far ones are not.<br />One Undo takes all of it back.</>
        )}
      </div>
    </div>
  );
}
