import type { Hit, SheetMark } from './types';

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

/** Lays what the person said over the hits. Doesn't change its arguments. */
export function withMarks(hits: Hit[], marks: SheetMark[]): MarkedNote[] {
  const active = activeMarks(marks);

  const effective: Exclude<SheetMark, { say: 'undo' | 'draft' }>[] = [];
  for (const mark of active) {
    if (mark.say === 'draft') {
      for (let i = effective.length - 1; i >= 0; i--) {
        const prev = effective[i];
        const refTime = prev.say === 'right' ? (prev.bar[0] + prev.bar[1]) / 2 : prev.t;
        if (inBar(refTime, mark.bar)) {
          effective.splice(i, 1);
        }
      }
    } else {
      effective.push(mark);
    }
  }

  let notes: MarkedNote[] = hits.map(([t, kind, , sure]) => ({
    t,
    kind,
    sure,
    said: false,
  }));

  for (const mark of effective) {
    if (mark.say === 'is') {
      const fam = familyOf(mark.kind);
      let bestIdx = -1;
      let bestDist = Number.POSITIVE_INFINITY;
      let bestSure = -1;
      for (let i = 0; i < notes.length; i++) {
        const note = notes[i];
        if (familyOf(note.kind) !== fam) continue;
        const dist = Math.abs(note.t - mark.t);
        if (dist > MERGE_WINDOW_SEC) continue;
        if (
          bestIdx === -1 ||
          dist < bestDist - 1e-9 ||
          (Math.abs(dist - bestDist) <= 1e-9 && note.sure > bestSure)
        ) {
          bestIdx = i;
          bestDist = dist;
          bestSure = note.sure;
        }
      }
      if (bestIdx >= 0) {
        const prev = notes[bestIdx];
        notes[bestIdx] = {
          t: prev.t,
          kind: hasDetail(mark.kind) ? mark.kind : prev.kind,
          sure: 1,
          said: true,
        };
      } else {
        notes.push({
          t: mark.t,
          kind: mark.kind,
          sure: 1,
          said: true,
        });
      }
    } else if (mark.say === 'not') {
      const fam = familyOf(mark.kind);
      notes = notes.filter(
        (note) => familyOf(note.kind) !== fam || Math.abs(note.t - mark.t) > MERGE_WINDOW_SEC,
      );
    } else if (mark.say === 'right') {
      notes = notes.filter((note) => !inBar(note.t, mark.bar));
      for (const [t, kind] of mark.notes) {
        notes.push({ t, kind, sure: 1, said: true });
      }
    }
  }

  notes.sort((a, b) =>
    a.t !== b.t ? a.t - b.t : a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0,
  );
  return notes;
}
export { activeMarks, compareMarks, EARLY_SEC, inBar };
