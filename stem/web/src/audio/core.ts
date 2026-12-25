import { ClickTrack, Timeline } from './clicks';
import { PartMixer } from './mixer';
import type { Stretcher } from './stretcher';

export type ToWorklet =
  | { type: 'init'; totalFrames: number; split: boolean }
  | { type: 'piece'; index: number; parts: Int16Array[] }
  | { type: 'drop'; index: number }
  | { type: 'play' }
  | { type: 'pause' }
  | { type: 'seek'; frame: number }
  | { type: 'speed'; value: number }
  | { type: 'gains'; values: number[] }
  | { type: 'loop'; loop: { a: number; b: number } | null }
  | { type: 'beats'; frames: Int32Array; downs: Uint8Array }
  /** 0 turns the click off. */
  | { type: 'click'; volume: number };

export type FromWorklet =
  | { type: 'ready' }
  /** `seeks` counts the seeks handled so far, so late reports can be recognised. */
  | { type: 'ended'; seeks: number }
  | { type: 'buffering'; index: number }
  /** `heard` and `reading` are song frames; `contextTime` is when `heard` was true. */
  | { type: 'position'; heard: number; reading: number; contextTime: number; wraps: number; seeks: number; waiting: boolean };

const MASTER = 0.8;
const FADE_FRAMES = 256;
const REPORT_FRAMES = 882;
const MAX_BLOCK = 2048;

type Options = {
  totalFrames: number;
  sampleRate: number;
  stretcher: Stretcher;
  post: (message: FromWorklet) => void;
  pieceFrames?: number;
};

/** Everything the audio thread does: mix the parts, slow the mix, add clicks. */
export class PlayerCore {
  private readonly mixer: PartMixer;
  private readonly clicks: ClickTrack;
  private readonly timeline: Timeline;
  private readonly stretcher: Stretcher;
  private readonly post: (message: FromWorklet) => void;
  private readonly total: number;
  private readonly sampleRate: number;
  private readonly pieceFrames: number;
  private readonly inL = new Float32Array(MAX_BLOCK + 1);
  private readonly inR = new Float32Array(MAX_BLOCK + 1);
  private loop: { a: number; b: number } | null = null;
  private playing = false;
  private level = 0;
  private speed = 1;
  private fed = 0;
  private carry = 0;
  private startsAfterWrap = false;
  /** Output frames still to play after the last song frame was read; -1 before then. */
  private tail = -1;
  private waitingFor = -1;
  private seeks = 0;
  private sinceReport = 0;
  private dirty = true;

  constructor({ totalFrames, sampleRate, stretcher, post, pieceFrames = 220500 }: Options) {
    this.total = totalFrames;
    this.sampleRate = sampleRate;
    this.pieceFrames = pieceFrames;
    this.stretcher = stretcher;
    this.post = post;
    this.mixer = new PartMixer(totalFrames, pieceFrames);
    this.clicks = new ClickTrack(sampleRate, stretcher.inputLatency, stretcher.outputLatency);
    this.timeline = new Timeline(stretcher.inputLatency, stretcher.outputLatency);
    this.moveTo(0);
  }

  handle(message: ToWorklet): void {
    switch (message.type) {
      case 'piece':
        this.mixer.addPiece(message.index, message.parts);
        if (message.index === this.waitingFor) this.waitingFor = -1;
        break;
      case 'drop':
        this.mixer.dropPiece(message.index);
        break;
      case 'play':
        this.playing = true;
        break;
      case 'pause':
        this.playing = false;
        break;
      case 'seek':
        this.seeks++;
        this.moveTo(message.frame);
        break;
      case 'speed':
        this.speed = message.value;
        break;
      case 'gains':
        this.mixer.setGains(message.values);
        break;
      case 'loop':
        this.setLoop(message.loop);
        break;
      case 'beats':
        this.clicks.setBeats(message.frames, message.downs);
        break;
      case 'click':
        this.clicks.setVolume(message.volume);
        break;
    }
  }

