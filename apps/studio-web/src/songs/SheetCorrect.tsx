import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  activeMarks, changesIn, correctionGrid, familyOf, inBar, likeBars, putBack, repeatIn, sharedSteps,
  type DrumSheet, type RepeatMark, type SheetBar, type SheetNote, type Sign,
} from '@tempodojo/core-drumsheet';
import type { SheetTools } from '../stem/useDrumSheet';
import { LouderSofter, Wedge, type SwellEdit, type SwellFocus } from './LouderSofter';
import { beatColumns, BeatGrid } from './BeatGrid';
import type { Choice, Family } from './drum-choices';
import { barCount, LikeBars } from './LikeBars';
import './sheet-correct.css';

export interface Correction {
  bar: number;
  beat: number;
  hearing: 'bar' | 'beat' | null;
  songRate: number;
  rate: number;
  onlyDrums: boolean;
}

interface SheetCorrectProps {
  sheet: DrumSheet;
  tools: SheetTools;
  at: Correction;
  time: () => number;
  onChange: (next: Correction | null) => void;
  onSwell?: (focus: SwellFocus | null) => void;
}

function firstGrey(bar: SheetBar): number {
  return bar.beats.findIndex(beat => beat.places.some(place => place.notes.some(note => !note.sure)));
}

interface OpenBar {
  index: number;
  before: SheetBar;
  original: SheetNote[];
  edits: number[];
}

function notesIn(bar: SheetBar, tools: SheetTools) {
  const notes = bar.beats.flatMap(beat => beat.places.flatMap(place => place.notes));
  // Rounding may hide a correction or print it across the bar line.
  if (tools.writes) {
    for (const note of tools.corrections ?? []) {
      if (!inBar(note.t, [bar.from, bar.to])) continue;
      const index = notes.findIndex(item => item.t === note.t && item.kind === note.kind);
      if (index < 0) notes.push(note);
      // Drums rounded onto one stem can have separate recorded times.
      else if (notes[index].also?.some(kind => !note.also?.includes(kind))) notes[index] = note;
    }
  }
  return notes;
}

function offerFor(sheet: DrumSheet, tools: SheetTools, source: OpenBar) {
  const { marks } = tools;
  const { index, before, edits } = source;
  const current = sheet.bars[index];
  const live = activeMarks(marks).filter(mark =>
    (mark.say === 'is' || mark.say === 'not') && edits.includes(mark.at),
  );
  const said = (say: 'is' | 'not', note: SheetNote) => live.some(mark =>
    mark.say === say && mark.t === note.t && familyOf(mark.kind) === familyOf(note.kind),
  );
  // Approving the bar also turns its grey notes white. Only copy explicit taps.
  const changes = changesIn(before, current).filter(({ after, before }) => {
    return after ? said('is', after) : before && said('not', before);
  });
  const options = likeBars(sheet, marks, index, before, changes);
  const range: [number, number] = [current.from, current.to];
  const first: RepeatMark[] = live.map(({ id }) => ({ say: 'undo', bar: range, of: id }));
  // Other bars use beat shares. Here even a replacement in the same cell
  // must keep its exact time and kind, so remove the old hit before adding it.
  const old = source.original;
  const now = notesIn(current, tools);
  const same = (note: SheetNote) => (other: SheetNote) => other.t === note.t && other.kind === note.kind;
  for (const note of old) {
    if (said('not', note) && !now.some(same(note))) {
      first.push({ say: 'not', bar: range, t: note.t, kind: note.kind });
    }
  }
  for (const note of now) {
    const previous = old.find(same(note));
    if (said('is', note) && (!previous?.sure || changes.some(change => change.after === note) ||
        previous.also?.join() !== note.also?.join() || previous.signs?.join() !== note.signs?.join())) {
      const stroke = live.some(mark => mark.say === 'is' && mark.t === note.t &&
        familyOf(mark.kind) === familyOf(note.kind) && mark.signs !== undefined);
      first.push({ say: 'is', bar: range, t: note.t, kind: note.kind,
        ...(note.also && { also: note.also }), ...(stroke && { signs: note.signs ?? [] }) });
    }
  }
  return { options, changes, first, index };
}

