import type { Hit, SheetMark, Sign } from './types';

/** Two events of one drum family within 50 ms count as the same note (from rules.md). */
export const MERGE_WINDOW_SEC = 0.05;

/** Drummers play a little early: a note this close before a bar line belongs to the bar after it. */
const EARLY_SEC = 0.045;

function inBar(t: number, [from, to]: [from: number, to: number]): boolean {
  return t >= from - EARLY_SEC && t < to - EARLY_SEC;
}

export interface MarkedNote {
  t: number;
  kind: string;
  sure: number;
  said: boolean;
  also?: string[];
  signs?: Sign[];
}

export function familyOf(kind: string): string {
  const dot = kind.indexOf('.');
  return dot === -1 ? kind : kind.slice(0, dot);
}

function hasDetail(kind: string): boolean {
  const dot = kind.indexOf('.');
  return dot > 0 && dot < kind.length - 1;
}

function compareMarks(a: SheetMark, b: SheetMark): number {
  if (a.at !== b.at) return a.at - b.at;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

type NonUndoMark = Exclude<SheetMark, { say: 'undo' }>;

function activeMarks(marks: SheetMark[]): NonUndoMark[] {
  if (marks.length === 0) return [];
  const sorted = [...marks].sort(compareMarks);
  const unique: SheetMark[] = [];
  const seenIds = new Set<string>();
  for (const mark of sorted) {
    if (seenIds.has(mark.id)) continue;
    seenIds.add(mark.id);
    unique.push(mark);
  }

  const undone = new Set<string>();
  const kept: NonUndoMark[] = [];
  for (let i = unique.length - 1; i >= 0; i--) {
    const mark = unique[i];
    if (undone.has(mark.id)) continue;
    if (mark.say === 'undo') {
      undone.add(mark.of);
    } else {
      kept.push(mark);
    }
  }
  kept.reverse();
  return kept;
}

/** What Undo would take back: the newest mark that nobody took back yet. */
export function lastMark(marks: SheetMark[]): SheetMark | null {
  const active = activeMarks(marks);
  return active.length > 0 ? active[active.length - 1] : null;
}

type EffectiveMark = Exclude<NonUndoMark, { say: 'draft' }>;

/** Apply draft resets before replaying either notes or wedges. */
export function effectiveMarks(marks: SheetMark[]): EffectiveMark[] {
  const effective: EffectiveMark[] = [];
  for (const mark of activeMarks(marks)) {
    if (mark.say !== 'draft') {
      effective.push(mark);
      continue;
    }
    for (let i = effective.length - 1; i >= 0; i--) {
      const prev = effective[i];
      const t = prev.say === 'right' ? (prev.bar[0] + prev.bar[1]) / 2 : prev.t;
      if (inBar(t, mark.bar)) effective.splice(i, 1);
    }
  }
  return effective;
}

function signGroup(sign: Sign): Sign {
  if (sign === 'ghost') return 'accent';
  if (sign === 'drag' || sign === 'buzz') return 'flam';
  return sign;
}

function confirmed(t: number, kind: string, also?: string[], signs?: Sign[]): MarkedNote {
  const note: MarkedNote = { t, kind, sure: 1, said: true };
  if (also?.length) note.also = [...also];
  if (signs?.length) {
    const groups = signs.map(signGroup);
    note.signs = signs.filter((_, i) => groups.lastIndexOf(groups[i]) === i);
  }
  return note;
}

/** Combine drums at exactly the same time, keeping the first drum and its strokes. */
function simultaneous(notes: MarkedNote[]): MarkedNote[] {
  const result: MarkedNote[] = [];
  const atTime = new Map<string, MarkedNote>();
  for (const note of notes.sort((a, b) => a.t - b.t)) {
    if (note.t !== result.at(-1)?.t) atTime.clear();
    const family = familyOf(note.kind);
    const first = atTime.get(family);
    if (!first) {
      atTime.set(family, note);
      result.push(note);
    } else if (note.kind === first.kind) {
      first.sure = Math.max(first.sure, note.sure);
    } else if (!first.also?.includes(note.kind)) {
      (first.also ??= []).push(note.kind);
    }
  }
  return result;
}

// Keep notes in time order so a correction only scans its own merge window.
function lowerBound(notes: MarkedNote[], t: number): number {
  let lo = 0,
    hi = notes.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (notes[mid].t < t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

// Rounding can put `t + window` on the other side of an edge than the distance itself.
// Scan a little wider and let the distance alone decide, as for statements said before.
const SCAN_SEC = MERGE_WINDOW_SEC + 1e-6;

function nearestIndex(notes: MarkedNote[], t: number, kind: string): number {
  const family = familyOf(kind);
  let best = -1;
  let distance = Infinity;
  for (let i = lowerBound(notes, t - SCAN_SEC); i < notes.length; i++) {
    const note = notes[i];
    if (note.t > t + SCAN_SEC) break;
    if (familyOf(note.kind) !== family) continue;
    const d = Math.abs(note.t - t);
    if (d > MERGE_WINDOW_SEC) continue;
    if (
      best < 0 ||
      d < distance - 1e-9 ||
      (Math.abs(d - distance) <= 1e-9 && note.sure > notes[best].sure)
    ) {
      best = i;
      distance = d;
    }
  }
  return best;
}

/** Lays what the person said over the hits. Doesn't change its arguments. */
export function withMarks(hits: Hit[], marks: SheetMark[]): MarkedNote[] {
  const notes = simultaneous(hits.map(([t, kind, , sure]) => ({ t, kind, sure, said: false })));

  for (const mark of effectiveMarks(marks)) {
    if (mark.say === 'is') {
      const index = nearestIndex(notes, mark.t, mark.kind);
      const prev = notes[index];
      const drums = prev && !hasDetail(mark.kind) ? prev : mark;
      const next = confirmed(prev?.t ?? mark.t, drums.kind, drums.also, mark.signs ?? prev?.signs);
      if (index >= 0) {
        notes[index] = next;
      } else {
        notes.splice(lowerBound(notes, next.t), 0, next);
      }
    } else if (mark.say === 'not') {
      const family = familyOf(mark.kind);
      const start = lowerBound(notes, mark.t - SCAN_SEC);
      for (let i = start; i < notes.length && notes[i].t <= mark.t + SCAN_SEC;) {
        const { t, kind } = notes[i];
        if (familyOf(kind) === family && Math.abs(t - mark.t) <= MERGE_WINDOW_SEC)
          notes.splice(i, 1);
        else i++;
      }
    } else if (mark.say === 'right') {
      const start = lowerBound(notes, mark.bar[0] - EARLY_SEC);
      const end = lowerBound(notes, mark.bar[1] - EARLY_SEC);
      const previous = notes.splice(start, end - start);
      const signs = new Map(mark.signs);
      const approved = simultaneous(
        mark.notes.map(([t, kind], i) => confirmed(t, kind, undefined, signs.get(i))),
      );
      // The sheet can round a note just outside the bar into it. It is still the same note.
      for (const { t, kind } of approved) {
        for (let i = lowerBound(notes, t); notes[i]?.t === t; i++) {
          if (familyOf(notes[i].kind) !== familyOf(kind)) continue;
          previous.push(...notes.splice(i, 1));
          break;
        }
      }
      previous.sort((a, b) => a.t - b.t);
      for (const note of approved) {
        const prev = mark.signs ? undefined : previous[nearestIndex(previous, note.t, note.kind)];
        if (prev?.signs) note.signs = prev.signs;
        if (prev?.also && !note.also) {
          // An older phone names one drum of the field, not always the first.
          const drums = [prev.kind, ...prev.also];
          if (drums.includes(note.kind)) note.also = drums.filter((kind) => kind !== note.kind);
        }
        notes.splice(lowerBound(notes, note.t), 0, note);
      }
    }
  }

  notes.sort((a, b) => (a.t !== b.t ? a.t - b.t : a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0));
  return notes;
}
export { activeMarks, compareMarks, EARLY_SEC, inBar };
