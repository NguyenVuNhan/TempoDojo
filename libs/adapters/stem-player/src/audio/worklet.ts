import { PlayerCore, type FromWorklet, type ToWorklet } from './core';
import { Stretcher } from './stretcher';

declare const sampleRate: number;
declare const currentTime: number;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}
declare function registerProcessor(name: string, processor: new () => AudioWorkletProcessor): void;

/** Thin shell around PlayerCore. Send 'init' first and wait for 'ready'. */
class StemPlayer extends AudioWorkletProcessor {
  private core: PlayerCore | null = null;

  constructor() {
    super();
    this.port.onmessage = (event: MessageEvent<ToWorklet>) => {
      if (event.data.type === 'init') void this.init(event.data.totalFrames, event.data.split, event.data.local);
      else this.core?.handle(event.data);
    };
  }

  process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const [left, right] = outputs[0];
    this.core?.render(left, right, currentTime);
    return true;
  }

  private async init(totalFrames: number, split: boolean, local = false): Promise<void> {
    const post = (message: FromWorklet) => this.port.postMessage(message);
    const stretcher = await Stretcher.create(sampleRate, split);
    this.core = new PlayerCore({ totalFrames, sampleRate, stretcher, post, local });
    post({ type: 'ready' });
  }
}

registerProcessor('stem-player', StemPlayer);