export function SheetCorrect({ sheet, tools, at, time, onChange, onSwell }: SheetCorrectProps) {
  const done = useRef<HTMLButtonElement>(null);
  const [taps, setTaps] = useState<Partial<Record<Family, Choice>>>({});
  const [divisions, setDivisions] = useState<Record<number, number>>({});
  const [swell, setSwell] = useState<SwellEdit>();
  const swellButton = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  useEffect(() => {
    if (wasOpen.current && !swell) swellButton.current?.focus({ preventScroll: true });
    wasOpen.current = !!swell;
  }, [swell]);
  if (swell && !tools.writes) setSwell(undefined);
  const [hint, setHint] = useState<string>();
  const opened = useRef(new Map<number, OpenBar>());
  const [source, setSource] = useState<OpenBar>();
  const [list, setList] = useState<{ origin: Correction; step?: number }>();
  const [result, setResult] = useState<{ at: number; left: number[] }>();
  const origin = list?.origin ?? at;
  const bar = sheet.bars[origin.bar];
  const { marks } = tools;
  const steps = useMemo(() => sharedSteps(sheet, marks), [sheet, marks]);
  const offer = useMemo(() => source && sheet.bars[source.index] && offerFor(sheet, tools, source),
    [sheet, tools, source]);
  const immediate = steps.find(step => step.at === result?.at && step.bars.every(item => item.state === 'on'));
  const shared = immediate ?? steps.find(step => step.bars.some(item => item.bar === origin.bar && item.state === 'on'));
  const review = steps.find(step => step.at === list?.step);

  useEffect(() => {
    if (!opened.current.has(origin.bar)) {
      opened.current.set(origin.bar, { index: origin.bar, before: bar, original: notesIn(bar, tools), edits: [] });
    }
  }, [origin.bar, bar, tools]);

  const close = useCallback(() => {
    setList(undefined);
    onChange(list ? { ...list.origin, hearing: null } : null);
  }, [list, onChange]);
  useEffect(() => {
    if (!list) done.current?.focus({ preventScroll: true });
  }, [list]);
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      if (swell) setSwell(undefined);
      else close();
    };
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [close, swell]);

  const open = (index: number, beat = 0) => {
    setHint(undefined);
    setList(undefined);
    if (index !== origin.bar) {
      setResult(undefined);
      if (!swell) setDivisions({});
    }
    onChange({ ...origin, bar: index, beat, hearing: list ? null : origin.hearing });
  };

  const showList = (step?: number) => {
    setDivisions({});
    if (step !== undefined) setResult(undefined);
    setList({ origin: at, step });
    onChange({ ...at, hearing: null });
  };

  const apply = (chosen: number[]) => {
    if (!offer) return;
    const repeated = repeatIn(sheet, chosen, offer.changes);
    // A mixed edit can have fitting notes as well as a triplet mismatch.
    const skipped = new Set(repeated.left.map(item => sheet.bars[item.bar].from));
    const copies = repeated.marks.filter(mark => !skipped.has(mark.bar[0]));
    const left = repeated.left.map(item => sheet.bars[item.bar].number);
    // On an older STEM a grey tap can still confirm simultaneous drums.
    // Naming just the family keeps all of them without using newer fields.
    const step = [...offer.first, ...copies];
    const stamp = tools.say(tools.writes ? step : step.map((mark): RepeatMark =>
      mark.say === 'is' && (mark.also || mark.signs)
        ? { say: 'is', bar: mark.bar, t: mark.t, kind: familyOf(mark.kind) }
        : mark));
    if (stamp === undefined) return;
    for (const index of [offer.index, ...chosen]) {
      if (!skipped.has(sheet.bars[index].from)) opened.current.delete(index);
    }
    setSource(undefined);
    setResult({ at: stamp, left });
    close();
  };

  const undo = () => {
    setHint(undefined);
    setResult(undefined);
    if (list) close();
    if (swell) setSwell({ way: swell.way });
    tools.undo();
  };

  const undoAll = () => {
    if (!immediate) return;
    tools.say(putBack(sheet, marks, immediate.at, immediate.bars.map(item => item.bar)));
    setResult(undefined);
    setHint(undefined);
  };

  const rates = [...new Set([1, 0.75, 0.5, at.songRate])];
  const listen = (part: 'bar' | 'beat', label: string) => {
    const active = at.hearing === part;
    return (
      <button type="button" aria-pressed={active} onClick={() => onChange({ ...at, hearing: active ? null : part })}>
        {active ? '❚❚' : '▶'} {label}
      </button>
    );
  };

  const right = () => {
    setResult(undefined);
    const notes: [number, string][] = [];
    const signs: [number, Sign[]][] = [];
    const range: [number, number] = [bar.from, bar.to];
    for (const note of notesIn(bar, tools)) {
      if (note.signs?.length) signs.push([notes.length, note.signs]);
      notes.push([note.t, note.kind]);
      if (tools.writes) for (const kind of note.also ?? []) notes.push([note.t, kind]);
    }
    tools.say([{ say: 'right', bar: range, notes, ...(tools.writes && { signs }) }]);
    // Wrap once so starting halfway through a song doesn't skip earlier grey notes.
    for (let offset = 1; offset < sheet.bars.length; offset++) {
      const index = (at.bar + offset) % sheet.bars.length;
      const beat = firstGrey(sheet.bars[index]);
      if (beat >= 0) {
        open(index, beat);
        return;
      }
    }
    setHint('No grey notes left.');
  };

  const header = (
    <div className="correct-head">
      <button type="button" ref={done} aria-label={list || swell ? 'Done correcting' : undefined} onClick={() => onChange(null)}>Done</button>
      <div className="correct-bar">
        <button type="button" aria-label="Previous bar" disabled={origin.bar === 0} onClick={() => open(origin.bar - 1)}>‹</button>
        <strong aria-live="polite">Bar {bar.number}</strong>
        <button type="button" aria-label="Next bar" disabled={origin.bar + 1 === sheet.bars.length} onClick={() => open(origin.bar + 1)}>›</button>
      </div>
      <button type="button" disabled={!tools.canUndo} onClick={undo}>
        <svg viewBox="0 0 20 20" aria-hidden="true">
          <path d="M7 4 2 9l5 5M2 9h9a6 6 0 0 1 6 6" />
        </svg>
        Undo
      </button>
    </div>
  );

  if (list) {
    return (
      <>
        {header}
        <LikeBars
          sheet={sheet} tools={tools} options={offer?.options} changes={offer?.changes} step={review}
          hearing={!!at.hearing}
          preview={(bar, play) => onChange({ ...at, bar, beat: 0, hearing: play ? 'bar' : null })}
          apply={apply} close={close}
        />
      </>
    );
  }

  const current = bar.beats[at.beat];
  const grid = beatColumns(bar, at.beat, divisions[current.t], tools.writes ? tools.corrections : undefined);
  return (
    <>
      {header}
      {hint && <p className="correct-finished" role="status">{hint}</p>}
      <div className="correct-hearing">
        {listen('bar', 'Bar')}
        {listen('beat', `Beat ${at.beat + 1}`)}
        <button type="button" onClick={() => onChange({ ...at, rate: rates[(rates.indexOf(at.rate) + 1) % rates.length] })}>
          Speed {Math.round(at.rate * 100)}%
        </button>
        <button type="button" aria-pressed={at.onlyDrums} onClick={() => onChange({ ...at, onlyDrums: !at.onlyDrums })}>
          Only drums
        </button>
      </div>
      {swell ? (
        <LouderSofter
          sheet={sheet} bar={at.bar} beat={at.beat} {...grid} divisions={divisions}
          edit={swell} setEdit={setSwell} onGo={open} onSwell={onSwell}
          say={tools.say} close={() => setSwell(undefined)}
        />
      ) : (
        <>
          {offer?.options.length ? (
            <div className="correct-offer">
              {offer.index === at.bar ? (
                <div>
                  <strong>{barCount(offer.options.length)} {offer.options.length === 1 ? 'looks' : 'look'} like this one.</strong>
                  <div>Same change there?</div>
                </div>
              ) : (
                <strong>Bar {sheet.bars[offer.index].number}: {barCount(offer.options.length)} {offer.options.length === 1 ? 'looks' : 'look'} like it.</strong>
              )}
              <button type="button" onClick={() => showList()}>Choose bars</button>
            </div>
          ) : shared && (
            <div className="correct-offer">
              <strong role="status">{immediate ? `${barCount(immediate.bars.length)} changed`
                : `Changed together with ${barCount(shared.bars.length - 1)}`}</strong>
              <button type="button" onClick={() => showList(shared.at)}>See bars</button>
              {immediate && <button type="button" onClick={undoAll}>Undo all</button>}
            </div>
          )}
          {!!result?.left.length && (
            <p className="correct-left" role="status">
              {[`Changed ${barCount(immediate?.bars.length ?? 1)}.`,
                ...result.left.map(number => `Bar ${number} has triplets there and was left out.`)].join(' ')}
            </p>
          )}
          <BeatGrid
            taps={tools.writes ? taps : undefined}
            grid={grid}
            onDivide={division => setDivisions({ ...divisions, [current.t]: division })}
            hits={tools.hits}
            onBlocked={blocked => setHint(blocked ? 'Too close to the note next to it.' : undefined)}
            setTap={(family, choice) => setTaps({ ...taps, [family]: choice })}
            time={at.hearing ? time : null}
            key={bar.from}
            bar={bar}
            beat={at.beat}
            onBeat={beat => open(at.bar, beat)}
            say={notes => {
              const stamp = tools.say(notes);
              // After entering conflicting subdivisions, follow the engraved grid.
              if (stamp !== undefined && sheet.unit === 4 && divisions[current.t]) {
                const shares = [...(tools.corrections ?? []), ...notes.filter(note => note.say === 'is')]
                  .filter(note => tools.byHand?.(note))
                  .map(note => (note.t - current.t) / grid.span)
                  .filter(x => x >= 0 && x < 1);
                if (correctionGrid(shares) === 'mixed') {
                  const next = { ...divisions };
                  delete next[current.t];
                  setDivisions(next);
                }
              }
              const currentBar = opened.current.get(at.bar);
              if (stamp === undefined || !currentBar) return;
              const next = { ...currentBar, edits: [...currentBar.edits, stamp] };
              opened.current.set(at.bar, next);
              setSource(next);
              setResult(undefined);
              setHint(undefined);
            }}
          />
          <div className="correct-actions">
            {tools.writes && (
              <button type="button" ref={swellButton} className="swell-open" onClick={() => {
                setHint(undefined);
                setSwell({ way: 'louder' });
              }}>
                <Wedge way="louder" />Louder, softer
              </button>
            )}
            <button type="button" onClick={right}>Bar is right</button>
          </div>
        </>
      )}
    </>
  );
}