  /** Fills one output block. `contextTime` is the audio clock at the start of it. */
  render(outL: Float32Array, outR: Float32Array, contextTime: number): void {
    const n = outL.length;
    if (!(this.playing || this.level > 0) || !this.advance(outL, outR)) {
      outL.fill(0);
      outR.fill(0);
      this.level = 0;
    }
    this.sinceReport += n;
    if (this.dirty && this.sinceReport >= REPORT_FRAMES) {
      this.sinceReport = 0;
      this.dirty = false;
      this.post({
        type: 'position',
        heard: Math.min(this.timeline.heard(), this.total),
        reading: this.mixer.position,
        contextTime: contextTime + n / this.sampleRate,
        wraps: this.timeline.wraps,
        seeks: this.seeks,
        waiting: this.waitingFor >= 0,
      });
    }
  }

  /** Moves the song forward by one block, or returns false and changes nothing. */
  private advance(outL: Float32Array, outR: Float32Array): boolean {
    const n = outL.length;
    const wanted = this.carry + n * this.speed;
    const count = Math.floor(wanted);
    const from = this.mixer.position;
    const read = this.mixer.read(count, this.inL, this.inR);
    if (read === null) {
      this.reportMissing(from, count);
      return false;
    }
    this.carry = wanted - count;
    this.inL.fill(0, read.frames, count);
    this.inR.fill(0, read.frames, count);
    this.trackRead(from, read.frames);

    this.stretcher.process(this.inL, this.inR, count, outL, outR, n);
    for (let i = 0; i < n; i++) {
      outL[i] *= MASTER;
      outR[i] *= MASTER;
    }
    this.clicks.render(outL, outR, this.fed, this.fed + count);
    this.timeline.onRender(n, this.fed, this.fed + count);
    this.fed += count;
    this.dirty = true;

    const step = (this.playing ? 1 : -1) / FADE_FRAMES;
    for (let i = 0; i < n; i++) {
      this.level = Math.min(1, Math.max(0, this.level + step));
      outL[i] = Math.min(1, Math.max(-1, outL[i])) * this.level;
      outR[i] = Math.min(1, Math.max(-1, outR[i])) * this.level;
    }
    if (read.frames < count) this.finish(n);
    return true;
  }

  /** Tells the clicks and timeline which song frames were read, split at loop restarts. */
  private trackRead(from: number, frames: number): void {
    let position = from;
    let fed = this.fed;
    let left = frames;
    while (left > 0) {
      const inLoop = this.loop !== null && position < this.loop.b;
      const run = inLoop ? Math.min(left, this.loop!.b - position) : left;
      this.clicks.onRead(position, run, fed);
      this.timeline.onRead(position, fed, this.startsAfterWrap);
      position += run;
      fed += run;
      left -= run;
      this.startsAfterWrap = inLoop && position === this.loop!.b;
      if (this.startsAfterWrap) position = this.loop!.a;
    }
  }

  private finish(outFrames: number): void {
    if (this.tail < 0) this.tail = this.stretcher.inputLatency / this.speed + this.stretcher.outputLatency;
    this.tail -= outFrames;
    if (this.tail > 0) return;
    this.playing = false;
    this.moveTo(0);
    this.post({ type: 'ended', seeks: this.seeks });
  }

  private reportMissing(from: number, count: number): void {
    let index = Math.floor(from / this.pieceFrames);
    if (this.mixer.hasPiece(index)) {
      const wraps = this.loop !== null && from < this.loop.b && from + count >= this.loop.b;
      index = wraps ? Math.floor(this.loop!.a / this.pieceFrames) : index + 1;
    }
    if (index === this.waitingFor) return;
    this.waitingFor = index;
    this.post({ type: 'buffering', index });
  }

  private setLoop(loop: { a: number; b: number } | null): void {
    const a = loop ? Math.max(0, Math.floor(loop.a)) : 0;
    const b = loop ? Math.min(this.total, Math.floor(loop.b)) : 0;
    this.loop = b > a ? { a, b } : null;
    this.mixer.setLoop(this.loop);
  }

  private moveTo(frame: number): void {
    this.mixer.seek(frame);
    this.stretcher.reset();
    this.clicks.reset();
    this.timeline.reset(this.mixer.position);
    this.fed = 0;
    this.carry = 0;
    this.level = 0;
    this.tail = -1;
    this.waitingFor = -1;
    this.startsAfterWrap = false;
    this.dirty = true;
  }
}
