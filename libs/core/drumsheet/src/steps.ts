import { activeMarks, compareMarks, EARLY_SEC, inBar } from './marks';
import type { RepeatMark } from './groove';
import type { DrumSheet, SheetMark } from './types';

export interface StepBar {
  bar: number;
  state: 'on' | 'back' | 'right';
}
export interface SharedStep {
  at: number;
  bars: StepBar[];
}

function locate(sheet: DrumSheet, t: number) {
  let lo = 0,
    hi = sheet.bars.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (t < sheet.bars[mid].from - EARLY_SEC) hi = mid;
    else lo = mid + 1;
  }
  return lo && t < sheet.bars[lo - 1].to - EARLY_SEC ? lo - 1 : -1;
}

/** Only the latest draft or right decision per bar can affect an earlier step. */
export function history(sheet: DrumSheet, marks: SheetMark[]) {
  const active = new Set<string>();
  const right = new Map<number, number>();
  const draft = new Map<number, number>();
  for (const mark of activeMarks(marks).reverse()) {
    if (mark.say === 'draft') {
      if (draft.size === sheet.bars.length) continue;
      const first = Math.max(0, locate(sheet, mark.bar[0]));
      for (let bar = first; bar < sheet.bars.length; bar++) {
        const { from, to } = sheet.bars[bar];
        if (from >= mark.bar[1]) break;
        if (!draft.has(bar) && inBar((from + to) / 2, mark.bar)) draft.set(bar, mark.at);
      }
    } else if (mark.say === 'right') {
      const bar = locate(sheet, (mark.bar[0] + mark.bar[1]) / 2);
      if (bar >= 0 && !right.has(bar) && !draft.has(bar)) right.set(bar, mark.at);
    } else active.add(mark.id);
  }
  return { active, right, draft };
}

export function sharedSteps(sheet: DrumSheet, marks: SheetMark[]): SharedStep[] {
  const { active, right, draft } = history(sheet, marks);
  const groups = new Map<number, Map<number, StepBar>>();
  for (const mark of marks) {
    if (mark.say !== 'is' && mark.say !== 'not') continue;
    const bar = locate(sheet, mark.t);
    if (bar < 0) continue;
    let group = groups.get(mark.at);
    if (!group) {
      group = new Map();
      groups.set(mark.at, group);
    }
    let entry = group.get(bar);
    if (!entry) {
      entry = {
        bar,
        state: (right.get(bar) ?? -Infinity) > mark.at ? 'right' : 'back',
      };
      group.set(bar, entry);
    }
    if (entry.state === 'back' && active.has(mark.id) && (draft.get(bar) ?? -Infinity) < mark.at)
      entry.state = 'on';
  }
  const steps: SharedStep[] = [];
  for (const [at, group] of groups) {
    if (group.size >= 2)
      steps.push({
        at,
        bars: [...group.values()].sort((a, b) => a.bar - b.bar),
      });
  }
  return steps.sort((a, b) => b.at - a.at);
}

function selected(sheet: DrumSheet, marks: SheetMark[], at: number, bars: number[], on: boolean) {
  const { active, right, draft } = history(sheet, marks);
  const wanted = new Set(bars);
  const ids = new Map<string, [number, number]>();
  for (const mark of marks) {
    if (mark.at !== at || (mark.say !== 'is' && mark.say !== 'not') || active.has(mark.id) !== on)
      continue;
    const bar = locate(sheet, mark.t);
    if (
      bar < 0 ||
      !wanted.has(bar) ||
      (right.get(bar) ?? -Infinity) > at ||
      (draft.get(bar) ?? -Infinity) > at
    )
      continue;
    const { from, to } = sheet.bars[bar];
    ids.set(mark.id, [from, to]);
  }
  return ids;
}

export function putBack(
  sheet: DrumSheet,
  marks: SheetMark[],
  at: number,
  bars: number[],
): RepeatMark[] {
  return Array.from(selected(sheet, marks, at, bars, true), ([of, bar]) => ({
    say: 'undo',
    bar,
    of,
  }));
}

export function changeAgain(
  sheet: DrumSheet,
  marks: SheetMark[],
  at: number,
  bars: number[],
): RepeatMark[] {
  const ids = selected(sheet, marks, at, bars, false);
  const result: RepeatMark[] = [];
  // Walk backwards as in activeMarks, retaining the undo IDs that it discards.
  const undone = new Set<string>();
  const seen = new Set<string>();
  for (const mark of [...marks].sort(compareMarks).reverse()) {
    if (mark.say !== 'undo' || undone.has(mark.id) || seen.has(mark.id)) continue;
    seen.add(mark.id);
    undone.add(mark.of);
    const bar = ids.get(mark.of);
    if (bar) result.push({ say: 'undo', bar, of: mark.id });
  }
  return result;
}
