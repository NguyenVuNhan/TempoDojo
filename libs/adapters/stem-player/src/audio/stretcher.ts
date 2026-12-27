import createCore from './vendor/signalsmith-core.js';

type Core = {
  _main?: () => void;
  exports?: { memory: WebAssembly.Memory };
  HEAP8: Int8Array;
  _presetDefault(channels: number, sampleRate: number): void;
  _configure(channels: number, block: number, interval: number, split: boolean): void;
  _setBuffers(channels: number, frames: number): number;
  _inputLatency(): number;
  _outputLatency(): number;
  _reset(): void;
  _process(inFrames: number, outFrames: number): void;
};

/** Largest block handled in one call; audio worklets normally use 128. */
const MAX_BLOCK = 2048;

/** Changes the speed of a stereo stream without changing its pitch. */
export class Stretcher {
  readonly inputLatency: number;
  readonly outputLatency: number;
  private core: Core;
  private pointer: number;
  private memory: ArrayBufferLike | null = null;
  private views: Float32Array[] = [];

  private constructor(core: Core, pointer: number) {
    this.core = core;
    this.pointer = pointer;
    this.inputLatency = core._inputLatency();
    this.outputLatency = core._outputLatency();
  }

  /** `split` spreads the work evenly over blocks, at the cost of a longer delay. */
  static async create(sampleRate: number, split = false): Promise<Stretcher> {
    const core = (await createCore()) as Core;
    core._main?.();
    if (split) core._configure(2, Math.round(sampleRate * 0.12), Math.round(sampleRate * 0.03), true);
    else core._presetDefault(2, sampleRate);
    core._reset();
    return new Stretcher(core, core._setBuffers(2, MAX_BLOCK));
  }

  reset(): void {
    this.core._reset();
  }

  /** Consumes `nIn` frames and produces `nOut`; their ratio is the speed. */
  process(inL: Float32Array, inR: Float32Array, nIn: number, outL: Float32Array, outR: Float32Array, nOut: number): void {
    let views = this.buffers();
    for (let i = 0; i < nIn; i++) {
      views[0][i] = inL[i];
      views[1][i] = inR[i];
    }
    this.core._process(nIn, nOut);
    views = this.buffers();
    for (let i = 0; i < nOut; i++) {
      outL[i] = views[2][i];
      outR[i] = views[3][i];
    }
  }

  /** The four channel views, rebuilt only if the core's memory has moved. */
  private buffers(): Float32Array[] {
    const memory = this.core.exports ? this.core.exports.memory.buffer : this.core.HEAP8.buffer;
    if (memory !== this.memory) {
      this.memory = memory;
      this.views = [0, 1, 2, 3].map((c) => new Float32Array(memory, this.pointer + c * MAX_BLOCK * 4, MAX_BLOCK));
    }
    return this.views;
  }
}
