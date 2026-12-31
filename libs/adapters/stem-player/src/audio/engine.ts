import type { AudioIndex, AudioSong } from '@tempodojo/core-songlab';
import { openDecoder, type AudioSource } from '../local-decoder';
import { LocalLoader, type LoaderCallbacks } from '../local-loader';
import { DELETED, PARTS, PIECE_FRAMES, SAMPLE_RATE, type Beat, type Part, type Range } from '../types';
import type { FromWorklet, ToWorklet } from './core';
import { PieceLoader, type FrameLoop } from './loader';
import { CANNOT_PLAY, findUnpacker, type Quality } from './pieces';
import workletUrl from './worklet.ts?worker&url';

export type PieceUrl = (part: Part, index: number, quality: Quality) => string;
export type AudioSetup = { context: AudioContext; node: AudioWorkletNode };
export type EngineOptions = {
  frames: number;
  onSignedOut?: () => void;
  pieceUrl: PieceUrl;
  /** In the studio, where full quality is free. */
  near: boolean;
  /** Spreads the slow-down work more evenly, for weaker phones. */
  split?: boolean;
  fetch?: (url: string, init?: RequestInit) => Promise<Response>;
};

async function openAudio(local = false): Promise<AudioSetup> {
  if (typeof AudioContext === 'undefined' || typeof AudioWorkletNode === 'undefined') throw new Error(CANNOT_PLAY);
  // Safari otherwise obeys the silent switch, as if a song were a ringtone.
  const session = (navigator as { audioSession?: { type: string } }).audioSession;
  if (session) session.type = 'playback';
  const context = new AudioContext({ sampleRate: SAMPLE_RATE, latencyHint: local ? 'playback' : 'interactive' });
  // Safari needs both calls in the tap, before even loading the worklet.
  try {
    const resume = local ? context.resume() : undefined;
    const module = context.audioWorklet.addModule(workletUrl);
    if (local) await Promise.all([module, resume]);
    else await module;
    const node = new AudioWorkletNode(context, 'stem-player', { numberOfInputs: 0, outputChannelCount: [2] });
    return { context, node };
  } catch (error) {
    void context.close();
    throw error;
  }
}

const toFrames = (seconds: number) => Math.round(seconds * SAMPLE_RATE);

/**
 * Plays one song. Times are in seconds of the song.
 * Events: 'change' (playing or buffering), 'ended', 'wrapped' (a loop restarted), 'seek', 'error'.
 */
export class PlayerEngine extends EventTarget {
  playing = false;
  buffering = false;
  readonly context: AudioContext;
  private readonly node: AudioWorkletNode;
  private readonly frames: number;
  private readonly loader: Pick<PieceLoader, 'update' | 'dispose'>;
  private counting = false;
  private countFloor = -Infinity;
  private playRequest = 0;
  private readonly local: boolean;
  private speed = 1;
  private loop: FrameLoop = null;
  private heard = 0;
  private heardAt = 0;
  private reading = 0;
  private wraps = 0;
  private seeks = 0;

  static async create(
    options: EngineOptions,
    open: () => Promise<AudioSetup> = openAudio,
    find: typeof findUnpacker = findUnpacker,
  ): Promise<PlayerEngine> {
    const { context, node } = await open();
    const unpacker = await find(context, options.near).catch((error: unknown) => {
      void context.close();
      throw error;
    });
    await PlayerEngine.initWorklet(node, options.frames, options.split ?? false);
    return new PlayerEngine(
      options.frames,
      (callbacks) =>
        new PieceLoader({
          totalFrames: options.frames,
          pieceUrl: (part, index) => options.pieceUrl(part, index, unpacker.quality),
          fetch: options.fetch,
          decode: unpacker.unpack,
          ...callbacks,
          onSignedOut: options.onSignedOut,
        }),
      context,
      node,
    );
  }

  static async createLocal(song: AudioSong, source: AudioSource, index: AudioIndex): Promise<PlayerEngine> {
    const { context, node } = await openAudio(true);
    const frames = song.audio.frames;
    try {
      await PlayerEngine.initWorklet(node, frames, true, true);
      const decoder = await openDecoder(source, index);
      try {
        return new PlayerEngine(frames, cb => new LocalLoader(frames, decoder, cb), context, node, true);
      } catch (error) {
        decoder.close();
        throw error;
      }
    } catch (error) {
      void context.close();
      throw error;
    }
  }

  private static initWorklet(node: AudioWorkletNode, totalFrames: number, split: boolean, local = false): Promise<void> {
    return new Promise<void>((resolve) => {
      node.port.onmessage = (event: MessageEvent<FromWorklet>) => {
        if (event.data.type === 'ready') resolve();
      };
      node.port.postMessage({ type: 'init', totalFrames, split, ...(local && { local }) } satisfies ToWorklet);
    });
  }

  private constructor(
    frames: number,
    createLoader: (callbacks: LoaderCallbacks) => Pick<PieceLoader, 'update' | 'dispose'>,
    context: AudioContext,
    node: AudioWorkletNode,
    local = false,
  ) {
    super();
    this.local = local;
    this.context = context;
    this.node = node;
    this.frames = frames;
    this.loader = createLoader({
      onPiece: (index, parts) => this.send({ type: 'piece', index, parts }, parts.map((p) => p.buffer as ArrayBuffer)),
      onDrop: (index) => this.send({ type: 'drop', index }),
      onError: (error) => {
        if (error.message === DELETED) {
          this.pause();
          this.loader.dispose();
        }
        this.dispatchEvent(new EngineError('error', error));
      },
    });
    node.port.onmessage = (event: MessageEvent<FromWorklet>) => this.receive(event.data);
    node.connect(context.destination);
    context.addEventListener('statechange', this.onContextState);
    this.loader.update(0, null);
  }

