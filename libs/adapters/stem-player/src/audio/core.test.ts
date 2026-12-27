import { beforeAll, describe, expect, test } from 'vitest';
import { PlayerCore, type FromWorklet } from './core';
import { Stretcher } from './stretcher';

const SR = 44100;
const PIECE = 4410;
const BLOCK = 128;

/** Six parts; only the first carries sound, a steady 441 Hz tone. */
function piece(index: number): Int16Array[] {
  const tone = new Int16Array(PIECE * 2);
  for (let i = 0; i < PIECE; i++) {
    tone[i * 2] = tone[i * 2 + 1] = 12000 * Math.sin((2 * Math.PI * (index * PIECE + i)) / 100);
  }
  return [tone, ...Array.from({ length: 5 }, () => new Int16Array(PIECE * 2))];
}

let stretcher: Stretcher;
beforeAll(async () => {
  stretcher = await Stretcher.create(SR);
});

function player(totalPieces: number, loaded = totalPieces) {
  const sent: FromWorklet[] = [];
  const core = new PlayerCore({ totalFrames: totalPieces * PIECE, sampleRate: SR, stretcher, post: (m) => sent.push(m), pieceFrames: PIECE });
  for (let i = 0; i < loaded; i++) core.handle({ type: 'piece', index: i, parts: piece(i) });
  let time = 0;
  const run = (seconds: number) => {
    const blocks = Math.round((seconds * SR) / BLOCK);
    const out = new Float32Array(blocks * BLOCK);
    const l = new Float32Array(BLOCK), r = new Float32Array(BLOCK);
    for (let b = 0; b < blocks; b++) {
      core.render(l, r, time);
      time += BLOCK / SR;
      out.set(l, b * BLOCK);
    }
    return out;
  };
  const positions = () => sent.filter((m) => m.type === 'position');
  const lastHeard = () => positions().at(-1)!.heard;
  return { core, sent, run, positions, lastHeard };
}

const loudness = (x: Float32Array) => Math.sqrt(x.reduce((a, v) => a + v * v, 0) / x.length);

describe('PlayerCore', () => {
  test('is silent until told to play', () => {
    const p = player(10);
    expect(loudness(p.run(0.2))).toBe(0);
    p.core.handle({ type: 'play' });
    expect(loudness(p.run(0.5).slice(SR * 0.3))).toBeGreaterThan(0.1);
  });

  test('reports the heard position moving at the chosen speed', () => {
    const p = player(30);
    p.core.handle({ type: 'speed', value: 0.5 });
    p.core.handle({ type: 'play' });
    p.run(1);
    const before = p.lastHeard();
    p.run(1);
    expect(p.lastHeard() - before).toBeGreaterThan(SR * 0.5 - 900);
    expect(p.lastHeard() - before).toBeLessThan(SR * 0.5 + 900);
  });

  test('waits in place when a piece is missing and carries on when it arrives', () => {
    const p = player(10, 4);
    p.core.handle({ type: 'play' });
    p.run(1.5);
    const waiting = p.sent.filter((m) => m.type === 'buffering');
    expect(waiting).toEqual([{ type: 'buffering', index: 4 }]);
    const held = p.lastHeard();
    expect(p.positions().at(-1)!.waiting).toBe(true);
    expect(loudness(p.run(0.3))).toBe(0);
    expect(p.lastHeard()).toBe(held);
    p.core.handle({ type: 'piece', index: 4, parts: piece(4) });
    expect(loudness(p.run(0.09))).toBeGreaterThan(0.05);
    expect(p.lastHeard()).toBeGreaterThan(held);
    expect(p.lastHeard() - held).toBeLessThan(SR * 0.1);
    expect(p.positions().at(-1)!.waiting).toBe(false);
  });

  test('pausing fades out quickly and keeps the place', () => {
    const p = player(20);
    p.core.handle({ type: 'play' });
    p.run(0.6);
    p.core.handle({ type: 'pause' });
    const fade = p.run(0.02);
    let step = 0;
    for (let i = 1; i < fade.length; i++) step = Math.max(step, Math.abs(fade[i] - fade[i - 1]));
    expect(step).toBeLessThan(0.05);
    expect(loudness(p.run(0.2))).toBe(0);
    const held = p.lastHeard();
    p.core.handle({ type: 'play' });
    p.run(0.03);
    expect(p.lastHeard() - held).toBeLessThan(SR * 0.05);
  });

  test('seeking reports the new place at once, even while paused', () => {
    const p = player(20);
    p.core.handle({ type: 'seek', frame: 30000 });
    p.run(0.03);
    expect(p.positions().at(-1)).toMatchObject({ heard: 30000, seeks: 1 });
  });

  test('loops and counts the passes heard', () => {
    const p = player(10);
    p.core.handle({ type: 'loop', loop: { a: 8820, b: 17640 } });
    p.core.handle({ type: 'seek', frame: 8820 });
    p.core.handle({ type: 'play' });
    p.run(1.1);
    expect(p.positions().at(-1)!.wraps).toBe(4);
    for (const m of p.positions()) {
      expect(m.heard).toBeGreaterThanOrEqual(8820);
      expect(m.heard).toBeLessThanOrEqual(17640);
    }
  });

  test.each([1, 0.5])('repeats a loop of 0.2 seconds without a gap at speed %d', (speed) => {
    const p = player(20);
    p.core.handle({ type: 'speed', value: speed });
    p.core.handle({ type: 'loop', loop: { a: 44100, b: 52920 } });
    p.core.handle({ type: 'seek', frame: 44100 });
    p.core.handle({ type: 'play' });
    const out = p.run(3);
    expect(Math.abs(p.positions().at(-1)!.wraps - (3 * speed) / 0.2)).toBeLessThanOrEqual(1);
    for (const m of p.positions()) {
      expect(m.heard).toBeGreaterThanOrEqual(44100);
      expect(m.heard).toBeLessThanOrEqual(52920);
    }
    // The tone never stops for 5 ms once it has begun.
    const window = Math.round(SR * 0.005);
    for (let i = Math.round(SR * 0.3); i + window < out.length; i += window) {
      expect(loudness(out.slice(i, i + window))).toBeGreaterThan(0.05);
    }
  });

  test('plays the last sound, says it ended once, and is ready to start again', () => {
    const p = player(5);
    p.core.handle({ type: 'play' });
    const out = p.run(1);
    // 0.5 s of song, heard after the slow-down's 0.12 s delay.
    expect(loudness(out.slice(SR * 0.5, SR * 0.58))).toBeGreaterThan(0.1);
    expect(p.sent.filter((m) => m.type === 'ended')).toHaveLength(1);
    expect(p.lastHeard()).toBe(0);
    p.core.handle({ type: 'play' });
    expect(loudness(p.run(0.4).slice(SR * 0.2))).toBeGreaterThan(0.1);
  });

  test('never goes past full scale', () => {
    const p = player(10);
    p.core.handle({ type: 'gains', values: [6, 1, 1, 1, 1, 1] });
    p.core.handle({ type: 'play' });
    for (const v of p.run(0.8)) expect(Math.abs(v)).toBeLessThanOrEqual(1);
  });
});
