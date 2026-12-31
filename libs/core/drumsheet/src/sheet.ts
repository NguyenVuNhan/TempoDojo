import type { Bars } from './bars';
import { familyOf, type withMarks } from './marks';
import type { DrumSheet, Hit, SheetBar, SheetBeat, SheetNote, SheetPlace } from './types';

/** Minimum sureness for an unmarked hit to show as sure (from rules.md). */
export const SURE_CUT = 0.7;
/** Maximum distance from a grid place for an unmarked hit to show as sure (from rules.md). */
export const GRID_CUT_SEC = 0.045;

const SIMULTANEOUS_SEC = 0.035;
const SUBDIV_TOL_SEC = 0.043;
const SUBDIV_TOL_RATIO = 0.105;
const TRIPLET_MARGIN_SEC = 0.01;
const IMPROVE_MARGIN_SEC = 0.005;
const THIRTYSECOND_ERR4_SEC = 0.032;
const THIRTYSECOND_MAX_ERR8_SEC = 0.021;
const LEAD_IN_MARGIN_SEC = 0.06;

const CANDIDATES: readonly (2 | 3 | 4 | 6 | 8)[] = [2, 3, 4, 6, 8];

type MarkedNote = ReturnType<typeof withMarks>[number];

interface FlatBeat {
  start: number;
  end: number;
  span: number;
}

interface PlacedCandidate {
  dist: number;
  sure: boolean;
  note: MarkedNote;
}

/**
 * Tells the notes a person placed from the draft's own hits. Confirming a hit keeps
 * its time, so only a time the draft does not have was chosen by the person.
 */
export function handPlaced(draft: readonly Hit[]): (note: { t: number; kind: string }) => boolean {
  const key = (t: number, kind: string) => `${t}/${familyOf(kind)}`;
  const own = new Set(draft.map(([t, kind]) => key(t, kind)));
  return ({ t, kind }) => !own.has(key(t, kind));
}

/** How far a hand-placed note may sit from its place after the beat map has moved. */
const MOVED_SHARE = 1 / 64;

// Every odd eighth is further than twice this from each sixteenth and triplet place.
export function correctionGrid(shares: number[]): 'eight' | 'mixed' | undefined {
  const near = (x: number, n: number) => Math.abs(x - Math.round(x * n) / n) <= MOVED_SHARE + 1e-9;
  if (!shares.some((x) => near(x, 8) && Math.round(x * 8) % 2 === 1)) return;
  return shares.some((x) => near(x, 6) && Math.round(x * 6) % 3 !== 0) ? 'mixed' : 'eight';
}

function subdivision(points: number[], span: number, unit: 4 | 8): 1 | 2 | 3 | 4 | 6 | 8 {
  if (points.length === 0 || span <= 0) return 1;
  const sorted = [...points].sort((a, b) => a - b);
  const pts: number[] = [];
  for (const x of sorted) {
    if (pts.length === 0 || (x - pts[pts.length - 1]) * span > SIMULTANEOUS_SEC) {
      pts.push(x);
    }
  }
  if (pts.length === 0) return 1;

  const errors = (n: number): number[] =>
    pts.map((x) => Math.abs(x - Math.round(x * n) / n) * span);
  const maxErr = (errs: number[]): number => {
    let m = 0;
    for (const e of errs) if (e > m) m = e;
    return m;
  };
  const avgErr = (errs: number[]): number => errs.reduce((sum, e) => sum + e, 0) / errs.length;

  const maxN = 32 / unit;
  const tol = Math.min(SUBDIV_TOL_SEC, span * SUBDIV_TOL_RATIO);
  let best: 1 | 2 | 3 | 4 | 6 | 8 = 1;
  let bestErrs = errors(1);
  let bestAvg = avgErr(bestErrs);

  for (const n of CANDIDATES) {
    if (n > maxN || maxErr(bestErrs) <= tol) break;
    const errs = errors(n);
    const avg = avgErr(errs);
    if (n === 3 && !(pts.length >= 2 && avg + TRIPLET_MARGIN_SEC < avgErr(errors(4)))) {
      continue;
    }
    if (n === 6 && !(pts.length >= 3 && avg + TRIPLET_MARGIN_SEC < avgErr(errors(8)))) {
      continue;
    }
    if (
      n === 8 &&
      !(
        pts.length >= 3 &&
        errors(4).filter((e) => e > THIRTYSECOND_ERR4_SEC).length >= 2 &&
        maxErr(errs) < THIRTYSECOND_MAX_ERR8_SEC
      )
    ) {
      continue;
    }
    if (avg + IMPROVE_MARGIN_SEC < bestAvg) {
      best = n;
      bestErrs = errs;
      bestAvg = avg;
    }
  }
  return best;
}

function findBeatIndex(beats: FlatBeat[], t: number): number {
  let low = 0;
  let high = beats.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (beats[mid].start <= t) low = mid;
    else high = mid - 1;
  }
  return low;
}

function isBetter(cand: PlacedCandidate, prev: PlacedCandidate): boolean {
  if (Math.abs(cand.dist - prev.dist) > 1e-9) return cand.dist < prev.dist;
  if (cand.sure !== prev.sure) return cand.sure;
  if (cand.note.said !== prev.note.said) return cand.note.said;
  return cand.note.sure > prev.note.sure;
}

