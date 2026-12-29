import { describe, expect, it } from 'vitest';
import { steadyBars, type Bars } from './bars';
import { withMarks, type MarkedNote } from './marks';
import { buildSheet, GRID_CUT_SEC, SURE_CUT } from './sheet';
import type { Hit, SheetMark } from './types';

function makeBars(count: number, beatCount = 4, span = 0.5, unit: 4 | 8 = 4, start = 0): Bars {
  const list: Bars['list'] = [];
  let t = start;
  for (let i = 0; i < count; i++) {
    const beats: number[] = [];
    for (let b = 0; b < beatCount; b++) {
      beats.push(t);
      t += span;
    }
    list.push({ from: beats[0], to: t, steady: true, beats });
  }
  return { unit, list };
}

function note(t: number, kind: string, sure = 0.9, said = false): MarkedNote {
  return { t, kind, sure, said };
}

describe('buildSheet constants', () => {
  it('uses the measured thresholds from rules.md', () => {
    expect(SURE_CUT).toBe(0.7);
    expect(GRID_CUT_SEC).toBe(0.045);
  });
});

describe('buildSheet', () => {
  it('gives a beat without notes one empty place', () => {
    const bars = makeBars(1, 4, 0.5, 4, 0);
    const sheet = buildSheet([note(0.0, 'kick')], bars);

    expect(sheet.bars).toHaveLength(1);
    expect(sheet.bars[0].number).toBe(1);
    expect(sheet.bars[0].beats[0].places).toEqual([{ notes: [{ t: 0.0, kind: 'kick', sure: true }] }]);
    expect(sheet.bars[0].beats[1].places).toEqual([{ notes: [] }]);
    expect(sheet.bars[0].beats[2].places).toEqual([{ notes: [] }]);
    expect(sheet.bars[0].beats[3].places).toEqual([{ notes: [] }]);
  });

  it('detects triplets (3 places), 16ths (4 places), sextuplets (6 places), and 32nds (8 places)', () => {
    const span = 0.6; // 100 BPM
    const bars = makeBars(1, 4, span, 4, 0);

    // Beat 0 [0, 0.6): triplets at 0, 0.2, 0.4
    // Beat 1 [0.6, 1.2): 16ths at 0.6, 0.75, 0.9, 1.05
    // Beat 2 [1.2, 1.8): sextuplets at 1.2 + k * 0.1 (k = 0..5)
    // Beat 3 [1.8, 2.4): 32nds at 1.8 + k * 0.075 (k = 0..7)
    const notes: MarkedNote[] = [
      note(0.0, 'snare'),
      note(0.2, 'snare'),
      note(0.4, 'snare'),

      note(0.6, 'hihat'),
      note(0.75, 'hihat'),
      note(0.9, 'hihat'),
      note(1.05, 'hihat'),

      ...Array.from({ length: 6 }, (_, k) => note(1.2 + k * 0.1, 'tom.high')),
      ...Array.from({ length: 8 }, (_, k) => note(1.8 + k * 0.075, 'snare')),
    ];

    const sheet = buildSheet(notes, bars);
    const beats = sheet.bars[0].beats;
    expect(beats[0].places).toHaveLength(3);
    expect(beats[1].places).toHaveLength(4);
    expect(beats[2].places).toHaveLength(6);
    expect(beats[3].places).toHaveLength(8);
    expect(beats[0].places.every((p) => p.notes.length === 1)).toBe(true);
    expect(beats[3].places.every((p) => p.notes.length === 1)).toBe(true);
  });

  it('caps 6/8 beats (unit 8) at 4 places per eighth-note beat', () => {
    const bars = makeBars(1, 6, 0.6, 8, 0);
    const notes = Array.from({ length: 8 }, (_, k) => note(k * 0.075, 'snare'));
    const sheet = buildSheet(notes, bars);
    expect(sheet.unit).toBe(8);
    expect(sheet.bars[0].beats[0].places.length).toBeLessThanOrEqual(4);
  });

  it('merges two hits of one family in one place by nearer then surer, keeping distinct families', () => {
    const bars = makeBars(1, 4, 0.5, 4, 0);
    const notes: MarkedNote[] = [
      // Beat 0: two kicks near 0.0 -> 0.01 is nearer than 0.03
      note(0.03, 'kick', 0.99, false),
      note(0.01, 'kick', 0.8, false),
      // Different family at same place -> both kept
      note(0.0, 'hihat.closed', 0.9, false),
      // Beat 1 (t=0.5): equal distance 0.01 -> surer wins
      note(0.49, 'snare', 0.5, false),
      note(0.51, 'snare', 0.92, false),
    ];

    const sheet = buildSheet(notes, bars);
    expect(sheet.bars[0].beats[0].places[0].notes).toEqual([
      { t: 0.0, kind: 'hihat.closed', sure: true },
      { t: 0.01, kind: 'kick', sure: true },
    ]);
    expect(sheet.bars[0].beats[1].places[0].notes).toEqual([
      { t: 0.51, kind: 'snare', sure: true },
    ]);
  });

  it('applies sure = said || (sure >= 0.7 && distance <= 45 ms)', () => {
    const bars = makeBars(1, 4, 0.6, 4, 0);
    const notes: MarkedNote[] = [
      // Beat 0 (0.0): sure 0.70, dist 40 ms -> sure
      note(0.04, 'kick', 0.7, false),
      // Beat 1 (0.6): sure 0.69, dist 0 ms -> unsure
      note(0.6, 'snare', 0.69, false),
      // Beat 2 (1.2): sure 0.95, dist 50 ms -> unsure (Wait: keep beat 2 at 1 place by staying < 0.06? No, 50 ms > 43 ms tol, wait: at 1.25 only 1 pt has err(2)=0.25 > err(1)=0.05 so best stays 1!)
      note(1.25, 'kick', 0.95, false),
      // Beat 3 (1.8): said = true overrides both low sure and > 45 ms distance
      note(1.85, 'snare', 0.2, true),
    ];

    const sheet = buildSheet(notes, bars);
    expect(sheet.bars[0].beats[0].places[0].notes[0].sure).toBe(true);
    expect(sheet.bars[0].beats[1].places[0].notes[0].sure).toBe(false);
    expect(sheet.bars[0].beats[2].places[0].notes[0].sure).toBe(false);
    expect(sheet.bars[0].beats[3].places[0].notes[0].sure).toBe(true);
  });

  it('carries a hit quantized to the end of a beat forward to the next beat place 0', () => {
    const bars = makeBars(2, 4, 0.5, 4, 0);
    // Bar 1 beat 4 is [1.5, 2.0); a hit at 1.99 snaps to bar 2 beat 1 (t=2.0) place 0.
    const sheet = buildSheet([note(1.99, 'cymbal.crash', 0.95)], bars);

    expect(sheet.bars[0].beats[3].places).toEqual([{ notes: [] }]);
    expect(sheet.bars[1].beats[0].places[0].notes).toEqual([
      { t: 1.99, kind: 'cymbal.crash', sure: true },
    ]);
  });

  it('numbers a pickup bar 0 and the first whole bar 1', () => {
    const felt: [number, 0 | 1][] = [
      [0.5, 0],
      [1.0, 0],
      [1.5, 1],
      [2.0, 0],
      [2.5, 0],
      [3.0, 0],
      [3.5, 1],
      [4.0, 0],
      [4.5, 0],
      [5.0, 0],
    ];
    const bars = steadyBars(felt, 6);
    expect(bars).not.toBeNull();
    if (!bars) return;

    const sheet = buildSheet([note(1.0, 'snare'), note(1.5, 'kick')], bars);
    expect(sheet.bars.map((b) => b.number)).toEqual([0, 1, 2]);
    expect(sheet.bars[0].beats).toHaveLength(2);
    expect(sheet.bars[0].beats[1].places[0].notes[0].kind).toBe('snare');
    expect(sheet.bars[1].beats[0].places[0].notes[0].kind).toBe('kick');
  });

  it('preserves old marks cleanly when bars are repaired', () => {
    const hits: Hit[] = [
      [2.0, 'kick', 0.9, 0.9],
      [2.5, 'snare', 0.8, 0.4],
      [3.0, 'hihat', 0.8, 0.9],
    ];
    // Marks recorded under an earlier shifted bar boundary [1.8, 3.8]
    const oldMarks: SheetMark[] = [
      { id: 'm1', at: 100, base: 'run-1', bar: [1.8, 3.8], say: 'is', t: 2.5, kind: 'snare' },
      { id: 'm2', at: 200, base: 'run-1', bar: [1.8, 3.8], say: 'not', t: 3.0, kind: 'hihat' },
    ];
    const repairedBars = makeBars(2, 4, 0.5, 4, 0); // bar 2 is [2.0, 4.0]
    const sheet = buildSheet(withMarks(hits, oldMarks), repairedBars);

    expect(sheet.bars[1].beats[0].places[0].notes).toEqual([{ t: 2.0, kind: 'kick', sure: true }]);
    expect(sheet.bars[1].beats[1].places[0].notes).toEqual([{ t: 2.5, kind: 'snare', sure: true }]);
    expect(sheet.bars[1].beats[2].places[0].notes).toEqual([]);
  });
});
