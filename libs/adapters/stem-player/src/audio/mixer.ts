import { PARTS, PIECE_FRAMES } from '../types';

const PART_COUNT = PARTS.length;
const GAIN_RAMP_FRAMES = 441;
const CROSSFADE_FRAMES = 220;
const MIN_CROSSFADE_LOOP = CROSSFADE_FRAMES * 2;
const INT16_SCALE = 1 / 32768;

export type ReadResult = { frames: number; wrapped: boolean };

export class PartMixer {
  position = 0;

  private readonly totalFrames: number;
  private readonly pieceFrames: number;
  private readonly pieces = new Map<number, Int16Array[]>();
  private readonly currentGains = new Float64Array(PART_COUNT);
  private readonly targetGains = new Float64Array(PART_COUNT);
  private readonly gainSteps = new Float64Array(PART_COUNT);
  private rampRemaining = 0;
  private loop: { a: number; b: number } | null = null;
  private xfadeRemaining = 0;
  private xfadePos = 0;
  private xfadeIndex = 0;
  private tmpL = 0;
  private tmpR = 0;

  constructor(totalFrames: number, pieceFrames = PIECE_FRAMES, private readonly local = false) {
    this.totalFrames = Math.max(0, Math.floor(totalFrames));
    this.pieceFrames = Math.max(1, Math.floor(pieceFrames));
    for (let i = 0; i < PART_COUNT; i++) {
      this.currentGains[i] = 1;
      this.targetGains[i] = 1;
    }
  }

  addPiece(index: number, parts: Int16Array[]): void {
    this.pieces.set(index, parts);
  }

  dropPiece(index: number): void {
    this.pieces.delete(index);
  }

  hasPiece(index: number): boolean {
    return this.pieces.has(index);
  }

  setGains(gains: number[]): void {
    let changed = false;
    for (let i = 0; i < PART_COUNT; i++) {
      if ((gains[i] ?? 0) !== this.targetGains[i]) {
        changed = true;
        break;
      }
    }
    if (!changed) return;

    for (let i = 0; i < PART_COUNT; i++) {
      const target = gains[i] ?? 0;
      this.targetGains[i] = target;
      this.gainSteps[i] = (target - this.currentGains[i]) / GAIN_RAMP_FRAMES;
    }
    this.rampRemaining = GAIN_RAMP_FRAMES;
  }

  setLoop(loop: { a: number; b: number } | null): void {
    if (loop === null) {
      this.loop = null;
      this.xfadeRemaining = 0;
      return;
    }
    const a = Math.max(0, Math.floor(loop.a));
    const b = Math.min(this.totalFrames, Math.floor(loop.b));
    if (b <= a) {
      this.loop = null;
      this.xfadeRemaining = 0;
      return;
    }
    if (this.loop && this.loop.a === a && this.loop.b === b) {
      return;
    }
    this.loop = { a, b };
    this.xfadeRemaining = 0;
  }

  seek(frame: number): void {
    this.position = Math.max(0, Math.min(this.totalFrames, Math.floor(frame)));
    this.xfadeRemaining = 0;
  }

  read(n: number, left: Float32Array, right: Float32Array): ReadResult | null {
    const count = Math.max(0, Math.min(n, left.length, right.length));
    if (!this.hasNeededPieces(count)) {
      return null;
    }

    let pos = this.position;
    const total = this.totalFrames;
    const loop = this.loop;
    let wrapped = false;
    let written = 0;

    while (written < count && pos < total) {
      if (this.rampRemaining > 0) {
        this.rampRemaining--;
        if (this.rampRemaining === 0) {
          for (let p = 0; p < PART_COUNT; p++) {
            this.currentGains[p] = this.targetGains[p];
            this.gainSteps[p] = 0;
          }
        } else {
          for (let p = 0; p < PART_COUNT; p++) {
            this.currentGains[p] += this.gainSteps[p];
          }
        }
      }

      this.sampleAt(pos);
      let l = this.tmpL;
      let r = this.tmpR;

      if (this.xfadeRemaining > 0) {
        const fadeIn = this.xfadeIndex / CROSSFADE_FRAMES;
        const fadeOut = 1 - fadeIn;
        // Missing tail pieces and frames past totalFrames contribute silence.
        this.sampleAt(this.xfadePos);
        l = l * fadeIn + this.tmpL * fadeOut;
        r = r * fadeIn + this.tmpR * fadeOut;
        this.xfadePos++;
        this.xfadeIndex++;
        this.xfadeRemaining--;
      }

      left[written] = l;
      right[written] = r;
      written++;

      if (loop !== null && pos === loop.b - 1) {
        wrapped = true;
        pos = loop.a;
        // A local loop ending at EOF has no following audio to fade from.
        if (loop.b - loop.a >= MIN_CROSSFADE_LOOP && !(this.local && loop.b === total)) {
          this.xfadeRemaining = CROSSFADE_FRAMES;
          this.xfadePos = loop.b;
          this.xfadeIndex = 0;
        } else {
          this.xfadeRemaining = 0;
        }
      } else {
        pos++;
      }
    }

    this.position = pos;
    return { frames: written, wrapped };
  }

  private hasNeededPieces(count: number): boolean {
    let pos = this.position;
    let remaining = count;
    const loop = this.loop;
    const total = this.totalFrames;
    const pf = this.pieceFrames;

    while (remaining > 0 && pos < total) {
      const pieceIndex = Math.floor(pos / pf);
      if (!this.pieces.has(pieceIndex)) {
        return false;
      }

      const pieceEnd = (pieceIndex + 1) * pf;
      let limit = total;
      if (pieceEnd < limit) limit = pieceEnd;
      const inLoop = loop !== null && pos < loop.b;
      if (loop !== null && pos < loop.b && loop.b < limit) limit = loop.b;

      const avail = limit - pos;
      if (avail <= remaining) {
        remaining -= avail;
        pos += avail;
        if (inLoop && loop !== null && pos === loop.b) {
          pos = loop.a;
        }
      } else {
        break;
      }
    }

    return true;
  }

  private sampleAt(frame: number): void {
    let l = 0;
    let r = 0;
    if (frame < this.totalFrames) {
      const pieceIndex = Math.floor(frame / this.pieceFrames);
      const parts = this.pieces.get(pieceIndex);
      if (parts) {
        const s = (frame - pieceIndex * this.pieceFrames) * 2;
        for (let p = 0; p < PART_COUNT; p++) {
          const part = parts[p];
          if (part && s + 1 < part.length) {
            const gain = this.currentGains[p];
            l += part[s] * gain;
            r += part[s + 1] * gain;
          }
        }
      }
    }
    this.tmpL = l * INT16_SCALE;
    this.tmpR = r * INT16_SCALE;
  }
}
