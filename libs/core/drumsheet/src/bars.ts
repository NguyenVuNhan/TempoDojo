/** Price of a single bar whose length differs from the active metre (from rules.md). */
export const ODD_BAR_PRICE = 3;
/** Price of switching the active metre (each way) among metres 3 to 7. */
export const METRE_SWITCH_PRICE = 3;
/** Price of skipping a detected bar start inside a bar. */
export const SKIP_DOWNBEAT_PRICE = 1;
/** Price of starting a bar where no bar start was detected. */
export const ADD_DOWNBEAT_PRICE = 1;

const MAX_BAR_BEATS = 12;
const MIN_METRE = 3;
const MAX_METRE = 7;
const MIN_STEADY_RUN = 4;
const UNSTEADY_WINDOW = 8;
const TAIL_BEATS = 8;

export interface Bars {
  unit: 4 | 8;
  list: { from: number; to: number; steady: boolean; beats: number[] }[];
  /** True when `list[0]` is a shorter pickup bar before bar 1 (numbered 0 in DrumSheet). */
  pickup?: boolean;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function mostCommonWidth(downs: number[]): number {
  if (downs.length < 2) return 4;
  const counts = new Map<number, number>();
  for (let i = 1; i < downs.length; i++) {
    const gap = downs[i] - downs[i - 1];
    if (gap > 0) counts.set(gap, (counts.get(gap) ?? 0) + 1);
  }
  let best = 4;
  let bestCount = -1;
  for (const [gap, count] of counts) {
    if (count > bestCount) {
      best = gap;
      bestCount = count;
    }
  }
  return best >= 1 && best <= MAX_BAR_BEATS ? best : 4;
}

function tailBeatGap(beats: [t: number, down: 0 | 1][], duration: number): number {
  const start = Math.max(0, beats.length - TAIL_BEATS);
  const gaps: number[] = [];
  for (let i = start + 1; i < beats.length; i++) {
    const gap = beats[i][0] - beats[i - 1][0];
    if (gap > 0) gaps.push(gap);
  }
  if (gaps.length > 0) return median(gaps);
  return duration - beats[0][0];
}

/**
 * From felt beats. Null without a usable beat.
 *
 * Uses a metre-switching DP over metres 3 to 7 (switch price 3 each way, single odd bar price 3,
 * skipped or added bar start price 1); runs of at least 4 bars in an accepted metre are steady,
 * shorter deviations count as odd, and two or more odd bars within 8 bars mark that stretch unsteady.
 *
 * Beats before the first bar start form one shorter pickup bar (`pickup: true`, numbered 0 in
 * `DrumSheet`, not counted as odd or unsteady). The last bar is filled up to its metre's width at
 * the median distance of the last 8 beats, with `to` clamped to `duration` and beats past `duration`
 * left out.
 */
export function steadyBars(felt: [t: number, down: 0 | 1][], duration: number): Bars | null {
  if (!Number.isFinite(duration) || duration <= 0) return null;

  const clean: [t: number, down: 0 | 1][] = [];
  for (const beat of felt) {
    const t = beat[0];
    if (
      Number.isFinite(t) &&
      t >= 0 &&
      t < duration &&
      (clean.length === 0 || t > clean[clean.length - 1][0])
    ) {
      clean.push(beat);
    }
  }
  if (clean.length === 0) return null;

  let downs: number[] = [];
  for (let i = 0; i < clean.length; i++) {
    if (clean[i][1] === 1) downs.push(i);
  }
  if (downs.length === 0) return null;

  let width = mostCommonWidth(downs);
  if (width === 2) {
    width = 4;
    const paired: number[] = [];
    for (const x of downs) {
      if (paired.length === 0 || x - paired[paired.length - 1] !== 2) {
        paired.push(x);
      }
    }
    downs = paired;
  }

  const unit: 4 | 8 = width === 6 ? 8 : 4;
  const n = clean.length;
  const firstDown = downs[0];

  const metres: number[] = [width];
  for (let m = MIN_METRE; m <= MAX_METRE; m++) {
    if (m !== width) metres.push(m);
  }
  const numMetres = metres.length;
  const metreToIdx = new Map<number, number>();
  for (let i = 0; i < numMetres; i++) metreToIdx.set(metres[i], i);

  const downSet = new Set(downs);
  const downPrefix = new Int32Array(n + 1);
  for (let i = 0; i < n; i++) {
    downPrefix[i + 1] = downPrefix[i] + (downSet.has(i) ? 1 : 0);
  }

  let maxMetre = width;
  for (const m of metres) if (m > maxMetre) maxMetre = m;
  const maxEnd = n + maxMetre;

  const costs = new Float64Array(maxEnd * numMetres);
  costs.fill(Number.POSITIVE_INFINITY);
  const prevPos = new Int32Array(maxEnd * numMetres);
  prevPos.fill(-1);
  const prevMetre = new Int32Array(maxEnd * numMetres);
  prevMetre.fill(-1);

  costs[firstDown * numMetres] = 0;

  for (let end = firstDown + 1; end < maxEnd; end++) {
    const iMin = Math.max(firstDown, end - MAX_BAR_BEATS);
    const iMax = Math.min(end, n);
    const endClamped = Math.min(end, n);

    for (let i = iMin; i < iMax; i++) {
      const barLen = end - i;
      const skipped = downPrefix[endClamped] - downPrefix[i + 1];
      const basePen = (downSet.has(i) ? 0 : ADD_DOWNBEAT_PRICE) + SKIP_DOWNBEAT_PRICE * skipped;
      const srcBase = i * numMetres;
      const dstBase = end * numMetres;

      // Evaluate staying in the current metre first so ties never trigger unnecessary switches.
      for (let mIdx = 0; mIdx < numMetres; mIdx++) {
        const sc = costs[srcBase + mIdx];
        if (!Number.isFinite(sc)) continue;
        const cand = sc + basePen + (barLen === metres[mIdx] ? 0 : ODD_BAR_PRICE);
        const dst = dstBase + mIdx;
        if (cand < costs[dst]) {
          costs[dst] = cand;
          prevPos[dst] = i;
          prevMetre[dst] = mIdx;
        }
      }

      if (barLen >= MIN_METRE && barLen <= MAX_METRE) {
        const targetMIdx = metreToIdx.get(barLen);
        if (targetMIdx !== undefined) {
          const dst = dstBase + targetMIdx;
          for (let mIdx = 0; mIdx < numMetres; mIdx++) {
            if (mIdx === targetMIdx) continue;
            const sc = costs[srcBase + mIdx];
            if (!Number.isFinite(sc)) continue;
            const cand = sc + basePen + METRE_SWITCH_PRICE;
            if (cand < costs[dst]) {
              costs[dst] = cand;
              prevPos[dst] = i;
              prevMetre[dst] = mIdx;
            }
          }
        }
      }
    }
  }

  let bestCost = Number.POSITIVE_INFINITY;
  let bestEnd = -1;
  let bestMIdx = -1;
  for (let mIdx = 0; mIdx < numMetres; mIdx++) {
    const m = metres[mIdx];
    for (let end = n; end < n + m; end++) {
      const c = costs[end * numMetres + mIdx];
      if (c < bestCost) {
        bestCost = c;
        bestEnd = end;
        bestMIdx = mIdx;
      }
    }
  }
  if (bestEnd < 0) return null;

  const starts: number[] = [];
  let curPos = bestEnd;
  let curMIdx = bestMIdx;
  while (curPos > firstDown) {
    const cell = curPos * numMetres + curMIdx;
    const p = prevPos[cell];
    const pm = prevMetre[cell];
    starts.push(p);
    curPos = p;
    curMIdx = pm;
  }
  starts.reverse();

  const barCount = starts.length;
  const lengths = new Array<number>(barCount);
  for (let k = 0; k < barCount; k++) {
    const endIdx = k + 1 < barCount ? starts[k + 1] : bestEnd;
    lengths[k] = endIdx - starts[k];
  }

  const isOdd = new Array<boolean>(barCount).fill(false);
  for (let r0 = 0; r0 < barCount; ) {
    let r1 = r0 + 1;
    while (r1 < barCount && lengths[r1] === lengths[r0]) r1++;
    const len = lengths[r0];
    const acceptedRun = len >= MIN_METRE && len <= MAX_METRE && r1 - r0 >= MIN_STEADY_RUN;
    if (len !== width && !acceptedRun) {
      for (let k = r0; k < r1; k++) isOdd[k] = true;
    }
    r0 = r1;
  }

  const oddIndices: number[] = [];
  for (let k = 0; k < barCount; k++) {
    if (isOdd[k]) oddIndices.push(k);
  }

  const steady = new Array<boolean>(barCount).fill(true);
  for (let i = 0; i + 1 < oddIndices.length; i++) {
    if (oddIndices[i + 1] - oddIndices[i] < UNSTEADY_WINDOW) {
      for (let k = oddIndices[i]; k <= oddIndices[i + 1]; k++) steady[k] = false;
    }
  }

  const list: Bars['list'] = [];
  const hasPickup = firstDown > 0;
  if (hasPickup) {
    const pickupBeats: number[] = [];
    for (let i = 0; i < firstDown; i++) pickupBeats.push(clean[i][0]);
    list.push({
      from: clean[0][0],
      to: clean[firstDown][0],
      steady: true,
      beats: pickupBeats,
    });
  }

  const tailGap = tailBeatGap(clean, duration);
  for (let k = 0; k < barCount; k++) {
    const s0 = starts[k];
    if (k + 1 < barCount) {
      const s1 = starts[k + 1];
      const beats: number[] = [];
      for (let i = s0; i < s1; i++) beats.push(clean[i][0]);
      list.push({
        from: clean[s0][0],
        to: clean[s1][0],
        steady: steady[k],
        beats,
      });
    } else {
      const targetLen = bestEnd - s0;
      const beats: number[] = [];
      for (let i = s0; i < n; i++) beats.push(clean[i][0]);
      while (beats.length < targetLen) {
        const next = beats[beats.length - 1] + tailGap;
        if (next >= duration) break;
        beats.push(next);
      }
      const from = beats[0];
      const to = Math.min(duration, beats[beats.length - 1] + tailGap);
      list.push({
        from,
        to,
        steady: steady[k],
        beats,
      });
    }
  }

  return hasPickup ? { unit, list, pickup: true } : { unit, list };
}

/** Share of the song's time in bars that aren't steady. Above 0.2 the sheet is doubtful. */
export function unsteadyShare(bars: Bars): number {
  let total = 0;
  let unsteady = 0;
  for (const bar of bars.list) {
    const span = Math.max(0, bar.to - bar.from);
    total += span;
    if (!bar.steady) unsteady += span;
  }
  return total > 0 ? unsteady / total : 0;
}
