import { beforeEach, describe, expect, test, vi } from 'vitest';
import { PARTS, PIECE_FRAMES, SAMPLE_RATE, type Part } from '../types';
import type { FromWorklet, ToWorklet } from './core';

const mockReportSignedOut = vi.hoisted(() => vi.fn());
vi.mock('../session', () => ({ reportSignedOut: mockReportSignedOut }));

import { EngineError, PlayerEngine, type AudioSetup } from './engine';
import type { Quality } from './pieces';

class FakeContext extends EventTarget {
  state = 'suspended';
  currentTime = 0;
  outputLatency = 0;
  destination = {};
  resume = async () => this.setState('running');
  close = async () => this.setState('closed');
  setState(state: string) {
    this.state = state;
    this.dispatchEvent(new Event('statechange'));
  }
}

async function setup(frames = 100 * SAMPLE_RATE, fetchImpl: (url: string, init?: RequestInit) => Promise<Response> = async () => new Response('x')) {
  const sent: ToWorklet[] = [];
  const urls: [Part, number, Quality][] = [];
  const context = new FakeContext();
  const port = {
    onmessage: null as ((e: { data: FromWorklet }) => void) | null,
    postMessage(message: ToWorklet) {
      sent.push(message);
      if (message.type === 'init') queueMicrotask(() => reply({ type: 'ready' }));
    },
  };
  const reply = (data: FromWorklet) => port.onmessage?.({ data });
  const node = { port, connect() {}, disconnect() {} };
  const open = async () => ({ context, node }) as unknown as AudioSetup;
  const engine = await PlayerEngine.create({ frames, near: true, pieceUrl: (...asked) => (urls.push(asked), '/x'), fetch: fetchImpl }, open, async () => ({
    quality: 'small',
    unpack: async (_file, wanted) => new Int16Array(wanted * 2),
  }));
  const events: string[] = [];
  for (const name of ['change', 'ended', 'wrapped']) engine.addEventListener(name, () => events.push(name));
  const at = (heard: number, wraps = 0, seeks = sent.filter((m) => m.type === 'seek').length) =>
    reply({ type: 'position', heard, reading: heard, contextTime: context.currentTime, wraps, seeks, waiting: false });
  return { engine, urls, sent, context, reply, events, at };
}

