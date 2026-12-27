import { describe, expect, test } from 'vitest';
import { canUnpack, chooseQuality, smallOffset, trimSmall } from './pieces';

const file = new ArrayBuffer(1);
const contextGiving = (samples: Float32Array | Error) =>
  ({
    decodeAudioData: async () => {
      if (samples instanceof Error) throw samples;
      return { length: samples.length, getChannelData: () => samples };
    },
  }) as unknown as BaseAudioContext;

describe('smallOffset', () => {
  test.each([0, 1024, 2112, -100])('finds a delay of %i frames', async (delay) => {
    const samples = new Float32Array(20_000);
    samples[4096 + delay] = -0.6;
    samples[4097 + delay] = 0.2;
    expect(await smallOffset(contextGiving(samples), file)).toBe(delay);
  });

  test('is null when the browser cannot unpack it, or unpacks nothing useful', async () => {
    expect(await smallOffset(contextGiving(new Error('no')), file)).toBeNull();
    expect(await smallOffset(contextGiving(new Float32Array(20_000)), file)).toBeNull();
  });
});

test('canUnpack', async () => {
  expect(await canUnpack(contextGiving(new Float32Array(5)), file)).toBe(true);
  expect(await canUnpack(contextGiving(new Error('no')), file)).toBe(false);
});

describe('trimSmall', () => {
  const left = Float32Array.from({ length: 5000 }, (_, i) => i / 32768);
  const right = left.map((v) => -v);

  test('starts after the delay and the extra audio', () => {
    expect([...trimSmall(left, right, 10, 3)]).toEqual([4106, -4106, 4107, -4107, 4108, -4108]);
  });

  test('fills up with silence when the file is short', () => {
    const out = trimSmall(left, right, 900, 10);
    expect(out.length).toBe(20);
    expect([...out.slice(0, 10)]).toEqual([4996, -4996, 4997, -4997, 4998, -4998, 4999, -4999, 0, 0]);
  });

  test('keeps loud samples from wrapping round', () => {
    const loud = new Float32Array(4097).fill(1.5);
    expect([...trimSmall(loud, loud.map((v) => -v), 0, 1)]).toEqual([32767, -32768]);
  });
});

test('chooseQuality', () => {
  expect(chooseQuality(true, true, true)).toBe('full');
  expect(chooseQuality(true, false, true)).toBe('small');
  expect(chooseQuality(false, true, true)).toBe('small');
  expect(chooseQuality(false, false, true)).toBe('small');
  expect(chooseQuality(false, true, false)).toBe('full');
  expect(() => chooseQuality(true, false, false)).toThrow("This browser can't play this song.");
});
