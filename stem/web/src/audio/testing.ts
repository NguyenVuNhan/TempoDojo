/** Helpers shared by the audio tests. Not used by the app. */
import type { Stretcher } from './stretcher';

const BLOCK = 128;

/** A 60-frame burst of repeatable noise every `every` frames. */
export function noiseTicks(every: number): (frame: number) => number {
  let seed = 1;
  const noise = Array.from({ length: 60 }, () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5));
  return (frame) => noise[frame % every] ?? 0;
}

export type BlockInfo = { out: number; fedBefore: number; fedAfter: number };

export function runBlocks(
  stretcher: Stretcher,
  signal: (frame: number) => number,
  speedAt: (outFrame: number) => number,
  outFrames: number,
  onBlock?: (info: BlockInfo) => void,
) {
  const total = Math.floor(outFrames / BLOCK) * BLOCK;
  const out = new Float32Array(total);
  const input = new Float32Array(BLOCK + 1);
  const left = new Float32Array(BLOCK);
  const right = new Float32Array(BLOCK);
  let fed = 0;
  let carry = 0;
  for (let o = 0; o < total; o += BLOCK) {
    carry += BLOCK * speedAt(o);
    const n = Math.floor(carry);
    carry -= n;
    for (let i = 0; i < n; i++) input[i] = signal(fed + i);
    stretcher.process(input, input, n, left, right, BLOCK);
    onBlock?.({ out: o, fedBefore: fed, fedAfter: fed + n });
    out.set(left, o);
    fed += n;
  }
  return { out, fed };
}

/** Energy-weighted centre of the sound within 4000 frames of `near`. */
export function centreOfTick(out: Float32Array, near: number): number {
  const c = Math.round(near);
  let energy = 0;
  let weighted = 0;
  for (let i = Math.max(0, c - 4000); i < Math.min(out.length, c + 4000); i++) {
    const v = out[i] * out[i];
    energy += v;
    weighted += v * i;
  }
  return weighted / energy;
}