describe('PlayerEngine', () => {
  beforeEach(() => {
    mockReportSignedOut.mockClear();
  });

  test('asks for the size this browser should play, and unpacks the last piece at its own length', async () => {
    const { engine, urls, sent } = await setup(PIECE_FRAMES + 7);
    await vi.waitFor(() => expect(sent.filter((m) => m.type === 'piece').length).toBe(2));
    expect(urls[0]).toEqual(['vocals', 0, 'small']);
    const last = sent.find((m) => m.type === 'piece' && m.index === 1);
    expect(last?.type === 'piece' && last.parts.map((p) => p.length)).toEqual(Array(6).fill(14));
    engine.dispose();
  });

  test('a phone call stops it where it was, and one tap goes on from there', async () => {
    const { engine, sent, context, at } = await setup();
    await engine.play();
    at(3 * SAMPLE_RATE);
    context.setState('interrupted');
    expect(engine.playing).toBe(false);
    expect(engine.position()).toBeCloseTo(3);
    context.setState('running');
    expect(engine.playing).toBe(false);
    context.setState('interrupted');
    context.resume = async () => Promise.reject(new Error('in a call'));
    await engine.play();
    expect(engine.playing).toBe(false);
    context.resume = async () => context.setState('running');
    sent.length = 0;
    await engine.play();
    expect(engine.playing).toBe(true);
    expect(sent).toEqual([{ type: 'play' }]);
    expect(engine.position()).toBeCloseTo(3);
  });

  test('closes the audio when the browser cannot play either size', async () => {
    const context = new FakeContext();
    const open = async () => ({ context, node: {} }) as unknown as AudioSetup;
    const none = async () => Promise.reject(new Error("This browser can't play this song."));
    await expect(PlayerEngine.create({ frames: 1, near: true, pieceUrl: () => '' }, open, none)).rejects.toThrow("can't play");
    expect(context.state).toBe('closed');
  });

  test('passes reportSignedOut to the loader', async () => {
    vi.useFakeTimers();
    try {
      const { engine } = await setup(100 * SAMPLE_RATE, async () => new Response('', { status: 401 }));
      await vi.advanceTimersByTimeAsync(10);
      expect(mockReportSignedOut).toHaveBeenCalledTimes(1);
      engine.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  test('pauses and reports the error when the song was deleted', async () => {
    const { engine, sent } = await setup(100 * SAMPLE_RATE, async () =>
      Response.json({ detail: 'This song was deleted.' }, { status: 404 }),
    );
    const errors: string[] = [];
    engine.addEventListener('error', (event) => {
      if (event instanceof EngineError) errors.push(event.error.message);
    });
    await engine.play();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(engine.playing).toBe(false);
    expect(sent.at(-1)).toEqual({ type: 'pause' });
    expect(errors).toEqual(['This song was deleted.']);
    engine.dispose();
  });
  test('plays with no beats at all', async () => {
    const { engine, sent } = await setup();
    engine.setBeats([]);
    await engine.play();
    const beats = sent.find((m) => m.type === 'beats')!;
    expect(beats.frames).toHaveLength(0);
    expect(engine.playing).toBe(true);
    expect(sent.at(-1)).toEqual({ type: 'play' });
  });

  test('sends speed, gains, loop and beats in the units the audio thread uses', async () => {
    const { engine, sent } = await setup();
    engine.setSpeed(70);
    engine.setGains({ vocals: 1, drums: 0, bass: 0.5, guitar: 1, piano: 0, other: 1 });
    engine.setLoop({ a: 2, b: 4 });
    engine.setBeats([{ t: 1, down: true }, { t: 1.5, down: false }]);
    expect(sent).toContainEqual({ type: 'speed', value: 0.7 });
    expect(sent).toContainEqual({ type: 'gains', values: [1, 0, 0.5, 1, 0, 1] });
    expect(sent).toContainEqual({ type: 'loop', loop: { a: 88200, b: 176400 } });
    expect(sent).toContainEqual({ type: 'beats', frames: Int32Array.from([44100, 66150]), downs: Uint8Array.from([1, 0]) });
    expect(PARTS).toHaveLength(6);
  });

  test('pauses when the phone takes the audio away', async () => {
    const { engine, sent, context, events } = await setup();
    await engine.play();
    events.length = 0;
    context.setState('interrupted');
    expect(engine.playing).toBe(false);
    expect(events).toEqual(['change']);
    expect(sent.at(-1)).toEqual({ type: 'pause' });
  });

  test('moves the position smoothly between reports, at the chosen speed', async () => {
    const { engine, context, at } = await setup();
    engine.setSpeed(50);
    await engine.play();
    at(10 * SAMPLE_RATE);
    context.currentTime = 0.2;
    expect(engine.position()).toBeCloseTo(10.1, 5);
  });

  test('allows for the delay of the speakers', async () => {
    const { engine, context, at } = await setup();
    context.outputLatency = 0.05;
    await engine.play();
    at(10 * SAMPLE_RATE);
    expect(engine.position()).toBeCloseTo(9.95, 5);
  });

  test('stays inside the loop near its edges', async () => {
    const { engine, context, at } = await setup();
    context.outputLatency = 0.05;
    engine.setLoop({ a: 10, b: 12 });
    await engine.play();
    at(10.02 * SAMPLE_RATE, 1);
    expect(engine.position()).toBeCloseTo(11.97, 5);
    at(11.99 * SAMPLE_RATE, 1);
    context.currentTime = 0.1;
    expect(engine.position()).toBeCloseTo(10.04, 5);
  });

  test('says when a loop restarts, once per pass', async () => {
    const { engine, events, at } = await setup();
    await engine.play();
    events.length = 0;
    at(1000, 0);
    at(500, 1);
    at(600, 1);
    at(500, 2);
    expect(events).toEqual(['wrapped', 'wrapped']);
  });

  test('buffering starts and clears without a seek', async () => {
    const { engine, reply, at, sent } = await setup();
    await engine.play();
    reply({ type: 'buffering', index: 3 });
    expect(engine.buffering).toBe(true);
    expect(engine.playing).toBe(true);
    at(5000);
    expect(engine.buffering).toBe(false);
    expect(sent.some((m) => m.type === 'seek')).toBe(false);
  });

  test('a report sent while waiting for data does not end the wait', async () => {
    const { engine, reply, context, sent } = await setup();
    await engine.play();
    reply({ type: 'buffering', index: 2 });
    const seeks = sent.filter((m) => m.type === 'seek').length;
    reply({ type: 'position', heard: 10 * SAMPLE_RATE, reading: 11 * SAMPLE_RATE, contextTime: 0, wraps: 0, seeks, waiting: true });
    context.currentTime = 20;
    expect(engine.buffering).toBe(true);
    expect(engine.position()).toBe(10);
  });

  test('seeking shows the new place at once, stays within the song, and emits seek', async () => {
    const { engine, sent } = await setup();
    const seeks: Event[] = [];
    engine.addEventListener('seek', (e) => seeks.push(e));
    engine.seek(30);
    expect(engine.position()).toBe(30);
    expect(sent.at(-1)).toEqual({ type: 'seek', frame: 30 * SAMPLE_RATE });
    expect(seeks).toHaveLength(1);
    engine.seek(-5);
    expect(engine.position()).toBe(0);
    engine.seek(500);
    expect(engine.position()).toBeLessThanOrEqual(100);
    expect(seeks).toHaveLength(3);
  });

  test('ignores reports sent before the latest seek', async () => {
    const { engine, reply, events, at } = await setup();
    await engine.play();
    engine.seek(30);
    events.length = 0;
    at(5 * SAMPLE_RATE, 3, 0);
    reply({ type: 'ended', seeks: 0 });
    expect(engine.position()).toBe(30);
    expect(engine.playing).toBe(true);
    expect(events).toEqual([]);
  });

  test('stops at the end and returns to the start', async () => {
    const { engine, reply, events } = await setup();
    await engine.play();
    events.length = 0;
    reply({ type: 'ended', seeks: 0 });
    expect(engine.playing).toBe(false);
    expect(engine.position()).toBe(0);
    expect(events).toEqual(['ended', 'change']);
  });
});
