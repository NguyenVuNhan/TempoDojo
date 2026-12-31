import { expect, test } from 'vitest';
import { PlayerCore, type FromWorklet } from './core';
import { Stretcher } from './stretcher';
import { centreOfTick, noiseTicks } from './testing';

const rate = 44100;
const total = rate + 13;

// Fixed delay, with no smearing of the first or last sample.
function setup(speed = 1, loaded = true) {
  const messages: FromWorklet[] = [];
  const delay: number[] = [];
  const stretcher = {
    inputLatency: 64, outputLatency: 37,
    reset() {
      delay.length = 0;
      delay.push(...Array(64 / speed + 37).fill(0));
    },
    process(l: Float32Array, _r: Float32Array, n: number, left: Float32Array, right: Float32Array, out: number) {
      for (let i = 0; i < out; i++) {
        delay.push(l[Math.min(n - 1, Math.floor(i * speed))] ?? 0);
        left[i] = right[i] = delay.shift()!;
      }
    },
  } as unknown as Stretcher;
  const core = new PlayerCore({ sampleRate: rate, totalFrames: total, stretcher, local: true, post: m => messages.push(m) });
  const load = () => core.handle({ type: 'piece', index: 0, parts: [new Int16Array(total * 2).fill(16384)] });
  if (loaded) load();
  core.handle({ type: 'speed', value: speed });
  core.handle({ type: 'countIn', bpm: 120 });
  let frame = 0;
  function render(n: number) {
    const out = new Float32Array(n);
    for (let i = 0; i < n; i += 128) {
      const left = out.subarray(i, i + 128);
      core.render(left, new Float32Array(left.length), frame / rate);
      frame += left.length;
    }
    return out;
  }
  const digits = () => messages.filter(m => m.type === 'count').map(m => m.digit);
  const positions = () => messages.filter(m => m.type === 'position');
  return { core, render, digits, positions, messages, load };
}

test('countAtHalfSpeed waits for PCM, holds time and aligns the first sample after four clicks without One', () => {
  const p = setup(0.5, false);
  p.core.handle({ type: 'play' });
  expect(p.render(1024).every(v => v === 0)).toBe(true);
  expect(p.digits()).toEqual([]);
  p.load();
  const out = p.render(rate * 4 + 32);
  for (let i = 0; i < 4; i++) {
    expect(out[i * rate]).toBeGreaterThan(0);
    if (i) expect(out[i * rate - 1]).toBe(0);
  }
  expect(p.digits()).toEqual([1, 2, 3, 4, null]);
  expect(p.positions().every(m => m.heard === 0)).toBe(true);
  expect(out[4 * rate - 1]).toBe(0);
  expect(out[4 * rate]).toBeGreaterThan(0);
});

test('countOnRepeat starts at the frame after B-1 and keeps one wrap per turn', () => {
  const p = setup();
  p.core.handle({ type: 'loop', loop: { a: 0, b: total } });
  p.core.handle({ type: 'play' });
  const turn = 2 * rate + total;
  const out = p.render(turn * 2 + 1200);
  expect(p.digits()).toEqual([1, 2, 3, 4, null, 1, 2, 3, 4, null, 1]);
  expect(out[turn - 1]).toBeCloseTo(0.4);
  expect(out[turn]).toBeGreaterThan(0);
  expect(out[turn + 2 * rate - 1]).toBe(0);
  expect(out[turn + 2 * rate]).toBeGreaterThan(0);
  expect(p.positions().at(-1)).toMatchObject({ heard: 0, wraps: 2 });
});

test('tailWrap without counting has continuous turns and the last frame survives a short tail', () => {
  const p = setup();
  p.core.handle({ type: 'countIn', bpm: null });
  p.core.handle({ type: 'loop', loop: { a: 0, b: total } });
  p.core.handle({ type: 'play' });
  const out = p.render(2 * total + 1200);
  expect(out[total + 100]).toBeCloseTo(0.4);
  expect(out[total + 101]).toBeGreaterThan(0);
  expect(p.positions().at(-1)?.wraps).toBe(2);
  p.core.handle({ type: 'loop', loop: null });
  p.core.handle({ type: 'seek', frame: total - 117 });
  const tail = p.render(512);
  expect(tail[217]).toBeGreaterThan(0);
  expect(tail[218]).toBe(0);
  expect(p.messages.filter(m => m.type === 'ended')).toHaveLength(1);
});

test.each([{ type: 'pause' }, { type: 'seek', frame: 11 }, { type: 'loop', loop: { a: 4, b: total } }] as const)(
  'cancelOnPause or reposition ($type) clears the running count', command => {
    const p = setup();
    p.core.handle({ type: 'play' });
    p.render(rate);
    p.core.handle(command);
    const out = p.render(rate);
    expect(p.digits()).toEqual([1, 2, null]);
    if (command.type === 'pause') expect(out.every(v => v === 0)).toBe(true);
  },
);

