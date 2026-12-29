import { SAMPLE_RATE, type Beat } from '@tempodojo/stem-player';

export type ToneOptions = {
  sampleRate?: number;
  channels?: 1 | 2;
  seconds: number;
  carrierHz?: number;
  carrierAmp?: number;
  includeBeatMarkers?: boolean;
};

/**
 * Generates a deterministic 16-bit PCM WAV Blob in memory.
 * Used both for on-phone self-test sounds (continuous 440 Hz carrier + 120 BPM grid)
 * and for self-contained unit tests.
 */
export function buildToneWavBytes(options: ToneOptions): Uint8Array {
  const sampleRate = options.sampleRate ?? SAMPLE_RATE;
  const channels = options.channels ?? 2;
  const totalFrames = Math.max(1, Math.round(sampleRate * options.seconds));
  const carrierHz = options.carrierHz ?? 440;
  const carrierAmp = options.carrierAmp ?? 0.3;
  const includeMarkers = options.includeBeatMarkers ?? false;

  const dataBytes = totalFrames * channels * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);

  // RIFF/WAVE header
  bytes.set([0x52, 0x49, 0x46, 0x46], 0); // RIFF
  view.setUint32(4, 36 + dataBytes, true);
  bytes.set([0x57, 0x41, 0x56, 0x45], 8); // WAVE
  bytes.set([0x66, 0x6d, 0x74, 0x20], 12); // fmt
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * channels * 2, true);
  view.setUint16(32, channels * 2, true);
  view.setUint16(34, 16, true);
  bytes.set([0x64, 0x61, 0x74, 0x61], 36); // data
  view.setUint32(40, dataBytes, true);

  const twoPi = Math.PI * 2;
  const beatFrames = Math.round(sampleRate / 2); // 120 BPM = 0.5 s
  const markerFrames = Math.round(sampleRate * 0.004); // 4 ms burst
  let pos = 44;

  for (let f = 0; f < totalFrames; f++) {
    const t = f / sampleRate;
    let s = carrierAmp * Math.sin(twoPi * carrierHz * t);
    if (includeMarkers) {
      const inBeat = f % beatFrames;
      if (inBeat < markerFrames) {
        const beatIdx = Math.floor(f / beatFrames);
        const freq = beatIdx % 4 === 0 ? 2640 : 1760;
        s += 0.2 * Math.sin(twoPi * freq * t);
      }
    }
    const i16 = Math.max(-32768, Math.min(32767, Math.round(s * 32767)));
    view.setInt16(pos, i16, true);
    pos += 2;
    if (channels === 2) {
      view.setInt16(pos, i16, true);
      pos += 2;
    }
  }

  return bytes;
}

export function makeToneWavBlob(options: ToneOptions): Blob {
  const bytes = buildToneWavBytes(options);
  return new Blob([bytes.buffer as ArrayBuffer], { type: 'audio/wav' });
}

/** 120 BPM beat list covering `durationSec`, downbeat every 4th beat. */
export function make120BpmBeats(durationSec: number): Beat[] {
  const beats: Beat[] = [];
  for (let i = 0; i * 0.5 < durationSec; i++) {
    beats.push({ t: i * 0.5, down: i % 4 === 0 });
  }
  return beats;
}
