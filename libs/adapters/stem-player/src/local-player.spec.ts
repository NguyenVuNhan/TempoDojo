import { afterEach, expect, test, vi } from 'vitest';
import type { AudioSong, AudioIndex } from '@tempodojo/core-songlab';
import type { FromWorklet, ToWorklet } from './audio/core';
import { openDecoder } from './local-decoder';
import { openLocal } from './local-player';
import { PIECE_FRAMES, SAMPLE_RATE } from './types';

vi.mock('./local-decoder', () => ({ openDecoder: vi.fn() }));
afterEach(() => vi.unstubAllGlobals());

function setup() {
  const read = vi.fn<(piece: number, signal: AbortSignal) => Promise<Int16Array>>().mockResolvedValue(new Int16Array(2));
  const close = vi.fn();
  vi.mocked(openDecoder).mockResolvedValue({ read, close });
  const sent: ToWorklet[] = [];
  const port = {
    onmessage: null as ((event: { data: FromWorklet }) => void) | null,
    postMessage(message: ToWorklet) {
      sent.push(message);
      if (message.type === 'init') queueMicrotask(() => port.onmessage?.({ data: { type: 'ready' } }));
    },
  };
  const context = Object.assign(new EventTarget(), {
    currentTime: 0, state: 'running', destination: {}, audioWorklet: { addModule: vi.fn() },
    resume: vi.fn(async () => undefined), close: vi.fn(async () => undefined),
  });
  const make = vi.fn(function () { return context; });
  vi.stubGlobal('AudioContext', make);
  vi.stubGlobal('AudioWorkletNode', class { port = port; connect = vi.fn(); disconnect = vi.fn(); });
  vi.stubGlobal('navigator', {});
  vi.stubGlobal('fetch', vi.fn());
  const song = { audio: { frames: 30 * PIECE_FRAMES, countIn: false, oneSec: null }, bpm: null, lastPercent: 100 } as AudioSong;
  const player = openLocal(song, { size: 1, read: vi.fn() }, {} as AudioIndex);
  const playing = vi.fn();
  player.onPlaying(playing);
  const start = async () => {
    player.play();
    await vi.waitFor(() => expect(playing).toHaveBeenCalledWith(true));
  };
  const reply = (data: FromWorklet) => port.onmessage?.({ data });
  return { player, start, context, make, sent, read, close, playing, reply };
}

test('noNetworkProbe makes and resumes playback audio in the tap, sends one part and configures the split stretcher', async () => {
  const { player, start, context, make, sent, close } = setup();
  await player.ready;
  expect(make).not.toHaveBeenCalled();
  player.seek(10);
  player.setRate(0.756);
  player.setClick(50);
  expect(player.rates()).toEqual(Array.from({ length: 176 }, (_, i) => (25 + i) / 100));
  expect(player.duration()).toBe(150);
  const started = start();
  expect(make).toHaveBeenCalledWith({ sampleRate: SAMPLE_RATE, latencyHint: 'playback' });
  expect(context.resume).toHaveBeenCalled();
  await started;
  expect(context.resume).toHaveBeenCalledOnce();
  expect(fetch).not.toHaveBeenCalled();
  expect(sent).toContainEqual(expect.objectContaining({ type: 'init', split: true }));
  expect(sent).toContainEqual({ type: 'speed', value: 0.76 });
  expect(sent).toContainEqual({ type: 'click', volume: 0.25 });
  expect(sent).toContainEqual({ type: 'seek', frame: 10 * SAMPLE_RATE });
  expect(sent.find(m => m.type === 'piece')?.parts).toHaveLength(1);
  player.destroy();
  expect(close).toHaveBeenCalledOnce();
  expect(context.close).toHaveBeenCalledOnce();
});

test('dropOldSeek aborts late reads, pins both edges and holds eight pieces at most', async () => {
  const { player, start, sent, read } = setup();
  let finish!: (pcm: Int16Array) => void;
  read.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await start();
  player.seek(50);
  player.setLoop({ a: 5, b: 120 });
  expect(read.mock.calls[0][1].aborted).toBe(true);
  finish(new Int16Array(2));
  await vi.waitFor(() => expect(sent.some(m => m.type === 'piece' && m.index === 23)).toBe(true));
  const held = new Set<number>();
  for (const m of sent) {
    if (m.type === 'piece') held.add(m.index);
    if (m.type === 'drop') held.delete(m.index);
    expect(held.size).toBeLessThanOrEqual(8);
  }
  expect([...held]).toEqual(expect.arrayContaining([1, 10, 23]));
  expect(held.has(0)).toBe(false);
  player.destroy();
});

