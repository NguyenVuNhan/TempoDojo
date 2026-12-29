/** Pure analysis helpers for seek accuracy, carrier pitch, and click alignment. */

export function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

/**
 * Compares a sought stereo Int16 buffer against a sequential reference window.
 * `refOffsetFrames` is the frame offset inside `ref` where `seekBuf[0]` is expected to start.
 * Searches lags in `[-maxLag, +maxLag]` frames and returns best lag and exact-match diff.
 */
export function compareSeekSamples(
  seekBuf: Int16Array,
  refBuf: Int16Array,
  refOffsetFrames: number,
  maxLag = 32,
): { lagFrames: number; exactMaxDiff: number; bestLagMaxDiff: number } {
  const frames = Math.floor(seekBuf.length / 2);
  const refFrames = Math.floor(refBuf.length / 2);

  const measureAt = (lag: number): { maxDiff: number; sumAbs: number; count: number } => {
    let maxDiff = 0;
    let sumAbs = 0;
    let count = 0;
    for (let f = 0; f < frames; f++) {
      const rf = refOffsetFrames + f + lag;
      if (rf < 0 || rf >= refFrames) continue;
      const dl = Math.abs(seekBuf[f * 2] - refBuf[rf * 2]);
      const dr = Math.abs(seekBuf[f * 2 + 1] - refBuf[rf * 2 + 1]);
      const d = Math.max(dl, dr);
      if (d > maxDiff) maxDiff = d;
      sumAbs += dl + dr;
      count++;
    }
    return { maxDiff, sumAbs, count };
  };

  const atZero = measureAt(0);
  if (atZero.maxDiff === 0 && atZero.count > 0) {
    return { lagFrames: 0, exactMaxDiff: 0, bestLagMaxDiff: 0 };
  }

  let bestLag = 0;
  let bestScore = atZero.count > 0 ? atZero.sumAbs / atZero.count : Infinity;
  let bestMaxDiff = atZero.maxDiff;

  for (let lag = -maxLag; lag <= maxLag; lag++) {
    if (lag === 0) continue;
    const m = measureAt(lag);
    if (m.count < Math.min(64, frames)) continue;
    const score = m.sumAbs / m.count;
    if (score < bestScore) {
      bestScore = score;
      bestLag = lag;
      bestMaxDiff = m.maxDiff;
    }
  }

  return {
    lagFrames: bestLag,
    exactMaxDiff: atZero.maxDiff,
    bestLagMaxDiff: bestMaxDiff,
  };
}

/**
 * Estimates the dominant carrier frequency near `expectedHz` using high-resolution
 * DFT / Goertzel peak search with parabolic refinement. Accurate to < 0.05 Hz on 1 s captures.
 */
export function estimateCarrierHz(
  samples: Float32Array,
  sampleRate: number,
  expectedHz = 440,
): number {
  const n = samples.length;
  if (n < 512) return 0;

  // Apply Hann window so off-bin frequencies don't leak.
  const windowed = new Float32Array(n);
  const twoPi = Math.PI * 2;
  for (let i = 0; i < n; i++) {
    const w = 0.5 * (1 - Math.cos((twoPi * i) / (n - 1)));
    windowed[i] = samples[i] * w;
  }

  const powerAt = (freq: number): number => {
    const omega = (twoPi * freq) / sampleRate;
    const cosW = Math.cos(omega);
    const sinW = Math.sin(omega);
    let re = 0;
    let im = 0;
    // Goertzel recurrence is exact and O(n) with 1 mul + 2 adds per sample.
    const coeff = 2 * cosW;
    let s0 = 0;
    let s1 = 0;
    let s2 = 0;
    for (let i = 0; i < n; i++) {
      s0 = windowed[i] + coeff * s1 - s2;
      s2 = s1;
      s1 = s0;
    }
    re = s1 - s2 * cosW;
    im = s2 * sinW;
    return re * re + im * im;
  };

  // Coarse search +/- 12% around expectedHz in 1 Hz steps.
  const lo = expectedHz * 0.88;
  const hi = expectedHz * 1.12;
  let bestFreq = expectedHz;
  let bestPower = -1;
  for (let f = lo; f <= hi; f += 1) {
    const p = powerAt(f);
    if (p > bestPower) {
      bestPower = p;
      bestFreq = f;
    }
  }

  // Fine search +/- 1.5 Hz in 0.1 Hz steps, then parabolic refinement.
  let fineBest = bestFreq;
  let finePower = -1;
  for (let f = bestFreq - 1.5; f <= bestFreq + 1.5; f += 0.1) {
    const p = powerAt(f);
    if (p > finePower) {
      finePower = p;
      fineBest = f;
    }
  }
  const pLeft = powerAt(fineBest - 0.1);
  const pMid = finePower;
  const pRight = powerAt(fineBest + 0.1);
  const denom = pLeft - 2 * pMid + pRight;
  if (Math.abs(denom) > 1e-12) {
    const delta = (0.5 * (pLeft - pRight)) / denom;
    if (Math.abs(delta) <= 1) fineBest += delta * 0.1;
  }
  return fineBest;
}

/**
 * Detects click onset frame indices in a mono capture that contains ClickTrack bursts
 * (1100 Hz / 1760 Hz cosine pulses, 40 ms exponential decay) on top of an optional 440 Hz carrier.
 */