export function buildSheet(
  notes: ReturnType<typeof withMarks>,
  bars: Bars,
  draft: readonly Hit[] = [],
): DrumSheet {
  const numberOffset = bars.pickup ? 0 : 1;
  const flatBeats: FlatBeat[] = [];
  const barOffsets: number[] = [];

  for (const bar of bars.list) {
    barOffsets.push(flatBeats.length);
    for (let j = 0; j < bar.beats.length; j++) {
      const start = bar.beats[j];
      const end = j + 1 < bar.beats.length ? bar.beats[j + 1] : bar.to;
      flatBeats.push({ start, end, span: Math.max(0, end - start) });
    }
  }

  if (flatBeats.length === 0) {
    return {
      unit: bars.unit,
      bars: bars.list.map((bar, idx) => ({
        number: idx + numberOffset,
        from: bar.from,
        to: bar.to,
        steady: bar.steady,
        beats: [],
      })),
    };
  }

  const rawGroups: { x: number; note: MarkedNote }[][] = Array.from(
    { length: flatBeats.length },
    () => [],
  );
  const firstStart = flatBeats[0].start;
  const lastEnd = flatBeats[flatBeats.length - 1].end;

  for (const note of notes) {
    if (!Number.isFinite(note.t)) continue;
    if (note.t < firstStart - LEAD_IN_MARGIN_SEC || note.t >= lastEnd + LEAD_IN_MARGIN_SEC) {
      continue;
    }
    const idx = note.t < firstStart ? 0 : findBeatIndex(flatBeats, note.t);
    const beat = flatBeats[idx];
    const x = beat.span > 0 ? (note.t - beat.start) / beat.span : 0;
    rawGroups[idx].push({ x, note });
  }

  // A hand-placed 32nd needs no corroborating draft hits. If the player also
  // placed triplets, retain the existing best-fit subdivision.
  const byHand = handPlaced(draft);
  const grids = rawGroups.map((group) =>
    bars.unit === 4
      ? correctionGrid(
          group.filter((item) => item.note.said && byHand(item.note)).map((item) => item.x),
        )
      : undefined,
  );
  const subdivs = flatBeats.map((beat, idx) =>
    grids[idx] === 'eight'
      ? 8
      : subdivision(
          rawGroups[idx].map((item) => item.x),
          beat.span,
          bars.unit,
        ),
  );

  // Per beat, per place index, map family -> winning candidate.
  const placed: Map<string, PlacedCandidate>[][] = subdivs.map((n) =>
    Array.from({ length: n }, () => new Map<string, PlacedCandidate>()),
  );

  for (let i = 0; i < flatBeats.length; i++) {
    const n = subdivs[i];
    const beat = flatBeats[i];
    for (const { x, note } of rawGroups[i]) {
      const rawK = Math.round(x * n);
      let targetBeat = i;
      let slot = rawK;
      let dist: number;

      if (rawK < 0) {
        slot = 0;
        dist = Math.abs(note.t - beat.start);
      } else if (rawK >= n) {
        if (i + 1 >= flatBeats.length) continue;
        targetBeat = i + 1;
        slot = 0;
        dist = Math.abs(note.t - flatBeats[targetBeat].start);
      } else {
        dist = Math.abs(x - rawK / n) * beat.span;
      }

      const sure = note.said || (note.sure >= SURE_CUT && dist <= GRID_CUT_SEC);
      const fam = familyOf(note.kind);
      const bucket = placed[targetBeat][slot];
      const cand: PlacedCandidate = { dist, sure, note };
      const existing = bucket.get(fam);
      // A draft note nobody confirmed stays a guess: it never joins a confirmed one.
      if (existing && grids[targetBeat] && note.said && existing.note.said) {
        // Keep the winning field's timing and strokes, and show every distinct drum.
        const [winner, other] = isBetter(cand, existing) ? [cand, existing] : [existing, cand];
        const also = new Set([
          ...(winner.note.also ?? []),
          other.note.kind,
          ...(other.note.also ?? []),
        ]);
        also.delete(winner.note.kind);
        bucket.set(
          fam,
          also.size ? { ...winner, note: { ...winner.note, also: [...also] } } : winner,
        );
      } else if (!existing || isBetter(cand, existing)) {
        bucket.set(fam, cand);
      }
    }
  }

  const sheetBars: SheetBar[] = bars.list.map((bar, barIdx) => {
    const offset = barOffsets[barIdx];
    const beats: SheetBeat[] = bar.beats.map((t, j) => {
      const slots = placed[offset + j];
      const places: SheetPlace[] = slots.map((bucket) => {
        const placeNotes: SheetNote[] = [...bucket.values()]
          .map(({ note, sure }) => ({
            t: note.t,
            kind: note.kind,
            sure,
            ...(note.also?.length && { also: note.also }),
            ...(note.signs?.length && { signs: note.signs }),
          }))
          .sort((a, b) => (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0));
        return { notes: placeNotes };
      });
      return { t, places };
    });
    return {
      number: barIdx + numberOffset,
      from: bar.from,
      to: bar.to,
      steady: bar.steady,
      beats,
    };
  });

  return { unit: bars.unit, bars: sheetBars };
}
