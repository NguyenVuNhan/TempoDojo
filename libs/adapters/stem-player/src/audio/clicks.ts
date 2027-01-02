/*
 * Timing rule shared by both classes: `fed` counts every song frame given to the
 * stretcher. A frame read when the count was f is heard once `fed` reaches
 * f + inputLatency, and then outputLatency output frames later. This holds across
 * loops and speed changes because it never refers to a tempo or a speed.
 */

const PENDING = 256;
const VOICES = 8;

/** Music quieter than this (root mean square) gets the click at its plain loudness; louder music lifts it. */
const QUIET = 0.04;
const MAX_LIFT = 5;
/** Leaves the click some room below full scale. */
const MAX_PEAK = 0.9;
/** How far the music steps back at the start of a click. */
const DUCK = 0.4;
/** Seconds the measured loudness takes to rise and to fall: a drum hit counts, a short rest doesn't. */
const RISE = 0.05;
const FALL = 1;

/** Plays a click on each beat, in step with the slowed-down music. */
export class ClickTrack {
  private readonly sampleRate: number;
  private readonly inputLatency: number;
  private readonly outputLatency: number;
  private readonly length: number;
  private frames: Int32Array = new Int32Array(0);
  private downs: Uint8Array = new Uint8Array(0);
  private volume = 0;
  private targetVolume = 0;
  private readonly rampStep: number;
  /** Mean square of the music, smoothed. */
  private loudness = 0;
  private outFrame = 0;
  // Beats already read but not yet reached by the stretcher (ring buffer).
  private readonly dueFed = new Float64Array(PENDING);
  private readonly dueDown = new Uint8Array(PENDING);
  private head = 0;
  private tail = 0;
  // Clicks with a known start in output frames.
  private readonly voiceStart = new Float64Array(VOICES).fill(-Infinity);
  private readonly voiceDown = new Uint8Array(VOICES);
  private readonly voiceLift = new Float32Array(VOICES).fill(1);
  private nextVoice = 0;

  constructor(sampleRate: number, inputLatency: number, outputLatency: number) {
    this.sampleRate = sampleRate;
    this.inputLatency = inputLatency;
    this.outputLatency = outputLatency;
    this.length = Math.round(sampleRate * 0.04);
    this.rampStep = 1 / Math.max(1, Math.round(sampleRate * 0.004));
  }

  /** Beat positions in song frames, ascending. */
  setBeats(frames: Int32Array, downs: Uint8Array): void {
    this.frames = frames;
    this.downs = downs;
  }

  setVolume(volume: number): void {
    this.targetVolume = volume;
    if (this.outFrame === 0) this.volume = volume;
  }

  reset(): void {
    this.head = this.tail = this.outFrame = this.loudness = 0;
    this.volume = this.targetVolume;
    this.voiceStart.fill(-Infinity);
  }

  /** Call for each run of song frames read, before `render` for the same block. */
  onRead(fromFrame: number, count: number, fedBefore: number): void {
    for (let i = this.firstBeatAt(fromFrame); i < this.frames.length && this.frames[i] < fromFrame + count; i++) {
      const slot = this.tail++ % PENDING;
      this.dueFed[slot] = fedBefore + (this.frames[i] - fromFrame) + this.inputLatency;
      this.dueDown[slot] = this.downs[i];
    }
  }

  /** Adds clicks, above the music that is there, to a block during which the stretcher went from `fedBefore` to `fedAfter`. */
  render(outL: Float32Array, outR: Float32Array, fedBefore: number, fedAfter: number): void {
    const n = outL.length;
    while (this.head < this.tail && this.dueFed[this.head % PENDING] < fedAfter) {
      const slot = this.head++ % PENDING;
      const into = ((this.dueFed[slot] - fedBefore) / (fedAfter - fedBefore)) * n;
      this.voiceStart[this.nextVoice] = Math.round(this.outFrame + into + this.outputLatency);
      this.voiceDown[this.nextVoice] = this.dueDown[slot];
      this.nextVoice = (this.nextVoice + 1) % VOICES;
    }
    this.listen(outL, outR);
    if (this.volume > 0 || this.targetVolume > 0) {
      const lift = Math.min(MAX_LIFT, Math.max(1, Math.sqrt(this.loudness) / QUIET));
      const ramp = this.volume !== this.targetVolume;
      const blockStartVol = this.volume;
      for (let v = 0; v < VOICES; v++) {
        const start = this.voiceStart[v] - this.outFrame;
        if (start >= n || start + this.length <= 0) continue;
        // One loudness for the whole click, set where it begins.
        if (start >= 0) this.voiceLift[v] = lift;
        const step = (2 * Math.PI * (this.voiceDown[v] ? 1760 : 1100)) / this.sampleRate;
        const iStart = Math.max(0, start);
        const iEnd = Math.min(n, start + this.length);
        for (let i = iStart; i < iEnd; i++) {
          let vol = blockStartVol;
          if (ramp) {
            const delta = this.targetVolume - blockStartVol;
            const moved = Math.min(Math.abs(delta), (i + 1) * this.rampStep);
            vol = blockStartVol + Math.sign(delta) * moved;
          }
          if (vol <= 0) continue;
          const t = i - start;
          const peak = Math.min(MAX_PEAK, vol * 0.5 * this.voiceLift[v]);
          // Cosine, so the very first sample is already audible.
          const sample = Math.cos(step * t) * Math.exp((-90 * t) / this.sampleRate) * peak;
          // Eased in over a millisecond, or the step itself would be heard.
          const duckScale = Math.min(1, vol / 0.1);
          const music =
            1 - DUCK * duckScale * Math.min(1, t / (this.sampleRate / 1000)) * Math.exp((-60 * t) / this.sampleRate);
          outL[i] = outL[i] * music + sample;
          outR[i] = outR[i] * music + sample;
        }
      }
      if (ramp) {
        const delta = this.targetVolume - blockStartVol;
        const moved = Math.min(Math.abs(delta), n * this.rampStep);
        this.volume = blockStartVol + Math.sign(delta) * moved;
      }
    }
    this.outFrame += n;
  }

