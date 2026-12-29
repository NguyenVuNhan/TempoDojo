import {
  fillsBefore,
  sectionEnd,
  sectionTitles,
  shownList,
  type FoundSection,
  type FoundSections,
  type Section,
} from '@tempodojo/core-songlab';

export const HOLD_MS = 300;
export const TAP_SLOP = 6;
export const TAP_TOAST_MS = 1200;
export const MIN_ZONE_PX = 40;
export const OWN_HIT_WIDTH_PX = 44;
export const MAX_BORROW_RATIO = 0.4;

const BOUND_EPS = 1e-4;
const SOLVE_ITERS = 30;
const EPS = 1e-6;

export function formatTime(sec: number): string {
  const total = Math.max(0, Math.floor(sec));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

export function formatRange(start: number, end: number): string {
  return `${formatTime(start)} \u2013 ${formatTime(end)}`;
}

export function isPartChanged(part: FoundSection, found: FoundSections): boolean {
  if (!found.mine) return false;
  const orig = found.list.find((s) => s.id === part.id);
  if (!orig) return true;
  const origName = orig.name?.trim() || undefined;
  const partName = part.name?.trim() || undefined;
  return (
    Math.abs(orig.start - part.start) > BOUND_EPS ||
    orig.kind !== part.kind ||
    origName !== partName
  );
}

export interface VisibleFoundPart {
  id: string;
  title: string;
  letter: string;
  /** Split-track times before applying `found.shift`. */
  splitStart: number;
  splitEnd: number;
  /** Clamped video seconds. */
  videoStart: number;
  videoEnd: number;
  changed: boolean;
  isLast: boolean;
}

export function visibleFoundParts(found: FoundSections | null, duration: number): VisibleFoundPart[] {
  if (!found || found.state !== 'ready' || !(duration > 0 && Number.isFinite(duration))) return [];
  const list = shownList(found);
  if (list.length === 0) return [];

  const titles = sectionTitles(list);
  const shift = found.shift;
  const raw: Omit<VisibleFoundPart, 'isLast'>[] = [];

  for (let i = 0; i < list.length; i += 1) {
    const part = list[i];
    const splitEnd = sectionEnd(list, i, found.duration);
    const videoStart = Math.max(0, Math.min(duration, part.start + shift));
    const videoEnd = Math.max(0, Math.min(duration, splitEnd + shift));
    if (videoEnd <= videoStart) continue;
    raw.push({
      id: part.id,
      title: titles[i],
      letter: Array.from(titles[i])[0]?.toUpperCase() ?? '',
      splitStart: part.start,
      splitEnd,
      videoStart,
      videoEnd,
      changed: isPartChanged(part, found),
    });
  }

  return raw.map((item, idx) => ({ ...item, isLast: idx + 1 === raw.length }));
}

export function chapterNotchTimes(found: FoundSections | null, duration: number): number[] {
  const parts = visibleFoundParts(found, duration);
  if (parts.length <= 1) return [];
  return parts
    .slice(1)
    .map((p) => p.videoStart)
    .filter((t) => t > 0 && t < duration);
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

/**
 * Computes contiguous, non-overlapping touch zones in px across `[0, width]`.
 * Every mark gets at least `min(40, width / n)` px by borrowing from neighbours,
 * while no boundary moves further than 40 % into a neighbour's drawn width.
 */
export function hitZones(
  parts: { start: number; end: number }[],
  width: number,
): { from: number; to: number }[] {
  const n = parts.length;
  if (n === 0 || !(width > 0 && Number.isFinite(width))) return [];
  if (n === 1) return [{ from: 0, to: width }];

  const target = Math.min(MIN_ZONE_PX, width / n);
  const drawn = parts.map((p) => Math.max(0, p.end - p.start));

  const orig = new Array<number>(n + 1);
  orig[0] = 0;
  orig[n] = width;
  for (let k = 1; k < n; k += 1) {
    const mid = (parts[k - 1].end + parts[k].start) / 2;
    orig[k] = clamp(mid, orig[k - 1], width);
  }

  const minB = new Array<number>(n + 1);
  const maxB = new Array<number>(n + 1);
  minB[0] = 0;
  maxB[0] = 0;
  minB[n] = width;
  maxB[n] = width;
  for (let k = 1; k < n; k += 1) {
    minB[k] = Math.max(0, orig[k] - MAX_BORROW_RATIO * drawn[k - 1]);
    maxB[k] = Math.min(width, orig[k] + MAX_BORROW_RATIO * drawn[k]);
  }

  const b = orig.slice();

  // First pass: let narrow marks expand symmetrically into available neighbour room.
  for (let i = 0; i < n; i += 1) {
    const deficit = target - (b[i + 1] - b[i]);
    if (deficit <= EPS) continue;
    const roomL = i > 0 ? Math.max(0, b[i] - Math.max(minB[i], b[i - 1])) : 0;
    const roomR = i + 1 < n ? Math.max(0, Math.min(maxB[i + 1], b[i + 2]) - b[i + 1]) : 0;
    let takeL = Math.min(roomL, deficit / 2);
    const takeR = Math.min(roomR, deficit - takeL);
    if (takeL + takeR < deficit) {
      takeL = Math.min(roomL, deficit - takeR);
    }
    if (i > 0) b[i] -= takeL;
    if (i + 1 < n) b[i + 1] += takeR;
  }

  for (let iter = 0; iter < SOLVE_ITERS; iter += 1) {
    let maxChange = 0;

    const relax = (k: number) => {
      const sum = b[k + 1] - b[k - 1];
      const desired =
        sum >= 2 * target
          ? clamp(orig[k], b[k - 1] + target, b[k + 1] - target)
          : (b[k - 1] + b[k + 1]) / 2;
      const lo = Math.max(minB[k], b[k - 1]);
      const hi = Math.min(maxB[k], b[k + 1]);
      const next = clamp(desired, lo, hi);
      maxChange = Math.max(maxChange, Math.abs(next - b[k]));
      b[k] = next;
    };

    if (iter % 2 === 0) {
      for (let k = 1; k < n; k += 1) relax(k);
    } else {
      for (let k = n - 1; k >= 1; k -= 1) relax(k);
    }

    // Re-centre contiguous interior runs of tight marks toward their original boundaries.
    let i = 1;
    while (i < n - 1) {
      if (b[i + 1] - b[i] > target + EPS) {
        i += 1;
        continue;
      }
      let j = i;
      while (j + 1 < n - 1 && b[j + 2] - b[j + 1] <= target + EPS) {
        j += 1;
      }
      let sumDisp = 0;
      let minDelta = -Infinity;
      let maxDelta = Infinity;
      for (let k = i; k <= j + 1; k += 1) {
        sumDisp += b[k] - orig[k];
        minDelta = Math.max(minDelta, minB[k] - b[k]);
        maxDelta = Math.min(maxDelta, maxB[k] - b[k]);
      }
      const leftWidth = b[i] - b[i - 1];
      if (leftWidth >= target - EPS) {
        minDelta = Math.max(minDelta, b[i - 1] + target - b[i]);
      } else {
        minDelta = Math.max(minDelta, 0);
      }
      const rightWidth = b[j + 2] - b[j + 1];
      if (rightWidth >= target - EPS) {
        maxDelta = Math.min(maxDelta, b[j + 2] - target - b[j + 1]);
      } else {
        maxDelta = Math.min(maxDelta, 0);
      }
      if (minDelta <= maxDelta) {
        const count = j - i + 2;
        const delta = clamp(-sumDisp / count, minDelta, maxDelta);
        if (Math.abs(delta) > EPS) {
          for (let k = i; k <= j + 1; k += 1) b[k] += delta;
          maxChange = Math.max(maxChange, Math.abs(delta));
        }
      }
      i = j + 1;
    }

    if (maxChange < EPS) break;
  }

  return Array.from({ length: n }, (_, idx) => ({ from: b[idx], to: b[idx + 1] }));
}

/** Finds the index of the zone containing `x` (clamped to ends). */
export function zoneIndexAt(zones: { from: number; to: number }[], x: number): number {
  if (zones.length === 0) return -1;
  if (x <= zones[0].from) return 0;
  for (let i = 0; i < zones.length; i += 1) {
    if (x < zones[i].to) return i;
  }
  return zones.length - 1;
}

/**
 * Hit test for a lane of own sections: each item is hit across its drawn width
 * or at least 44 px around its centre; nearest centre wins.
 */
export function ownHitIndex(items: { start: number; end: number }[], x: number): number {
  let best = -1;
  let bestDist = Infinity;
  const half = OWN_HIT_WIDTH_PX / 2;

  for (let i = 0; i < items.length; i += 1) {
    const left = items[i].start;
    const right = items[i].end;
    const center = (left + right) / 2;
    const hitFrom = Math.min(left, center - half);
    const hitTo = Math.max(right, center + half);
    if (x < hitFrom || x > hitTo) continue;
    const dist = Math.abs(x - center);
    if (dist < bestDist) {
      bestDist = dist;
      best = i;
    }
  }
  return best;
}

export interface PopoverDescription {
  times: string;
  lengthLine?: string;
  details: string[];
}

export function countBarsInPart(
  beats: FoundSections['beats'],
  splitStart: number,
  splitEnd: number,
): number {
  let bars = 0;
  for (const [t, down] of beats) {
    if (down === 1 && Number.isFinite(t) && t >= splitStart - BOUND_EPS && t < splitEnd - BOUND_EPS) {
      bars += 1;
    }
  }
  return bars;
}

export function foundDescription(
  part: VisibleFoundPart,
  found: FoundSections,
  duration: number,
): PopoverDescription {
  const times = formatRange(part.videoStart, part.videoEnd);
  const secs = Math.max(1, Math.round(part.videoEnd - part.videoStart));
  const bars = countBarsInPart(found.beats, part.splitStart, part.splitEnd);
  const lengthLine =
    bars > 0 ? `${secs} s \u00b7 ${bars === 1 ? '1 bar' : `${bars} bars`}` : `${secs} s`;

  const details: string[] = [];

  if (fillsBefore(found).some((f) => f.section === part.id)) {
    details.push('Fill before it');
  }

  const seenChangeTimes = new Set<string>();
  for (const t of found.drums.changes) {
    if (
      !Number.isFinite(t) ||
      t < part.splitStart - BOUND_EPS ||
      (part.isLast ? t > part.splitEnd + BOUND_EPS : t >= part.splitEnd - BOUND_EPS)
    ) {
      continue;
    }
    const label = formatTime(Math.max(0, Math.min(duration, t + found.shift)));
    if (seenChangeTimes.has(label)) continue;
    seenChangeTimes.add(label);
    details.push(`Drums change at ${label}`);
  }

  if (part.changed) {
    details.push('Corrected by you');
  }

  return { times, lengthLine, details };
}

export function ownDescription(
  section: Pick<Section, 'bestCleanPercent'>,
  start: number,
  end: number,
): PopoverDescription {
  const times = formatRange(start, end);
  const details: string[] = [];
  if (section.bestCleanPercent !== null) {
    details.push(`Best clean ${section.bestCleanPercent} %`);
  }
  return { times, details };
}

export interface BubblePlacement {
  left: number;
  arrowLeft: number;
}

/** Places a bubble centred on `anchorX` (rail-local px) and pushed inside the viewport gutter. */
export function placeBubble(
  anchorX: number,
  bubbleWidth: number,
  railLeft: number,
  viewportWidth: number,
  gutter: number,
): BubblePlacement {
  const minLeft = gutter - railLeft;
  const maxLeft = Math.max(minLeft, viewportWidth - gutter - bubbleWidth - railLeft);
  const left = clamp(anchorX - bubbleWidth / 2, minLeft, maxLeft);
  const arrowPad = Math.min(14, bubbleWidth / 2);
  const arrowLeft = clamp(anchorX - left, arrowPad, Math.max(arrowPad, bubbleWidth - arrowPad));
  return { left, arrowLeft };
}
