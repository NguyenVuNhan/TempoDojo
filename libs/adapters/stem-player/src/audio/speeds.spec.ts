import { PARTS, PIECE_FRAMES, SAMPLE_RATE } from '../types';
import { PlayerCore } from './core';
import { Stretcher } from './stretcher';

describe('PlayerCore with a real Stretcher', () => {
  it.each([0.25, 1.25, 1.5, 1.75, 2])('plays four seconds at speed %s', async (speed) => {
    let heard = 0;
    const core = new PlayerCore({
      totalFrames: 2 * PIECE_FRAMES,
      sampleRate: SAMPLE_RATE,
      stretcher: await Stretcher.create(SAMPLE_RATE),
      post(message) {
        if (message.type === 'position') heard = message.heard;
      },
    });
    const parts = PARTS.map(() => new Int16Array(2 * PIECE_FRAMES));
    for (let i = 0; i < PIECE_FRAMES; i++) {
      parts[0][2 * i] = parts[0][2 * i + 1] = 12000 * Math.sin((2 * Math.PI * i) / 100);
    }
    for (const index of [0, 1]) core.handle({ type: 'piece', index, parts });
    core.handle({ type: 'speed', value: speed });
    core.handle({ type: 'play' });

    const left = new Float32Array(128);
    const right = new Float32Array(128);
    let peak = 0;
    // Measure movement after the stretcher's initial latency.
    const start = Math.ceil(SAMPLE_RATE / 2 / left.length) * left.length;
    let before = 0;
    for (let frame = 0; frame < start + 4 * SAMPLE_RATE; frame += left.length) {
      if (frame === start) before = heard;
      core.render(left, right, frame / SAMPLE_RATE);
      for (let i = 0; i < left.length; i++) {
        peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
      }
    }
    expect(Number.isFinite(peak)).toBe(true);
    expect(peak).toBeGreaterThan(0.05);
    expect(Math.abs((heard - before) / SAMPLE_RATE - 4 * speed)).toBeLessThan(0.1);
  });
});