  /** Follows how loud the music is. Call before anything is added to the block. */
  private listen(left: Float32Array, right: Float32Array): void {
    const n = left.length;
    let sum = 0;
    for (let i = 0; i < n; i++) sum += left[i] * left[i] + right[i] * right[i];
    const now = sum / (2 * n);
    const seconds = now > this.loudness ? RISE : FALL;
    this.loudness += (now - this.loudness) * (1 - Math.exp(-n / this.sampleRate / seconds));
  }

  private firstBeatAt(frame: number): number {
    let lo = 0;
    let hi = this.frames.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.frames[mid] < frame) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }
}

const HISTORY = 1024;

/** Works out which song position is being heard right now. */
export class Timeline {
  /** How many times a loop has restarted, as heard. */
  wraps = 0;
  private readonly inputLatency: number;
  private readonly outputLatency: number;
  private start = 0;
  private outFrame = 0;
  private lastFed = 0;
  private readonly runFed = new Float64Array(HISTORY);
  private readonly runPos = new Float64Array(HISTORY);
  private readonly runWrap = new Uint8Array(HISTORY);
  private runHead = 0;
  private runTail = 0;
  private readonly blockOut = new Float64Array(HISTORY);
  private readonly blockFed = new Float64Array(HISTORY);
  private blockHead = 0;
  private blockTail = 0;

  constructor(inputLatency: number, outputLatency: number) {
    this.inputLatency = inputLatency;
    this.outputLatency = outputLatency;
  }

  reset(position: number): void {
    this.start = position;
    this.wraps = this.outFrame = this.lastFed = 0;
    this.runHead = this.runTail = this.blockHead = this.blockTail = 0;
  }

  /** `wrapped` marks the first run after a loop restarted. */
  onRead(fromFrame: number, fedBefore: number, wrapped: boolean): void {
    const slot = this.runTail++ % HISTORY;
    this.runFed[slot] = fedBefore;
    this.runPos[slot] = fromFrame;
    this.runWrap[slot] = wrapped ? 1 : 0;
  }

  onRender(outFrames: number, fedBefore: number, fedAfter: number): void {
    const slot = this.blockTail++ % HISTORY;
    this.blockOut[slot] = this.outFrame;
    this.blockFed[slot] = fedBefore;
    this.outFrame += outFrames;
    this.lastFed = fedAfter;
  }

  /** Song frame heard at the end of the last rendered block. */
  heard(): number {
    const at = this.outFrame - this.outputLatency;
    if (at <= 0) return this.start;
    while (this.blockHead + 1 < this.blockTail && this.blockOut[(this.blockHead + 1) % HISTORY] <= at) this.blockHead++;
    const slot = this.blockHead % HISTORY;
    const next = (this.blockHead + 1) % HISTORY;
    const isLast = this.blockHead + 1 === this.blockTail;
    const nextOut = isLast ? this.outFrame : this.blockOut[next];
    const nextFed = isLast ? this.lastFed : this.blockFed[next];
    const part = (at - this.blockOut[slot]) / (nextOut - this.blockOut[slot]);
    const fed = this.blockFed[slot] + part * (nextFed - this.blockFed[slot]) - this.inputLatency;
    if (fed <= 0) return this.start;
    while (this.runHead + 1 < this.runTail && this.runFed[(this.runHead + 1) % HISTORY] <= fed) {
      this.runHead++;
      if (this.runWrap[this.runHead % HISTORY]) this.wraps++;
    }
    const run = this.runHead % HISTORY;
    return this.runPos[run] + fed - this.runFed[run];
  }
}

/** Four audible beats on the output clock. No song grid or song click volume is required. */
export class CountIn {
  private readonly track: ClickTrack;
  private readonly beatFrames: number;
  private elapsed = 0;
  private digit = 0;
  private speed = 0;
  private origin = 0;

  constructor(sampleRate: number, readonly frame: number, bpm: number) {
    this.beatFrames = (60 * sampleRate) / bpm;
    this.track = new ClickTrack(sampleRate, 0, 0);
    this.track.setBeats(Int32Array.of(0, 1), Uint8Array.of(1, 0));
    this.track.setVolume(1);
  }

  remaining(speed: number): number {
    // A trainer can change the rate just after a wrap. Preserve the beat phase.
    if (speed !== this.speed) {
      this.origin = this.elapsed - (this.elapsed - this.origin) * this.speed / speed;
      this.speed = speed;
    }
    return Math.max(0, this.at(4) - this.elapsed);
  }

  private at(beat: number): number {
    return Math.round(this.origin + beat * this.beatFrames / this.speed);
  }

  render(left: Float32Array, right: Float32Array, notify: (digit: number) => void): void {
    const end = this.elapsed + left.length;
    while (this.digit < 4 && this.at(this.digit) < end) {
      this.track.onRead(this.digit === 0 ? 0 : 1, 1, this.at(this.digit));
      notify(++this.digit);
    }
    this.track.render(left, right, this.elapsed, end);
    this.elapsed = end;
  }
}
