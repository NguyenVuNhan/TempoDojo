import type { VideoPlayer } from '@tempodojo/youtube';
import type { SoundEngine } from './sound-engine';
import type { Beat, Part, Range } from './types';

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export class FakePicture implements VideoPlayer {
  ready: Promise<void> = Promise.resolve();
  length = 240;
  allowed = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
  playing = false;
  /** A number here, which old tests read. It never says its speed (no `onRate`), so nothing calls it. */
  rate = 1 as number & NonNullable<VideoPlayer['rate']>;
  muted = false;
  mutes = 0;
  plays = 0;
  pauses = 0;
  destroyed = false;
  seeks: number[] = [];

  private pos = 0;
  private anchor = 0;
  private readonly playingListeners = new Set<(playing: boolean) => void>();
  private readonly endedListeners = new Set<() => void>();
  private readonly errorListeners = new Set<() => void>();
  private readonly pendingReports = new Set<ReturnType<typeof setTimeout>>();

  constructor(
    private readonly now: () => number,
    public seekMs = 0,
    public pauseReportMs = 0,
  ) {}

  play(): void {
    if (this.destroyed) return;
    this.plays++;
    if (this.playing) return;
    this.playing = true;
    this.anchor = this.now();
    this.notifyPlaying(true);
  }

  pause(): void {
    if (this.destroyed) return;
    this.pauses++;
    if (!this.playing) return;
    this.pos = this.time();
    this.playing = false;
    if (this.pauseReportMs > 0) {
      const timer = setTimeout(() => {
        this.pendingReports.delete(timer);
        if (!this.destroyed) this.notifyPlaying(false);
      }, this.pauseReportMs);
      this.pendingReports.add(timer);
      return;
    }
    this.notifyPlaying(false);
  }

  seek(sec: number): void {
    this.seeks.push(sec);
    this.pos = clamp(sec, 0, this.length);
    this.anchor = this.playing ? this.now() + this.seekMs : this.now();
  }

  /** Moves the picture immediately without recording a seek or applying seekMs. */
  setTime(sec: number): void {
    this.pos = clamp(sec, 0, this.length);
    this.anchor = this.now();
  }

  mute(): void {
    this.muted = true;
    this.mutes++;
  }

  time(): number {
    if (!this.playing) return this.pos;
    const elapsed = Math.max(0, this.now() - this.anchor) / 1000;
    return clamp(this.pos + elapsed * this.rate, 0, this.length);
  }

  duration(): number {
    return this.length;
  }

  setRate(rate: number): void {
    if (this.playing) {
      this.pos = this.time();
      this.anchor = Math.max(this.anchor, this.now());
    }
    this.rate = rate as typeof this.rate;
  }

  rates(): number[] {
    return [...this.allowed];
  }

  onPlaying(cb: (playing: boolean) => void): () => void {
    this.playingListeners.add(cb);
    return () => {
      this.playingListeners.delete(cb);
    };
  }

  onEnded(cb: () => void): () => void {
    this.endedListeners.add(cb);
    return () => {
      this.endedListeners.delete(cb);
    };
  }

  onError(cb: () => void): () => void {
    this.errorListeners.add(cb);
    return () => {
      this.errorListeners.delete(cb);
    };
  }

  emitPlaying(on: boolean): void {
    if (on) {
      if (!this.playing) {
        this.playing = true;
        this.anchor = this.now();
      }
    } else if (this.playing) {
      this.pos = this.time();
      this.playing = false;
    }
    this.notifyPlaying(on);
  }

  emitEnded(): void {
    this.pos = this.length;
    this.playing = false;
    for (const cb of [...this.endedListeners]) cb();
    this.notifyPlaying(false);
  }

  emitError(): void {
    for (const cb of [...this.errorListeners]) cb();
  }

  destroy(): void {
    this.destroyed = true;
    this.playing = false;
    for (const timer of this.pendingReports) clearTimeout(timer);
    this.pendingReports.clear();
    this.playingListeners.clear();
    this.endedListeners.clear();
    this.errorListeners.clear();
  }

  private notifyPlaying(on: boolean): void {
    for (const cb of [...this.playingListeners]) cb(on);
  }
}

export class FakeEngine extends EventTarget implements SoundEngine {
  playing = false;
  buffering = false;
  refuse = false;
  length = 240;
  speed = 1;
  gains: Record<Part, number> = {
    vocals: 1,
    drums: 1,
    bass: 1,
    guitar: 1,
    piano: 1,
    other: 1,
  };
  loop: Range | null = null;
  beats: Beat[] | null = null;
  beatsCalls: Beat[][] = [];
  click = 0;
  clickCalls: number[] = [];
  disposed = false;
  resumes = 0;
  seeks: number[] = [];

  readonly context: { resume(): Promise<void> };

  private pos = 0;
  private anchor = 0;

  constructor(private readonly now: () => number) {
    super();
    this.context = {
      resume: async () => {
        this.resumes++;
      },
    };
  }

  async play(): Promise<void> {
    await this.context.resume();
    if (this.disposed || this.playing || this.refuse) return;
    this.playing = true;
    this.anchor = this.now();
    this.dispatchEvent(new Event('change'));
  }

  pause(): void {
    if (!this.playing) return;
    this.pos = this.position();
    this.playing = false;
    this.dispatchEvent(new Event('change'));
  }

  seek(seconds: number): void {
    this.seeks.push(seconds);
    this.pos = clamp(seconds, 0, this.length);
    this.anchor = this.now();
    this.dispatchEvent(new Event('seek'));
  }

  position(): number {
    if (!this.playing || this.buffering) return this.pos;
    const elapsed = (this.now() - this.anchor) / 1000;
    let next = this.pos + elapsed * this.speed;
    if (this.loop && this.loop.b > this.loop.a && this.pos < this.loop.b && next >= this.loop.b) {
      next = this.loop.a + ((next - this.loop.a) % (this.loop.b - this.loop.a));
    }
    return clamp(next, 0, this.length);
  }

  setSpeed(percent: number): void {
    this.pos = this.position();
    this.anchor = this.now();
    this.speed = percent / 100;
  }

  setGains(gains: Record<Part, number>): void {
    this.gains = { ...gains };
  }

  setLoop(range: Range | null): void {
    this.loop = range ? { ...range } : null;
  }

  setBeats(beats: Beat[]): void {
    const copy = beats.map((b) => ({ ...b }));
    this.beats = copy;
    this.beatsCalls.push(copy);
  }

  setClick(volume: number): void {
    this.click = volume;
    this.clickCalls.push(volume);
  }

  dispose(): void {
    this.pos = this.position();
    this.playing = false;
    this.buffering = false;
    this.disposed = true;
  }

  emitBuffering(on: boolean): void {
    if (on) {
      this.pos = this.position();
    } else {
      this.anchor = this.now();
    }
    this.buffering = on;
    this.dispatchEvent(new Event('change'));
  }

  emitWrapped(): void {
    if (this.loop) {
      this.pos = this.loop.a;
      this.anchor = this.now();
    }
    this.dispatchEvent(new Event('wrapped'));
  }

  emitEnded(): void {
    this.playing = false;
    this.buffering = false;
    this.pos = 0;
    this.anchor = this.now();
    this.dispatchEvent(new Event('ended'));
    this.dispatchEvent(new Event('change'));
  }
}
