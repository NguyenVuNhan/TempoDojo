import { describe, expect, test, vi } from 'vitest';
import { PIECE_FRAMES, SAMPLE_RATE } from '../types';
import type { FromWorklet, ToWorklet } from './core';
import { PlayerEngine, type AudioSetup } from './engine';
import type { FrameLoop } from './loader';

class FakeContext extends EventTarget {
  state = 'suspended';
  currentTime = 0;
  outputLatency = 0;
  destination = {};
  resume = async () => {
    this.state = 'running';
  };
  close = async () => {
    this.state = 'closed';
  };
}

describe('PlayerEngine.createLocal', () => {
  test('skips network AAC probe and delivers single-part stereo pieces from custom loader', async () => {
    const sent: ToWorklet[] = [];
    const updates: Array<{ reading: number; loop: FrameLoop }> = [];
    let disposed = false;

    const context = new FakeContext();
    const port = {
      onmessage: null as ((e: { data: FromWorklet }) => void) | null,
      postMessage(message: ToWorklet) {
        sent.push(message);
        if (message.type === 'init') queueMicrotask(() => port.onmessage?.({ data: { type: 'ready' } }));
      },
    };
    const node = { port, connect() {}, disconnect() {} };
    const open = async () => ({ context, node }) as unknown as AudioSetup;

    const engine = await PlayerEngine.createLocal(
      {
        frames: PIECE_FRAMES * 2,
        createLoader: (callbacks) => ({
          update(reading, loop) {
            updates.push({ reading, loop });
            const index = Math.floor(reading / PIECE_FRAMES);
            callbacks.onPiece(index, [new Int16Array(PIECE_FRAMES * 2)]);
          },
          dispose() {
            disposed = true;
          },
        }),
      },
      open,
    );

    expect(updates).toEqual([{ reading: 0, loop: null }]);
    const firstPiece = sent.find((m) => m.type === 'piece');
    expect(firstPiece?.type === 'piece' && firstPiece.parts).toHaveLength(1);

    engine.setLoop({ a: 4.5, b: 5.5 });
    expect(updates.at(-1)?.loop).toEqual({ a: Math.round(4.5 * SAMPLE_RATE), b: Math.round(5.5 * SAMPLE_RATE) });

    engine.seek(5.0);
    expect(updates.at(-1)?.reading).toBe(5 * SAMPLE_RATE);

    engine.dispose();
    expect(disposed).toBe(true);
    expect(context.state).toBe('closed');
  });

  test('closes AudioContext if worklet init fails', async () => {
    const context = new FakeContext();
    const closeSpy = vi.spyOn(context, 'close');
    const port = {
      onmessage: null as ((e: { data: FromWorklet }) => void) | null,
      postMessage() {
        throw new Error('worklet init boom');
      },
    };
    const node = { port, connect() {}, disconnect() {} };
    const open = async () => ({ context, node }) as unknown as AudioSetup;

    await expect(
      PlayerEngine.createLocal(
        {
          frames: SAMPLE_RATE,
          createLoader: () => ({ update() {}, dispose() {} }),
        },
        open,
      ),
    ).rejects.toThrow('worklet init boom');
    expect(closeSpy).toHaveBeenCalledTimes(1);
  });
});
