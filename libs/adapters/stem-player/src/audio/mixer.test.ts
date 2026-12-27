import { describe, expect, it } from 'vitest';
import { PartMixer } from './mixer';

const PIECE = 1000;

function toInt16(value: number): number {
  return Math.round(value * 32768);
}

function constantPart(value: number, frames = PIECE): Int16Array {
  const data = new Int16Array(frames * 2);
  data.fill(toInt16(value));
  return data;
}

function constantPiece(values: number[], frames = PIECE): Int16Array[] {
  return Array.from({ length: 6 }, (_, i) => constantPart(values[i] ?? 0, frames));
}

function rampPiece(startFrame: number, frames = PIECE): Int16Array[] {
  const data = new Int16Array(frames * 2);
  for (let i = 0; i < frames; i++) {
    const sample = startFrame + i;
    data[i * 2] = sample;
    data[i * 2 + 1] = sample;
  }
  return [
    data,
    new Int16Array(frames * 2),
    new Int16Array(frames * 2),
    new Int16Array(frames * 2),
    new Int16Array(frames * 2),
    new Int16Array(frames * 2),
  ];
}

describe('PartMixer', () => {
  it('sums parts with gains', () => {
    const mixer = new PartMixer(2000, PIECE);
    mixer.addPiece(0, constantPiece([0.1, 0.2, 0, 0, 0, 0]));
    mixer.setGains([1, 0.5, 0, 0, 0, 0]);

    const left = new Float32Array(500);
    const right = new Float32Array(500);
    const res = mixer.read(500, left, right);

    expect(res).toEqual({ frames: 500, wrapped: false });
    for (let i = 441; i < 500; i++) {
      expect(Math.abs(left[i] - 0.2)).toBeLessThan(0.001);
      expect(Math.abs(right[i] - 0.2)).toBeLessThan(0.001);
    }
  });

  it('mute ramps without a jump', () => {
    const mixer = new PartMixer(2000, PIECE);
    mixer.addPiece(0, constantPiece([0.2]));

    const warmupL = new Float32Array(100);
    const warmupR = new Float32Array(100);
    expect(mixer.read(100, warmupL, warmupR)).toEqual({ frames: 100, wrapped: false });
    const prevL = warmupL[99];
    const prevR = warmupR[99];

    mixer.setGains([0, 0, 0, 0, 0, 0]);

    const left = new Float32Array(500);
    const right = new Float32Array(500);
    expect(mixer.read(500, left, right)).toEqual({ frames: 500, wrapped: false });

    let maxStep = Math.max(Math.abs(left[0] - prevL), Math.abs(right[0] - prevR));
    for (let i = 1; i < 500; i++) {
      maxStep = Math.max(
        maxStep,
        Math.abs(left[i] - left[i - 1]),
        Math.abs(right[i] - right[i - 1]),
      );
    }
    expect(maxStep).toBeLessThan(0.001);
    expect(left[499]).toBe(0);
    expect(right[499]).toBe(0);
  });

  it('read across pieces is continuous', () => {
    const mixer = new PartMixer(2000, PIECE);
    mixer.addPiece(0, rampPiece(0));
    mixer.addPiece(1, rampPiece(PIECE));
    mixer.seek(950);

    const left = new Float32Array(100);
    const right = new Float32Array(100);
    const res = mixer.read(100, left, right);

    expect(res).toEqual({ frames: 100, wrapped: false });
    for (let i = 0; i < 100; i++) {
      const expected = (950 + i) / 32768;
      expect(left[i]).toBeCloseTo(expected, 6);
      expect(right[i]).toBeCloseTo(expected, 6);
    }
    expect(left[50] - left[49]).toBeCloseTo(1 / 32768, 7);
  });

  it('returns null and holds position when a piece is missing', () => {
    const mixer = new PartMixer(2000, PIECE);
    mixer.addPiece(0, constantPiece([0.2]));
    mixer.seek(950);

    const left = new Float32Array(100);
    const right = new Float32Array(100);
    expect(mixer.read(100, left, right)).toBeNull();
    expect(mixer.position).toBe(950);

    mixer.addPiece(1, constantPiece([0.2]));
    expect(mixer.read(100, left, right)).toEqual({ frames: 100, wrapped: false });
    expect(mixer.position).toBe(1050);
  });

  it('wraps', () => {
    const mixer = new PartMixer(2000, PIECE);
    mixer.addPiece(0, rampPiece(0));
    mixer.addPiece(1, rampPiece(PIECE));
    mixer.setLoop({ a: 500, b: 900 });
    mixer.position = 850;

    const left = new Float32Array(100);
    const right = new Float32Array(100);
    const res = mixer.read(100, left, right);

    expect(res).toEqual({ frames: 100, wrapped: true });
    expect(mixer.position).toBe(550);
    expect(left[49]).toBeCloseTo(899 / 32768, 6);
    // 400 frames is too short for a crossfade, so it continues straight from the start.
    expect(left[50]).toBeCloseTo(500 / 32768, 6);
    expect(left[99]).toBeCloseTo(549 / 32768, 6);
  });

  it('crossfades from the audio after the loop into its start', () => {
    const mixer = new PartMixer(2000, PIECE);
    mixer.addPiece(0, rampPiece(0));
    mixer.addPiece(1, rampPiece(PIECE));
    mixer.setLoop({ a: 400, b: 900 });
    mixer.seek(850);

    const left = new Float32Array(300);
    const right = new Float32Array(300);
    expect(mixer.read(300, left, right)).toEqual({ frames: 300, wrapped: true });

    expect(left[50]).toBeCloseTo(900 / 32768, 6);
    expect(left[99]).toBeCloseTo((449 * (49 / 220) + 949 * (171 / 220)) / 32768, 6);
    expect(left[270]).toBeCloseTo(620 / 32768, 6);
  });

  it('loop to the song\'s end', () => {
    const mixer = new PartMixer(1000, PIECE);
    mixer.addPiece(0, constantPiece([0.5]));
    mixer.setLoop({ a: 200, b: 1000 });
    mixer.seek(900);

    const left = new Float32Array(128);
    const right = new Float32Array(128);
    let sawWrap = false;

    for (let block = 0; block < 5; block++) {
      const res = mixer.read(128, left, right);
      expect(res).not.toBeNull();
      expect(res!.frames).toBe(128);
      if (res!.wrapped) sawWrap = true;
      for (let i = 0; i < 128; i++) {
        expect(Number.isFinite(left[i])).toBe(true);
        expect(Number.isFinite(right[i])).toBe(true);
        expect(Math.abs(left[i])).toBeLessThanOrEqual(1);
        expect(Math.abs(right[i])).toBeLessThanOrEqual(1);
      }
      if (block === 0) {
        expect(left[100]).toBe(0);
      }
    }

    expect(sawWrap).toBe(true);
    expect(Math.abs(left[127] - 0.5)).toBeLessThan(0.001);
  });

  it('loop of 50 frames read in 128s', () => {
    const mixer = new PartMixer(1000, PIECE);
    mixer.addPiece(0, constantPiece([0.5]));
    mixer.setLoop({ a: 100, b: 150 });
    mixer.seek(100);

    const left = new Float32Array(128);
    const right = new Float32Array(128);

    for (let block = 0; block < 5; block++) {
      const res = mixer.read(128, left, right);
      expect(res).toEqual({ frames: 128, wrapped: true });
      for (let i = 0; i < 128; i++) {
        expect(Number.isFinite(left[i])).toBe(true);
        expect(Number.isFinite(right[i])).toBe(true);
        expect(Math.abs(left[i])).toBeLessThanOrEqual(1);
        expect(Math.abs(right[i])).toBeLessThanOrEqual(1);
        expect(Math.abs(left[i] - 0.5)).toBeLessThan(0.001);
      }
    }

    expect(mixer.position).toBe(140);
  });

  it('end of song returns a short read, then 0', () => {
    const mixer = new PartMixer(1000, PIECE);
    mixer.addPiece(0, constantPiece([0.3]));
    mixer.seek(950);

    const left = new Float32Array(100);
    const right = new Float32Array(100);
    const first = mixer.read(100, left, right);
    expect(first).toEqual({ frames: 50, wrapped: false });
    expect(mixer.position).toBe(1000);

    const second = mixer.read(100, left, right);
    expect(second).toEqual({ frames: 0, wrapped: false });
    expect(mixer.position).toBe(1000);
  });

  it('setting a loop does not move position and position at or past b plays on', () => {
    const mixer = new PartMixer(2000, PIECE);
    mixer.addPiece(0, constantPiece([0.2]));
    mixer.addPiece(1, constantPiece([0.2]));
    mixer.seek(900);
    mixer.setLoop({ a: 500, b: 900 });

    expect(mixer.position).toBe(900);

    const left = new Float32Array(100);
    const right = new Float32Array(100);
    expect(mixer.read(100, left, right)).toEqual({ frames: 100, wrapped: false });
    expect(mixer.position).toBe(1000);

    mixer.seek(1050);
    expect(mixer.read(100, left, right)).toEqual({ frames: 100, wrapped: false });
    expect(mixer.position).toBe(1150);
  });

  it('treats a missing crossfade tail piece as silence', () => {
    const mixer = new PartMixer(3000, PIECE);
    mixer.addPiece(0, constantPiece([0.5]));
    mixer.addPiece(1, constantPiece([0.5]));
    mixer.setLoop({ a: 200, b: 2000 });
    mixer.seek(1950);

    const left = new Float32Array(100);
    const right = new Float32Array(100);
    const res = mixer.read(100, left, right);

    expect(res).toEqual({ frames: 100, wrapped: true });
    expect(mixer.position).toBe(250);
    expect(left[50]).toBe(0);
    expect(left[99]).toBeGreaterThan(0);
    for (let i = 0; i < 100; i++) {
      expect(Number.isFinite(left[i])).toBe(true);
      expect(Math.abs(left[i])).toBeLessThanOrEqual(1);
    }
  });

  it('tracks added and dropped pieces', () => {
    const mixer = new PartMixer(1000, PIECE);
    expect(mixer.hasPiece(0)).toBe(false);

    mixer.addPiece(0, constantPiece([0.2]));
    expect(mixer.hasPiece(0)).toBe(true);

    mixer.dropPiece(0);
    expect(mixer.hasPiece(0)).toBe(false);

    const left = new Float32Array(10);
    const right = new Float32Array(10);
    expect(mixer.read(10, left, right)).toBeNull();
  });
});