test.each([1, 0.75, 0.5])('real split stretcher aligns generated markers after both counts at %s', async speed => {
  const messages: FromWorklet[] = [];
  const core = new PlayerCore({
    sampleRate: rate, totalFrames: total, local: true,
    stretcher: await Stretcher.create(rate, true), post: m => messages.push(m),
  });
  const tick = noiseTicks(rate / 2);
  const pcm = Int16Array.from({ length: total * 2 }, (_, i) => tick(Math.floor(i / 2)) * 32000);
  core.handle({ type: 'piece', index: 0, parts: [pcm] });
  core.handle({ type: 'speed', value: speed });
  core.handle({ type: 'countIn', bpm: 120 });
  core.handle({ type: 'loop', loop: { a: 0, b: rate } });
  core.handle({ type: 'play' });
  const out = new Float32Array(6 * rate / speed);
  const right = new Float32Array(128);
  for (let i = 0; i < out.length; i += 128) {
    const left = out.subarray(i, i + 128);
    core.render(left, right.subarray(0, left.length), i / rate);
  }
  for (const beat of [2.5, 5.5]) {
    const expected = (beat * rate + 30) / speed;
    expect(Math.abs(centreOfTick(out, expected) - expected)).toBeLessThan(rate / 100);
  }
  expect(messages.filter(m => m.type === 'count').map(m => m.digit)).toEqual([1, 2, 3, 4, null, 1, 2, 3, 4, null]);
  expect(messages.some(m => m.type === 'buffering')).toBe(false);
});

test('count close to B never waits for a piece outside the loop', () => {
  const messages: FromWorklet[] = [];
  const core = new PlayerCore({
    sampleRate: rate, totalFrames: rate * 2, local: true, pieceFrames: rate,
    stretcher: { inputLatency: 64, outputLatency: 37, reset: () => undefined } as unknown as Stretcher,
    post: m => messages.push(m),
  });
  core.handle({ type: 'piece', index: 0, parts: [new Int16Array(rate * 2)] });
  core.handle({ type: 'loop', loop: { a: 0, b: rate } });
  core.handle({ type: 'seek', frame: rate - 8 });
  core.handle({ type: 'countIn', bpm: 120 });
  core.handle({ type: 'play' });
  core.render(new Float32Array(128), new Float32Array(128), 0);
  expect(messages).toContainEqual(expect.objectContaining({ type: 'count', digit: 1 }));
});

test.each([1, 0.75, 0.5])('100 ordinary cross-piece turns keep pitch, click and continuity at %s', { timeout: 30000 }, async speed => {
  const stretcher = await Stretcher.create(rate, true);
  let wraps = 0;
  let stalls = 0;
  const core = new PlayerCore({
    sampleRate: rate, totalFrames: rate * 2, pieceFrames: rate, local: true, stretcher,
    post(message) {
      if (message.type === 'position') wraps = message.wraps;
      if (message.type === 'buffering') stalls++;
    },
  });
  // Carrier on the left, silence on the right so the clicks can be measured separately.
  const pcm = new Int16Array(rate * 2);
  for (let i = 0; i < rate; i++) pcm[2 * i] = 12000 * Math.sin(2 * Math.PI * 440 * i / rate);
  for (const index of [0, 1]) core.handle({ type: 'piece', index, parts: [pcm] });
  core.handle({ type: 'speed', value: speed });
  core.handle({ type: 'loop', loop: { a: rate / 2, b: 1.5 * rate } });
  core.handle({ type: 'seek', frame: rate / 2 });
  core.handle({ type: 'beats', frames: Int32Array.of(rate / 2), downs: Uint8Array.of(1) });
  core.handle({ type: 'click', volume: 0.4 });
  core.handle({ type: 'play' });
  const latency = Math.round(stretcher.inputLatency / speed + stretcher.outputLatency);
  const period = rate / speed;
  const end = latency + period * 100 + rate / 10;
  const left = new Float32Array(128), right = new Float32Array(128);
  let quiet = 0, longest = 0, crossings = 0, previous = 0, lastClick = -rate;
  const clicks: number[] = [];
  for (let i = 0; i < end; i += left.length) {
    core.render(left, right, i / rate);
    for (let j = 0; j < left.length; j++) {
      const frame = i + j;
      if (Math.abs(right[j]) > 0.01 && frame - lastClick > rate / 10) {
        clicks.push(frame);
        lastClick = frame;
      }
      if (frame < latency + rate / 10) continue;
      const carrier = left[j] - right[j];
      quiet = Math.abs(carrier) < 0.001 ? quiet + 1 : 0;
      longest = Math.max(longest, quiet);
      if (previous < 0 && carrier >= 0) crossings++;
      previous = carrier;
    }
  }
  expect(stalls).toBe(0);
  expect(wraps).toBe(100);
  expect(longest).toBeLessThan(rate * 0.003);
  expect(Math.abs(crossings * speed / 100 - 440)).toBeLessThan(4.4);
  expect(clicks).toHaveLength(101);
  for (const [i, frame] of clicks.entries()) expect(Math.abs(frame - latency - i * period)).toBeLessThan(rate * 0.01);
});
