export type SectionKind =
  | 'intro'
  | 'verse'
  | 'prechorus'
  | 'chorus'
  | 'bridge'
  | 'solo'
  | 'inst'
  | 'break'
  | 'outro'
  | 'other';

/** Ends where the next one starts, the last one with the song. The first starts at 0. */
export interface FoundSection {
  id: string;
  start: number;
  kind: SectionKind;
  name?: string;
}

export interface DrumMarks {
  changes: number[];
  fills: [from: number, to: number][];
}

export type ChangeKind = 'move' | 'rename' | 'split' | 'merge' | 'delete' | 'undo' | 'right';

/** Applied, it takes `before` out of the list and puts `after` in. */
export interface SectionChange {
  id: string;
  at: number;
  base: string;
  op: ChangeKind;
  before: FoundSection[];
  after: FoundSection[];
}

export interface MySections {
  base: string;
  list: FoundSection[];
  checked: boolean;
  changedAt: number;
}

/** `sections` in the answer about a song. */
export interface SectionsAnswer {
  state: 'waiting' | 'ready' | 'none';
  /** The run the list came from. Null until ready. */
  run: string | null;
  list: FoundSection[];
  drums: DrumMarks;
  mine: MySections | null;
}

/** What the phone keeps, as `found` in Song. Times in the split. */
export interface FoundSections extends SectionsAnswer {
  shift: number;
  duration: number;
  beats: [t: number, down: 0 | 1][];
  /** Not in STEM yet, oldest first. */
  unsent: SectionChange[];
  /** What Undo takes back, newest last, at most 20. */
  undo: SectionChange[];
}

const MAX_PARTS = 60;
const MIN_PART_SEC = 1;
const MAX_NAME_CHARS = 40;
const MAX_NAME_BYTES = 80;
const STEP_EPS = 1e-4;

const KIND_LABELS: Record<SectionKind, string> = {
  intro: 'Intro',
  verse: 'Verse',
  prechorus: 'Pre-chorus',
  chorus: 'Chorus',
  bridge: 'Bridge',
  solo: 'Solo',
  inst: 'Instrumental',
  break: 'Break',
  outro: 'Outro',
  other: 'Other',
};

// Core libs have no DOM or Node types, so UTF-8 byte length is counted directly.
function measureName(text: string): { chars: number; bytes: number } {
  let chars = 0;
  let bytes = 0;
  for (const ch of text) {
    chars += 1;
    const cp = ch.codePointAt(0) ?? 0;
    if (cp <= 0x7f) bytes += 1;
    else if (cp <= 0x7ff) bytes += 2;
    else if (cp <= 0xffff) bytes += 3;
    else bytes += 4;
  }
  return { chars, bytes };
}

function cleanOwnName(name: string | undefined): string | undefined {
  const trimmed = name?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : undefined;
}

function barStarts(beats: FoundSections['beats']): number[] {
  const bars: number[] = [];
  for (const [t, down] of beats) {
    if (down === 1 && Number.isFinite(t)) bars.push(t);
  }
  bars.sort((a, b) => a - b);
  return bars;
}

function nearestIndex(t: number, sorted: number[]): number {
  let best = 0;
  let bestDiff = Math.abs(sorted[0] - t);
  for (let i = 1; i < sorted.length; i++) {
    const diff = Math.abs(sorted[i] - t);
    if (diff < bestDiff) {
      best = i;
      bestDiff = diff;
    }
  }
  return best;
}

export function shownList(found: FoundSections): FoundSection[] {
  return found.mine ? found.mine.list : found.list;
}

export function sectionTitles(list: FoundSection[]): string[] {
  const totals = new Map<SectionKind, number>();
  for (const part of list) {
    if (cleanOwnName(part.name) !== undefined) continue;
    totals.set(part.kind, (totals.get(part.kind) ?? 0) + 1);
  }

  const seen = new Map<SectionKind, number>();
  return list.map((part) => {
    const own = cleanOwnName(part.name);
    if (own !== undefined) return own;
    const label = KIND_LABELS[part.kind];
    if ((totals.get(part.kind) ?? 0) <= 1) return label;
    const n = (seen.get(part.kind) ?? 0) + 1;
    seen.set(part.kind, n);
    return `${label} ${n}`;
  });
}

export function sectionEnd(list: FoundSection[], index: number, duration: number): number {
  return index >= 0 && index + 1 < list.length ? list[index + 1].start : duration;
}

export function applyChange(list: FoundSection[], change: SectionChange): FoundSection[] {
  if (change.before.length === 0 && change.after.length === 0) return list;

  const existingIds = new Set(list.map((s) => s.id));
  for (const part of change.before) {
    if (!existingIds.has(part.id)) return list;
  }

  const removeIds = new Set(change.before.map((s) => s.id));
  const kept = list.filter((s) => !removeIds.has(s.id));
  const keptIds = new Set(kept.map((s) => s.id));
  const added = change.after.filter((s) => !keptIds.has(s.id));
  if (removeIds.size === 0 && added.length === 0) return list;

  return [...kept, ...added].sort((a, b) => a.start - b.start);
}

export function invert(
  change: SectionChange,
  made: Pick<SectionChange, 'id' | 'at'>,
): SectionChange {
  return {
    id: made.id,
    at: made.at,
    base: change.base,
    op: 'undo',
    before: change.after.map((s) => ({ ...s })),
    after: change.before.map((s) => ({ ...s })),
  };
}

