import checkFull from './check/check.flac?inline';
import checkSmall from './check/check.m4a?inline';

export type Quality = 'full' | 'small';

export const CANNOT_PLAY = "This browser can't play this song.";

/** Extra audio at both ends of every small piece; the same number is in the worker's small.py. */
const PAD = 4096;

/** Whether this browser can unpack the file at all. */
export async function canUnpack(context: BaseAudioContext, file: ArrayBuffer): Promise<boolean> {
  try {
    return (await context.decodeAudioData(file)).length > 0;
  } catch {
    return false;
  }
}

/**
 * Browsers differ in how much silence they leave in front of compressed audio. The
 * check file has one click at frame PAD, so where it lands shows this browser's delay.
 * Returns null if it can't unpack the file.
 */
export async function smallOffset(context: BaseAudioContext, file: ArrayBuffer): Promise<number | null> {
  try {
    const samples = (await context.decodeAudioData(file)).getChannelData(0);
    let loudest = 0;
    for (let i = 1; i < samples.length; i++) if (Math.abs(samples[i]) > Math.abs(samples[loudest])) loudest = i;
    return Math.abs(samples[loudest]) > 0.05 ? loudest - PAD : null;
  } catch {
    return null;
  }
}

function toInt16(sample: number): number {
  return Math.max(-32768, Math.min(32767, Math.round(sample * 32768)));
}

/** Interleaved 16-bit stereo: `frames` frames from `start`, silent past the end. */
export function cut(left: Float32Array, right: Float32Array, start: number, frames: number): Int16Array {
  const out = new Int16Array(frames * 2);
  const end = Math.min(frames, left.length - start);
  for (let i = Math.max(0, -start); i < end; i++) {
    out[i * 2] = toInt16(left[start + i]);
    out[i * 2 + 1] = toInt16(right[start + i]);
  }
  return out;
}

export const trimSmall = (left: Float32Array, right: Float32Array, offset: number, frames: number) =>
  cut(left, right, offset + PAD, frames);

/** `near` means the device is in the studio, where full quality costs nothing. */
export function chooseQuality(near: boolean, full: boolean, small: boolean): Quality {
  if (full && (near || !small)) return 'full';
  if (small) return 'small';
  throw new Error(CANNOT_PLAY);
}

export type Unpacker = {
  quality: Quality;
  unpack: (file: ArrayBuffer, frames: number) => Promise<Int16Array>;
};

const bytes = async (dataUrl: string) => (await fetch(dataUrl)).arrayBuffer();

export async function findUnpacker(context: BaseAudioContext, near: boolean): Promise<Unpacker> {
  const [full, offset] = await Promise.all([
    bytes(checkFull).then((file) => canUnpack(context, file)),
    bytes(checkSmall).then((file) => smallOffset(context, file)),
  ]);
  const quality = chooseQuality(near, full, offset !== null);
  return {
    quality,
    async unpack(file, frames) {
      const buffer = await context.decodeAudioData(file);
      const left = buffer.getChannelData(0);
      const right = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : left;
      return quality === 'full' ? cut(left, right, 0, frames) : trimSmall(left, right, offset!, frames);
    },
  };
}