  async play(resumedInTap = false): Promise<void> {
    // Browsers only allow sound after a tap or key press, so this must run inside one.
    // It fails during a phone call; the button then simply stays on play.
    const request = ++this.playRequest;
    if (!resumedInTap) await this.context.resume().catch(() => {});
    if (this.local && request !== this.playRequest) return;
    if (this.playing || this.context.state !== 'running') return;
    this.playing = true;
    this.heardAt = this.context.currentTime;
    this.send({ type: 'play' });
    this.emit('change');
  }

  pause(): void {
    this.playRequest++;
    if (!this.playing) return;
    this.heard = toFrames(this.position());
    this.playing = false;
    this.send({ type: 'pause' });
    this.clearCount();
    this.emit('change');
  }

  seek(seconds: number): void {
    this.clearCount();
    this.countFloor = -Infinity;
    const frame = Math.min(this.frames - 1, Math.max(0, toFrames(seconds)));
    this.heard = this.reading = frame;
    this.heardAt = this.context.currentTime;
    this.wraps = 0;
    this.seeks++;
    this.send({ type: 'seek', frame });
    this.loader.update(frame, this.loop);
    this.emit('seek');
  }

  /** The song position coming out of the speakers now. */
  position(): number {
    let frame = this.heard;
    if (this.playing && !this.buffering && !this.counting) {
      const passed = this.context.currentTime - this.heardAt - (this.context.outputLatency || 0);
      frame += passed * SAMPLE_RATE * this.speed;
      // During output latency the preceding sound was the count, with time
      // held at A. Never extrapolate backwards into the previous turn.
      if (frame < this.countFloor) frame = this.countFloor;
      else this.countFloor = -Infinity;
      if (this.loop && this.heard < this.loop.b) {
        const { a, b } = this.loop;
        if (frame >= b) frame = a + (frame - b);
        else if (frame < a && this.wraps > 0) frame = b - (a - frame);
      }
    }
    return Math.min(this.frames, Math.max(0, frame)) / SAMPLE_RATE;
  }

  setCountIn(bpm: number | null): void {
    this.send({ type: 'countIn', bpm });
  }

  private clearCount(): void {
    if (!this.counting) return;
    this.counting = false;
    this.dispatchEvent(new CustomEvent('count', { detail: null }));
  }

  /** Percent of original speed. */
  setSpeed(percent: number): void {
    this.speed = percent / 100;
    this.send({ type: 'speed', value: this.speed });
  }

  setGains(gains: Record<Part, number>): void {
    this.send({ type: 'gains', values: PARTS.map((part) => gains[part]) });
  }

  setLoop(range: Range | null): void {
    this.clearCount();
    this.loop = range ? { a: toFrames(range.a), b: toFrames(range.b) } : null;
    this.send({ type: 'loop', loop: this.loop });
    this.loader.update(this.reading, this.loop);
  }

  setBeats(beats: Beat[]): void {
    this.send({
      type: 'beats',
      frames: Int32Array.from(beats, (beat) => toFrames(beat.t)),
      downs: Uint8Array.from(beats, (beat) => (beat.down ? 1 : 0)),
    });
  }

  /** 0 turns the click off. */
  setClick(volume: number): void {
    this.send({ type: 'click', volume });
  }

  dispose(): void {
    this.playRequest++;
    this.clearCount();
    if (this.local) this.node.port.onmessage = null;
    this.playing = false;
    this.context.removeEventListener('statechange', this.onContextState);
    this.loader.dispose();
    this.node.disconnect();
    void this.context.close();
  }

  /** A phone call or another app can stop our audio; show that as paused. */
  private onContextState = () => {
    if ((this.playing || this.local) && this.context.state !== 'running') this.pause();
  };

  private receive(message: FromWorklet): void {
    if ('seeks' in message && message.seeks !== this.seeks) return;
    switch (message.type) {
      case 'count':
        if (!this.playing) break;
        this.heard = message.frame;
        this.heardAt = this.context.currentTime;
        if (message.digit === null) {
          this.countFloor = message.frame;
          this.clearCount();
        } else {
          this.counting = true;
          this.dispatchEvent(new CustomEvent('count', { detail: message.digit }));
        }
        break;
      case 'position': {
        this.heard = message.heard;
        this.heardAt = message.contextTime;
        const moved = Math.floor(message.reading / PIECE_FRAMES) !== Math.floor(this.reading / PIECE_FRAMES);
        this.reading = message.reading;
        if (moved) this.loader.update(this.reading, this.loop);
        // A report can still be on its way when the wait begins; only a moving song ends it.
        if (this.buffering && !message.waiting) {
          this.buffering = false;
          this.emit('change');
        }
        if (this.local) {
          const turns = message.wraps - this.wraps;
          this.wraps = message.wraps;
          for (let i = 0; i < turns; i++) this.emit('wrapped');
        } else {
          if (message.wraps > this.wraps) this.emit('wrapped');
          this.wraps = message.wraps;
        }
        break;
      }
      case 'buffering':
        this.buffering = true;
        this.emit('change');
        break;
      case 'ended':
        this.playing = this.buffering = false;
        this.heard = this.reading = this.wraps = 0;
        this.countFloor = -Infinity;
        this.loader.update(0, this.loop);
        this.emit('ended');
        this.emit('change');
        break;
    }
  }

  private send(message: ToWorklet, transfer: Transferable[] = []): void {
    this.node.port.postMessage(message, transfer);
  }

  private emit(name: 'change' | 'ended' | 'wrapped' | 'seek'): void {
    this.dispatchEvent(new Event(name));
  }
}

/** Carries the message to show. */
export class EngineError extends Event {
  readonly error: Error;
  constructor(name: string, error: Error) {
    super(name);
    this.error = error;
  }
}
