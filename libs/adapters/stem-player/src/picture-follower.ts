import type { VideoPlayer } from '@tempodojo/youtube';

type Picture = Pick<VideoPlayer, 'time' | 'duration' | 'seek'>;

const INITIAL_LEAD = 0.3;
const MIN_LEAD = 0;
const MAX_LEAD = 1.5;
const SETTLE_MS = 1000;
const READINGS = 3;
const TOLERANCE = 0.12;
const SHORT_WAIT_MS = 3000;
const LONG_WAIT_MS = 12_000;
const UNHELPFUL_LIMIT = 3;
const END_MARGIN = 0.5;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function median3(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[1];
}

export class PictureFollower {
  private lead = INITIAL_LEAD;
  private readings: number[] = [];
  private lastJumpAt = -Infinity;
  private needsLead = false;
  private unhelpful = 0;

  constructor(
    private readonly picture: Picture,
    private readonly wanted: () => number,
    private readonly rate: () => number,
    private readonly now: () => number = () => Date.now(),
  ) {}

  /** Called every 250 ms while both run. */
  look(): void {
    const w = this.wanted();
    const end = this.picture.duration();
    const r = this.rate();
    if (!(end > 0) || w >= end - END_MARGIN || !(r > 0)) return;

    const t = this.now();
    if (t - this.lastJumpAt < SETTLE_MS) return;

    const diff = (this.picture.time() - w) / r;
    this.readings.push(diff);
    if (this.readings.length > READINGS) this.readings.shift();
    if (this.readings.length < READINGS) return;

    const med = median3(this.readings);
    if (this.needsLead) {
      this.needsLead = false;
      this.lead = clamp(this.lead - med, MIN_LEAD, MAX_LEAD);
    }

    if (Math.abs(med) <= TOLERANCE) {
      if (t - this.lastJumpAt >= SHORT_WAIT_MS) this.unhelpful = 0;
      return;
    }

    const wait = this.unhelpful >= UNHELPFUL_LIMIT ? LONG_WAIT_MS : SHORT_WAIT_MS;
    if (t - this.lastJumpAt < wait) return;

    this.unhelpful++;
    this.seekNow(w, end, r, t);
  }

  /** Sends the picture to the sound right now: after a jump or a loop's restart. */
  jump(): void {
    const w = this.wanted();
    const end = this.picture.duration();
    const r = this.rate();
    if (!(end > 0) || w >= end - END_MARGIN || !(r > 0)) return;
    this.seekNow(w, end, r, this.now());
  }

  /** Both were stopped. Forgets the readings, keeps what was learned. */
  rest(): void {
    this.readings = [];
    this.needsLead = false;
  }

  private seekNow(w: number, end: number, r: number, t: number): void {
    this.picture.seek(clamp(w + this.lead * r, 0, end));
    this.lastJumpAt = t;
    this.readings = [];
    this.needsLead = true;
  }
}