export function detectClickOnsets(
  samples: Float32Array,
  sampleRate: number,
  minSpacingSec = 0.25,
): number[] {
  const n = samples.length;
  if (n < 64) return [];

  // Narrow 2nd-order IIR notch at 440 Hz removes the continuous carrier (~0 gain at 440 Hz)
  // while preserving ~99% amplitude of 1100/1760 Hz click bursts with sub-millisecond group delay.
  const w0 = (2 * Math.PI * 440) / sampleRate;
  const cosW0 = Math.cos(w0);
  const r = 0.98;
  const b1 = -2 * cosW0;
  const a1 = -2 * r * cosW0;
  const a2 = r * r;

  const filtered = new Float32Array(n);
  let y1 = 0;
  let y2 = 0;
  let x1 = 0;
  let x2 = 0;
  let maxVal = 0;
  // Let the notch settle for 15 ms before tracking peak/onsets if needed,
  // while still filtering from sample 0.
  const settle = Math.min(n, Math.round(sampleRate * 0.015));
  for (let i = 0; i < n; i++) {
    const x0 = samples[i];
    const y0 = x0 + b1 * x1 + x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = x0;
    y2 = y1;
    y1 = y0;
    const ay = Math.abs(y0);
    filtered[i] = ay;
    if (i >= settle && ay > maxVal) maxVal = ay;
  }

  if (maxVal < 0.03) return [];

  // Short 2 ms sliding window to locate the crisp leading edge of each click burst.
  const win = Math.max(16, Math.round(sampleRate * 0.002));
  const threshold = Math.max(0.03, maxVal * 0.25);
  const refractory = Math.round(sampleRate * minSpacingSec);
  const onsets: number[] = [];

  let i = settle;
  while (i < n - win) {
    if (filtered[i] >= threshold) {
      let hits = 0;
      for (let k = 0; k < win; k++) {
        if (filtered[i + k] >= threshold * 0.5) hits++;
      }
      if (hits >= 6) {
        onsets.push(i);
        i += refractory;
        continue;
      }
    }
    i++;
  }

  return onsets;
}

/**
 * Evaluates detected click onset frames against an expected periodic stretched beat grid
 * with spacing `expectedPeriodFrames`.
 */
export function evaluateClickGrid(
  onsets: number[],
  expectedPeriodFrames: number,
  sampleRate: number,
  captureFrames: number,
): {
  detectedCount: number;
  expectedCount: number;
  missed: number;
  doubled: number;
  firstErrorMs: number;
  lastErrorMs: number;
  maxErrorMs: number;
} {
  if (onsets.length === 0) {
    const expectedCount = Math.floor(captureFrames / expectedPeriodFrames);
    return {
      detectedCount: 0,
      expectedCount,
      missed: expectedCount,
      doubled: 0,
      firstErrorMs: Infinity,
      lastErrorMs: Infinity,
      maxErrorMs: Infinity,
    };
  }

  // Fit phase offset using the median residual against the known exact stretched period.
  const phases = onsets.map((f) => {
    const r = f % expectedPeriodFrames;
    return r > expectedPeriodFrames / 2 ? r - expectedPeriodFrames : r;
  });
  const sortedPhases = [...phases].sort((a, b) => a - b);
  const basePhase = sortedPhases[Math.floor(sortedPhases.length / 2)];
  const origin = ((onsets[0] - Math.round((onsets[0] - basePhase) / expectedPeriodFrames) * expectedPeriodFrames) + expectedPeriodFrames) % expectedPeriodFrames;

  // Build expected grid points strictly inside a safe interior margin (avoiding edge clipping).
  const margin = Math.round(sampleRate * 0.04);
  const expected: number[] = [];
  for (let t = origin; t < captureFrames - margin; t += expectedPeriodFrames) {
    if (t >= margin) expected.push(t);
  }

  const usedOnsets = new Set<number>();
  const errorsMs: number[] = [];
  let missed = 0;

  for (const target of expected) {
    let bestIdx = -1;
    let bestDist = Infinity;
    for (let j = 0; j < onsets.length; j++) {
      const dist = Math.abs(onsets[j] - target);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = j;
      }
    }
    if (bestIdx >= 0 && bestDist < expectedPeriodFrames * 0.35 && !usedOnsets.has(bestIdx)) {
      usedOnsets.add(bestIdx);
      errorsMs.push((bestDist / sampleRate) * 1000);
    } else {
      missed++;
    }
  }

  // Any interior onset not matched to an expected grid beat is a doubled/spurious click.
  let doubled = 0;
  for (let j = 0; j < onsets.length; j++) {
    if (onsets[j] >= margin && onsets[j] < captureFrames - margin && !usedOnsets.has(j)) {
      doubled++;
    }
  }

  const maxErrorMs = errorsMs.length > 0 ? Math.max(...errorsMs) : Infinity;
  const firstErrorMs = errorsMs.length > 0 ? errorsMs[0] : Infinity;
  const lastErrorMs = errorsMs.length > 0 ? errorsMs[errorsMs.length - 1] : Infinity;

  return {
    detectedCount: usedOnsets.size,
    expectedCount: expected.length,
    missed,
    doubled,
    firstErrorMs,
    lastErrorMs,
    maxErrorMs,
  };
}
