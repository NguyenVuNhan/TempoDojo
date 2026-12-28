type Beats = [t: number, down: 0 | 1][];

/** Faster than this, a listener hears every second beat as the beat. */
const FASTEST = 180;
/** Beats looked at on each side for the tempo at one place. */
const SIDE = 8;
/** What changing the way of counting costs, against being off the song's tempo beat by beat. */
const SWITCH = 2;
const MIN_BEATS = 8;
const MIN_BPM = 30;
const MAX_BPM = 360;

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** The average of the middle half: steadier than one middle value, and strays don't count. */
function middle(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const cut = Math.floor(sorted.length / 4);
  const kept = sorted.slice(cut, sorted.length - cut);
  return kept.reduce((sum, value) => sum + value, 0) / kept.length;
}

/** BPM around each beat. The detector rounds to 0.02 s, so it measures over several beats at once, not from one to the next. */
function tempos(beats: Beats): number[] {
  const span = Math.min(SIDE, beats.length - 1);
  const over: number[] = [];
  for (let i = 0; i + span < beats.length; i++) over.push((60 * span) / (beats[i + span][0] - beats[i][0]));
  return beats.map((_, i) => {
    const from = Math.max(0, Math.min(over.length - 1, i - span));
    return middle(over.slice(from, Math.max(from + 1, Math.min(over.length, i + 1))));
  });
}

/**
 * For each beat, whether the detector counts twice as fast there as a listener does: always above FASTEST, and otherwise
 * where half is closer to the tempo of the whole song. A few beats alone don't change the way of counting.
 */
function doubled(beats: Beats): boolean[] {
  const song = median(tempos(beats).map((bpm) => (bpm > FASTEST ? bpm / 2 : bpm)));
  // Beat by beat, so that the way of counting changes exactly where the detector's does.
  const found = beats.map((_, i) => {
    const from = Math.min(i, beats.length - 2);
    return 60 / (beats[from + 1][0] - beats[from][0]);
  });
  const off = (bpm: number) => Math.abs(Math.log(bpm / song));
  // The cheapest way through the song, ending in either way of counting, and how each step got there.
  let plain = 0;
  let half = 0;
  const cameFromHalf: [plain: boolean, half: boolean][] = [];
  for (const bpm of found) {
    const toPlain = half + SWITCH < plain;
    const toHalf = half <= plain + SWITCH;
    cameFromHalf.push([toPlain, toHalf]);
    const nextPlain = (toPlain ? half + SWITCH : plain) + off(bpm) + (bpm > FASTEST ? 1 : 0);
    half = (toHalf ? half : plain + SWITCH) + off(bpm / 2);
    plain = nextPlain;
  }
  const result: boolean[] = [];
  let now = half < plain;
  for (let i = found.length - 1; i >= 0; i--) {
    result[i] = now;
    now = cameFromHalf[i][now ? 1 : 0];
  }
  return result;
}

/** Every second beat of a doubled stretch, on the side the bars start on. */
function everySecond(beats: Beats, first: number, last: number): Beats {
  const downs: number[] = [];
  for (let i = first; i < last; i++) if (beats[i][1] === 1) downs.push(i);
  let side = downs.length > 0 ? downs[0] % 2 : first % 2;
  const kept: Beats = [];
  for (let i = first; i < last; i++) {
    if (beats[i][1] === 1 && i % 2 !== side) {
      const next = downs[downs.indexOf(i) + 1];
      // One bar with an odd number of beats moves the bars after it; a single stray bar start doesn't.
      if (next !== undefined && next % 2 === i % 2) {
        side = i % 2;
        // The one kept last is right before this one: a longer wait sounds better than two clicks close together.
        kept.pop();
      }
    }
    if (i % 2 === side) kept.push(beats[i]);
  }
  return kept;
}

/** The beats a listener would tap. With `double`, twice as many: for music that really is that fast. */
export function feltBeats(beats: Beats | undefined, double = false): Beats {
  const clean: Beats = [];
  for (const beat of beats ?? []) {
    if (Number.isFinite(beat[0]) && (clean.length === 0 || beat[0] > clean[clean.length - 1][0])) clean.push(beat);
  }
  if (clean.length < MIN_BEATS) return clean;
  const half = doubled(clean);
  const felt: Beats = [];
  for (let first = 0; first < clean.length; ) {
    let last = first + 1;
    while (last < clean.length && half[last] === half[first]) last++;
    if (half[first]) {
      felt.push(...(double ? clean.slice(first, last) : everySecond(clean, first, last)));
    } else {
      for (let i = first; i < last; i++) {
        felt.push(clean[i]);
        if (double && i + 1 < clean.length) felt.push([(clean[i][0] + clean[i + 1][0]) / 2, 0]);
      }
    }
    first = last;
  }
  return felt;
}

const usable = (bpm: number): number | null => (bpm >= MIN_BPM && bpm <= MAX_BPM ? bpm : null);

/** The BPM of a song's felt beats at a moment, at full speed; null without enough beats. */
export function tempoFinder(felt: Beats): (time: number) => number | null {
  if (felt.length < MIN_BEATS) return () => null;
  const found = tempos(felt);
  return (time) => {
    let low = 0;
    let high = felt.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (felt[mid][0] <= time) low = mid;
      else high = mid - 1;
    }
    return usable(found[low]);
  };
}

/** One whole BPM for the song: the one most of its felt beats have. */
export function feltBpm(felt: Beats): number | null {
  if (felt.length < MIN_BEATS) return null;
  const bpm = usable(median(tempos(felt)));
  return bpm === null ? null : Math.round(bpm);
}
