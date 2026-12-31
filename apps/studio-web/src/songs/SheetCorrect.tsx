import { useEffect, useRef, useState } from 'react';
import type { DrumSheet, SheetBar } from '@tempodojo/core-drumsheet';
import type { SheetTools } from '../stem/useDrumSheet';
import { BeatGrid } from './BeatGrid';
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
}

function firstGrey(bar: SheetBar): number {
  return bar.beats.findIndex(beat => beat.places.some(place => place.notes.some(note => !note.sure)));
}

export function SheetCorrect({ sheet, tools, at, time, onChange }: SheetCorrectProps) {
  const done = useRef<HTMLButtonElement>(null);
  const [finished, setFinished] = useState(false);
  const bar = sheet.bars[at.bar];

  useEffect(() => {
    done.current?.focus({ preventScroll: true });
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      onChange(null);
    };
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [onChange]);

  const open = (index: number, beat = 0) => {
    setFinished(false);
    onChange({ ...at, bar: index, beat });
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
    const notes = bar.beats.flatMap(beat => beat.places.flatMap(place =>
      place.notes.map((note): [number, string] => [note.t, note.kind]),
    ));
    tools.say([{ say: 'right', bar: [bar.from, bar.to], notes }]);
    // Wrap once so starting halfway through a song doesn't skip earlier grey notes.
    for (let offset = 1; offset < sheet.bars.length; offset++) {
      const index = (at.bar + offset) % sheet.bars.length;
      const beat = firstGrey(sheet.bars[index]);
      if (beat >= 0) {
        open(index, beat);
        return;
      }
    }
    setFinished(true);
  };

  return (
    <>
      <div className="correct-head">
        <button type="button" ref={done} onClick={() => onChange(null)}>Done</button>
        <div className="correct-bar">
          <button type="button" aria-label="Previous bar" disabled={at.bar === 0} onClick={() => open(at.bar - 1)}>‹</button>
          <strong aria-live="polite">Bar {bar.number}</strong>
          <button type="button" aria-label="Next bar" disabled={at.bar + 1 === sheet.bars.length} onClick={() => open(at.bar + 1)}>›</button>
        </div>
        <button type="button" disabled={!tools.canUndo} onClick={() => { setFinished(false); tools.undo(); }}>
          <svg viewBox="0 0 20 20" aria-hidden="true">
            <path d="M7 4 2 9l5 5M2 9h9a6 6 0 0 1 6 6" />
          </svg>
          Undo
        </button>
      </div>
      {finished && <p className="correct-finished" role="status">No grey notes left.</p>}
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
      <BeatGrid
        time={at.hearing ? time : null}
        key={bar.from}
        bar={bar}
        beat={at.beat}
        onBeat={beat => open(at.bar, beat)}
        say={marks => { setFinished(false); tools.say(marks); }}
      />
      <div className="correct-actions">
        <button type="button" onClick={right}>Bar is right</button>
      </div>
    </>
  );
}
