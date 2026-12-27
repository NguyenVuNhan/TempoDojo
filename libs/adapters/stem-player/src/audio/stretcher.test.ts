import { describe, expect, test } from 'vitest';
import { Stretcher } from './stretcher';
import { centreOfTick, noiseTicks, runBlocks } from './testing';

const SR = 44100;

describe('Stretcher', () => {
  test.each([1, 0.7, 0.5])('keeps ticks within 1 ms of their place at speed %s', async (speed) => {
    const stretcher = await Stretcher.create(SR);
    const every = 22050;
    const { out } = runBlocks(stretcher, noiseTicks(every), () => speed, 8 * SR);
    let checked = 0;
    for (let k = 2; ; k++) {
      const expected = (k * every + 30 + stretcher.inputLatency) / speed + stretcher.outputLatency;
      if (expected + 4000 > out.length) break;
      expect(Math.abs(centreOfTick(out, expected) - expected) / SR).toBeLessThan(0.001);
      checked++;
    }
    expect(checked).toBeGreaterThan(4);
  });

  test('reset forgets earlier sound', async () => {
    const stretcher = await Stretcher.create(SR);
    runBlocks(stretcher, noiseTicks(500), () => 1, SR);
    stretcher.reset();
    const { out } = runBlocks(stretcher, () => 0, () => 1, SR);
    expect(Math.max(...out.map(Math.abs))).toBeLessThan(1e-4);
  });

  test('the lighter-per-block mode reports its own delay and still lines up', async () => {
    const stretcher = await Stretcher.create(SR, true);
    const { out } = runBlocks(stretcher, noiseTicks(22050), () => 0.7, 5 * SR);
    const expected = (3 * 22050 + 30 + stretcher.inputLatency) / 0.7 + stretcher.outputLatency;
    expect(Math.abs(centreOfTick(out, expected) - expected) / SR).toBeLessThan(0.001);
  });
});