test('interruptionNeedsTap pauses even when the phone later restores audio', async () => {
  const { player, start, playing, context, sent } = setup();
  await start();
  context.state = 'interrupted';
  context.dispatchEvent(new Event('statechange'));
  context.state = 'running';
  context.dispatchEvent(new Event('statechange'));
  expect(playing).toHaveBeenLastCalledWith(false);
  expect(sent.filter(m => m.type === 'play')).toHaveLength(1);
  context.resume.mockClear();
  player.play();
  expect(context.resume).toHaveBeenCalledOnce();
  await vi.waitFor(() => expect(playing).toHaveBeenLastCalledWith(true));
  player.destroy();
});

test('count time stays fixed and only full turns notify the trainer, once each', async () => {
  const { player, start, sent, context, reply } = setup();
  const pass = vi.fn();
  const count = vi.fn();
  player.onLoopPass(pass);
  player.onCount(count);
  player.setLoop({ a: 1, b: 5 });
  player.seek(3);
  player.setGrid([], 120, true);
  await start();
  const seeks = sent.filter(m => m.type === 'seek').length;
  reply({ type: 'count', digit: 1, seeks, frame: 3 * SAMPLE_RATE });
  context.currentTime = 1;
  expect(player.time()).toBe(3);
  reply({ type: 'count', digit: null, seeks, frame: 3 * SAMPLE_RATE });
  const position = (wraps: number) => reply({ type: 'position', seeks, wraps, contextTime: 1, heard: SAMPLE_RATE, reading: SAMPLE_RATE, waiting: false });
  position(1);
  expect(pass).not.toHaveBeenCalled();
  position(2);
  position(2);
  position(3);
  expect(pass).toHaveBeenCalledTimes(2);
  reply({ type: 'count', digit: 1, seeks, frame: SAMPLE_RATE });
  player.destroy();
  expect(count).toHaveBeenLastCalledWith(null);
});

test('a pause while opening prevents late playback', async () => {
  const { player, sent } = setup();
  player.play();
  player.pause();
  await vi.waitFor(() => expect(sent.some(m => m.type === 'piece')).toBe(true));
  expect(sent.some(m => m.type === 'play')).toBe(false);
  player.destroy();
});

test('changing the loop cancels the displayed count immediately', async () => {
  const { player, start, reply } = setup();
  const count = vi.fn();
  player.onCount(count);
  player.setGrid([], 120, true);
  await start();
  reply({ type: 'count', digit: 1, seeks: 0, frame: 0 });
  player.setLoop({ a: 1, b: 6 });
  expect(count).toHaveBeenLastCalledWith(null);
  player.destroy();
});

test('initialisation failure closes the context and allows a fresh tap', async () => {
  const { player, context, start } = setup();
  const error = vi.fn();
  player.onError?.(error);
  context.audioWorklet.addModule.mockRejectedValueOnce(new Error('module failed'));
  player.play();
  await vi.waitFor(() => expect(error).toHaveBeenCalledOnce());
  expect(context.close).toHaveBeenCalledOnce();
  await start();
  player.destroy();
});

test('playback output latency cannot move the clock behind A when the repeat count ends', async () => {
  const { player, start, context, reply } = setup();
  Object.assign(context, { outputLatency: 0.15 });
  player.setLoop({ a: 1, b: 6 });
  player.setGrid([], 120, true);
  await start();
  reply({ type: 'count', digit: 4, seeks: 0, frame: SAMPLE_RATE });
  reply({ type: 'position', seeks: 0, wraps: 1, contextTime: 0, heard: SAMPLE_RATE, reading: SAMPLE_RATE, waiting: false });
  reply({ type: 'count', digit: null, seeks: 0, frame: SAMPLE_RATE });
  expect(player.time()).toBe(1);
  context.currentTime = 0.25;
  expect(player.time()).toBeCloseTo(1.1);
  player.destroy();
});
