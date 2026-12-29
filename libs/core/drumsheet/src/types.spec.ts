import { describe, expect, it } from 'vitest';
import type {
  DrumSheet,
  Hit,
  SheetAnswer,
  SheetBar,
  SheetBeat,
  SheetMark,
  SheetNews,
  SheetNote,
  SheetPlace,
} from './types';

describe('drumsheet shared types', () => {
  it('models hits, news, answers, and every mark kind', () => {
    const hit: Hit = [63.42, 'snare', 0.71, 0.93];
    const news: SheetNews = { state: 'ready', run: 'run-1', marksAt: 1000 };
    const marks: SheetMark[] = [
      { id: 'm1', at: 100, base: 'run-1', bar: [62, 64], say: 'is', t: 63.42, kind: 'snare' },
      { id: 'm2', at: 200, base: 'run-1', bar: [62, 64], say: 'not', t: 63.42, kind: 'hihat' },
      {
        id: 'm3',
        at: 300,
        base: 'run-1',
        bar: [62, 64],
        say: 'right',
        notes: [[63.42, 'snare']],
      },
      { id: 'm4', at: 400, base: 'run-1', bar: [0, 200], say: 'draft' },
      { id: 'm5', at: 500, base: 'run-1', bar: [62, 64], say: 'undo', of: 'm4' },
    ];
    const answer: SheetAnswer = {
      state: news.state,
      run: news.run,
      hits: [hit],
      doubt: null,
      marks,
      marksAt: news.marksAt,
    };

    expect(answer.hits[0]).toEqual([63.42, 'snare', 0.71, 0.93]);
    expect(answer.marks.map((m) => m.say)).toEqual(['is', 'not', 'right', 'draft', 'undo']);
  });

  it('models DrumSheet hierarchy down to notes', () => {
    const note: SheetNote = { t: 1.0, kind: 'kick', sure: true };
    const place: SheetPlace = { notes: [note] };
    const beat: SheetBeat = { t: 1.0, places: [place] };
    const bar: SheetBar = { number: 1, from: 1.0, to: 3.0, steady: true, beats: [beat] };
    const sheet: DrumSheet = { unit: 4, bars: [bar] };

    expect(sheet.unit).toBe(4);
    expect(sheet.bars[0].beats[0].places[0].notes[0].kind).toBe('kick');
  });
});
