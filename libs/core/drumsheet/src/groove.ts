import { familyOf } from './marks';
import { history } from './steps';
import type { DrumSheet, SheetBar, SheetNote, SheetMark, Sign } from './types';

export interface NoteChange {
  beat: number;
  share: number;
  before: SheetNote | null;
  after: SheetNote | null;
}
export interface LikeBar {
  bar: number;
  chosen: boolean;
}
export type RepeatMark =
  | { say: 'is'; bar: [number, number]; t: number; kind: string; also?: string[]; signs?: Sign[] }
  | { say: 'not'; bar: [number, number]; t: number; kind: string }
  | { say: 'undo'; bar: [number, number]; of: string };

const EPSILON = 1e-6;

// All supported subdivisions divide 24, so the same share has one key on every grid.
function positions(bar: SheetBar) {
  const notes = new Map<string, { beat: number; share: number; note: SheetNote }>();
  bar.beats.forEach(({ places }, beat) =>
    places.forEach(({ notes: atPlace }, place) => {
      const share = place / places.length;
      for (const note of atPlace)
        notes.set(`${beat}/${Math.round(share * 24)}/${familyOf(note.kind)}`, {
          beat,
          share,
          note,
        });
    }),
  );
  return notes;
}

// Explicit normal clears a detailed snare mark, but sounds like plain snare.
function drumKind(kind: string): string {
  return kind === 'snare.normal' ? 'snare' : kind;
}

function sameDrums(a: SheetNote, b: SheetNote): boolean {
  const drums = [a.kind, ...(a.also ?? [])].map(drumKind);
  const others = [b.kind, ...(b.also ?? [])].map(drumKind);
  return drums.length === others.length && drums.every((kind) => others.includes(kind));
}

function sameSigns(a: Sign[] = [], b: Sign[] = []): boolean {
  return a.length === b.length && a.every((sign) => b.includes(sign));
}

export function changesIn(before: SheetBar, after: SheetBar): NoteChange[] {
  const old = positions(before);
  const current = positions(after);
  const changes: NoteChange[] = [];
  for (const key of new Set([...old.keys(), ...current.keys()])) {
    const previous = old.get(key);
    const next = current.get(key);
    const position = previous ?? next;
    if (!position) continue;
    if (
      previous &&
      next &&
      sameDrums(previous.note, next.note) &&
      sameSigns(previous.note.signs, next.note.signs) &&
      (previous.note.sure || !next.note.sure)
    )
      continue;
    changes.push({
      beat: position.beat,
      share: position.share,
      before: previous?.note ?? null,
      after: next?.note ?? null,
    });
  }
  return changes.sort((a, b) => a.beat - b.beat || a.share - b.share);
}

function groove(bar: SheetBar) {
  const keys = new Set<string>();
  for (const [key, { note }] of positions(bar)) {
    const family = familyOf(note.kind);
    if (family === 'kick' || family === 'snare') keys.add(key);
  }
  return keys;
}

export function likeBars(
  sheet: DrumSheet,
  marks: SheetMark[],
  bar: number,
  before: SheetBar,
  changes: NoteChange[],
): LikeBar[] {
  const reference = groove(before);
  if (!reference.size || !changes.length) return [];
  const { right } = history(sheet, marks);
  const offers: LikeBar[] = [];
  let any = false;
  sheet.bars.forEach((target, index) => {
    if (index === bar || target.beats.length !== before.beats.length) return;
    if (right.has(index)) return;
    const other = groove(target);
    if (!other.size) return;
    let common = 0;
    for (const key of other) if (reference.has(key)) common++;
    const union = reference.size + other.size - common;
    const diff = union - common;
    if (diff > 2 || 4 * diff > union) return;
    const result = repeatIn(sheet, [index], changes);
    if (result.marks.length) any = true;
    else if (!result.left.length) return;
    offers.push({
      bar: index,
      chosen: !result.left.length && diff <= 1 && Math.abs(index - bar) <= 16,
    });
  });
  return any ? offers : [];
}

export function repeatIn(sheet: DrumSheet, bars: number[], changes: NoteChange[]) {
  const marks: RepeatMark[] = [];
  const left: { bar: number; why: 'triplets' }[] = [];
  for (const index of bars) {
    const target = sheet.bars[index];
    const bar: [number, number] = [target.from, target.to];
    let skipped = false;
    for (const { beat, share, before, after } of changes) {
      const grid = target.beats[beat];
      const source = after ?? before;
      if (!grid || !source) continue;
      const n = grid.places.length;
      const place = Math.round(share * n);
      const note =
        Math.abs(place / n - share) <= EPSILON
          ? grid.places[place]?.notes.find((item) => familyOf(item.kind) === familyOf(source.kind))
          : undefined;
      if (!after) {
        if (note) marks.push({ say: 'not', bar, t: note.t, kind: note.kind });
        continue;
      }
      const drumsChanged = !before || !sameDrums(before, after);
      const signsChanged = !sameSigns(before?.signs, after.signs);
      if (note) {
        // A detailed kind replaces the whole field, so a stroke-only edit
        // must say the target's extra drums again.
        const drums = drumsChanged && after.kind.includes('.') ? after : note;
        if (
          note.sure &&
          sameDrums(note, drums) &&
          (!signsChanged || sameSigns(note.signs, after.signs))
        )
          continue;
        marks.push({
          say: 'is',
          bar,
          t: note.t,
          kind: drums.kind,
          ...(drums.also?.length && { also: drums.also }),
          ...(signsChanged && { signs: after.signs ?? [] }),
        });
      } else if (drumsChanged) {
        const division = n === 3 || n === 6 ? 6 : 8;
        if (Math.abs(share - Math.round(share * division) / division) > EPSILON) {
          skipped = true;
          continue;
        }
        const end = target.beats[beat + 1]?.t ?? target.to;
        marks.push({
          say: 'is',
          bar,
          t: grid.t + share * (end - grid.t),
          kind: after.kind,
          ...(after.also?.length && { also: after.also }),
          // Nothing is there to keep, so an added note brings all its strokes.
          ...((signsChanged || after.signs?.length) && { signs: after.signs ?? [] }),
        });
      }
    }
    if (skipped) left.push({ bar: index, why: 'triplets' });
  }
  return { marks, left };
}