export function moveStart(
  list: FoundSection[],
  id: string,
  to: number,
  duration: number,
): Pick<SectionChange, 'op' | 'before' | 'after'> | null {
  if (!Number.isFinite(to) || !Number.isFinite(duration)) return null;
  const index = list.findIndex((s) => s.id === id);
  if (index <= 0) return null;

  const part = list[index];
  if (to === part.start) return null;

  const prevStart = list[index - 1].start;
  const end = sectionEnd(list, index, duration);
  if (to - prevStart < MIN_PART_SEC || end - to < MIN_PART_SEC) return null;

  return {
    op: 'move',
    before: [part],
    after: [{ ...part, start: to }],
  };
}

export function rename(
  list: FoundSection[],
  id: string,
  kind: SectionKind,
  name?: string,
): Pick<SectionChange, 'op' | 'before' | 'after'> | null {
  const part = list.find((s) => s.id === id);
  if (!part) return null;

  const nextName = cleanOwnName(name);
  if (nextName !== undefined) {
    const { chars, bytes } = measureName(nextName);
    if (chars > MAX_NAME_CHARS || bytes > MAX_NAME_BYTES) return null;
  }

  const prevName = cleanOwnName(part.name);
  if (part.kind === kind && prevName === nextName) return null;

  const updated: FoundSection =
    nextName !== undefined
      ? { id: part.id, start: part.start, kind, name: nextName }
      : { id: part.id, start: part.start, kind };

  return {
    op: 'rename',
    before: [part],
    after: [updated],
  };
}

export function splitAt(
  list: FoundSection[],
  at: number,
  duration: number,
  newId: string,
): Pick<SectionChange, 'op' | 'before' | 'after'> | null {
  if (list.length === 0 || list.length >= MAX_PARTS) return null;
  if (!Number.isFinite(at) || !Number.isFinite(duration)) return null;
  if (!newId || list.some((s) => s.id === newId)) return null;

  for (let i = 0; i < list.length; i++) {
    const part = list[i];
    const end = sectionEnd(list, i, duration);
    if (at < part.start || at >= end) continue;
    if (at - part.start < MIN_PART_SEC || end - at < MIN_PART_SEC) return null;
    const second: FoundSection = { ...part, id: newId, start: at };
    return {
      op: 'split',
      before: [part],
      after: [part, second],
    };
  }
  return null;
}

export function mergeNext(
  list: FoundSection[],
  id: string,
): Pick<SectionChange, 'op' | 'before' | 'after'> | null {
  const index = list.findIndex((s) => s.id === id);
  if (index < 0 || index + 1 >= list.length) return null;

  return {
    op: 'merge',
    before: [list[index], list[index + 1]],
    after: [list[index]],
  };
}

export function remove(
  list: FoundSection[],
  id: string,
): Pick<SectionChange, 'op' | 'before' | 'after'> | null {
  if (list.length <= 1) return null;
  const index = list.findIndex((s) => s.id === id);
  if (index < 0) return null;

  if (index === 0) {
    return {
      op: 'delete',
      before: [list[0], list[1]],
      after: [{ ...list[1], start: 0 }],
    };
  }

  return {
    op: 'delete',
    before: [list[index]],
    after: [],
  };
}

/** The start one beat or bar earlier or later; 0.1 or 1 s without beats. */
export function stepStart(
  start: number,
  beats: FoundSections['beats'],
  by: 'beat' | 'bar',
  direction: -1 | 1,
): number {
  const points =
    by === 'bar'
      ? barStarts(beats)
      : beats
          .map(([t]) => t)
          .filter((t) => Number.isFinite(t))
          .sort((a, b) => a - b);

  if (points.length === 0) {
    const delta = by === 'bar' ? 1 : 0.1;
    return Math.max(0, Math.round((start + direction * delta) * 1e6) / 1e6);
  }

  if (direction === 1) {
    for (const t of points) {
      if (t > start + STEP_EPS) return t;
    }
    return start;
  }

  for (let i = points.length - 1; i >= 0; i--) {
    if (points[i] < start - STEP_EPS) return points[i];
  }
  return start;
}

export function nearestBar(t: number, beats: FoundSections['beats']): number {
  const bars = barStarts(beats);
  if (bars.length === 0) return t;
  return bars[nearestIndex(t, bars)];
}

/** Fills that begin one or two bars before a part, with that part's id. */
export function fillsBefore(
  found: FoundSections,
): { from: number; to: number; section: string }[] {
  const list = shownList(found);
  if (list.length <= 1 || found.drums.fills.length === 0) return [];

  const bars = barStarts(found.beats);
  if (bars.length < 2) return [];

  const targets = list.slice(1).map((part) => ({
    id: part.id,
    start: part.start,
    bar: nearestIndex(part.start, bars),
  }));

  const matches: { from: number; to: number; section: string }[] = [];
  for (const [from, to] of found.drums.fills) {
    const fillBar = nearestIndex(from, bars);
    for (const target of targets) {
      const gap = target.bar - fillBar;
      if (from < target.start && gap >= 1 && gap <= 2) {
        matches.push({ from, to, section: target.id });
        break;
      }
    }
  }
  return matches;
}
