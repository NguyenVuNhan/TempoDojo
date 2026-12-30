import { describe, expect, it } from 'vitest';
import {
  buildSheet,
  familyOf,
  GRID_CUT_SEC,
  lastMark,
  MERGE_WINDOW_SEC,
  ODD_BAR_PRICE,
  steadyBars,
  SURE_CUT,
  unsteadyShare,
  withMarks,
  type Hit,
  type SheetMark,
} from './index';

describe('core-drumsheet public API', () => {
  it('re-exports every function and constant for an end-to-end sheet build', () => {
    expect(ODD_BAR_PRICE).toBe(3);
    expect(SURE_CUT).toBe(0.7);
    expect(GRID_CUT_SEC).toBe(0.045);
    expect(MERGE_WINDOW_SEC).toBe(0.05);
    expect(familyOf('hihat.open')).toBe('hihat');

    const felt: [number, 0 | 1][] = [
      [0, 1],
      [0.5, 0],
      [1.0, 0],
      [1.5, 0],
      [2.0, 1],
      [2.5, 0],
      [3.0, 0],
      [3.5, 0],
    ];
    const bars = steadyBars(felt, 4.5);
    expect(bars).not.toBeNull();
    if (!bars) return;
    expect(unsteadyShare(bars)).toBe(0);

    const hits: Hit[] = [
      [0.0, 'kick', 0.9, 0.95],
      [0.5, 'snare', 0.6, 0.4],
    ];
    const marks: SheetMark[] = [
      { id: 'm1', at: 100, base: 'run-1', bar: [0, 2], say: 'is', t: 0.5, kind: 'snare' },
    ];
    expect(lastMark(marks)?.id).toBe('m1');

    const sheet = buildSheet(withMarks(hits, marks), bars);
    expect(sheet.unit).toBe(4);
    expect(sheet.bars).toHaveLength(2);
    expect(sheet.bars[0].beats[1].places[0].notes[0]).toEqual({
      t: 0.5,
      kind: 'snare',
      sure: true,
    });
  });
});
