import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { installDecoderWorker } from './decode.worker';
import { inspectAudio, openDecoder, reindexAudio, type AudioSource } from './local-decoder';
import { openCodec } from './wasm-codec';
import { PIECE_FRAMES } from './types';

// The first test compiles the decoder; on a busy PC that alone takes seconds.
vi.setConfig({ testTimeout: 20_000 });

const signal = new AbortController().signal;
const terminated = vi.fn();
const fixture = (name: string) => new Uint8Array(readFileSync(join(import.meta.dirname, '__fixtures__', name + '.mp3')));
const wasm = () => new Uint8Array(readFileSync(join(import.meta.dirname, 'codec/decoder.wasm')));

// Run both ends of the protocol with real transfer semantics and the production wasm.
class TestWorker {
  onmessage?: (e: MessageEvent) => void;
  terminate = terminated;
  receive = installDecoderWorker((data, transfer) => {
    const event = new MessageEvent('message', { data: structuredClone(data, { transfer }) });
    queueMicrotask(() => this.onmessage?.(event));
  });
  postMessage(data: Parameters<TestWorker['receive']>[0], transfer: Transferable[] = []) {
    const request = structuredClone(data, { transfer });
    queueMicrotask(() => this.receive(request));
  }
}

beforeEach(() => {
  terminated.mockClear();
  vi.stubGlobal('Worker', TestWorker);
  vi.stubGlobal('fetch', async () => new Response(wasm()));
});
afterEach(() => { vi.unstubAllGlobals(); });

function source(bytes: Uint8Array): AudioSource {
  return {
    size: bytes.length,
    async read(offset, length, abort) {
      abort.throwIfAborted();
      expect(length).toBeLessThanOrEqual(131072);
      return bytes.slice(offset, offset + length);
    },
  };
}

function wav(seconds = 7, rate = 48000, channels = 1) {
  const n = seconds * rate * channels;
  const bytes = new Uint8Array(44 + n * 2);
  const view = new DataView(bytes.buffer);
  bytes.set(new TextEncoder().encode('RIFF    WAVEfmt '));
  bytes.set(new TextEncoder().encode('data'), 36);
  view.setUint32(4, bytes.length - 8, true);
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * channels * 2, true);
  view.setUint16(32, channels * 2, true);
  view.setUint16(34, 16, true);
  view.setUint32(40, n * 2, true);
  const pcm = new Int16Array(bytes.buffer, 44);
  for (let i = 0; i < n; i++) pcm[i] = Math.round(9800 * Math.sin(2 * Math.PI * 440 * i / rate));
  return bytes;
}

async function reference(bytes: Uint8Array<ArrayBuffer>) {
  const input = source(bytes);
  const result = await inspectAudio(new File([bytes], 'tone.bin'), signal);
  expect(result.info.sha256).toBe(createHash('sha256').update(bytes).digest('hex'));
  expect(await reindexAudio(input, result.info.format, signal)).toEqual(result.index);
  const codec = await openCodec(wasm(), input, signal);
  const total = result.info.frames;
  const sequential = await codec.range(0, total, false, signal);
  expect(sequential.some(x => x !== 0)).toBe(true);
  const indexed = await openCodec(wasm(), input, signal, result.index);
  for (const start of [0, 123, 1152, 12345, Math.floor(total / 4), Math.floor(total / 2),
    Math.floor(3 * total / 4), total - 44100, total - 1500]) {
    const window = await indexed.range(start, 1024, true, signal);
    const tolerance = result.info.format === 'wav' ? 0 : 2;
    expect(window.every((x, i) => Math.abs(x - sequential[start * 2 + i]) <= tolerance)).toBe(true);
  }
  const decoder = await openDecoder(input, result.index);
  for (let p = Math.ceil(total / PIECE_FRAMES) - 1; p >= 0; p--) {
    const pcm = await decoder.read(p, signal);
    const first = p * PIECE_FRAMES;
    expect(pcm.length).toBe(2 * Math.min(PIECE_FRAMES, total - first));
    expect(pcm.every((x, i) => Math.abs(x - sequential[first * 2 + i]) <= 2)).toBe(true);
  }
  decoder.close();
  return { ...result, sequential };
}

test('vbrWithoutIndex', async () => {
  const { index, info } = await reference(fixture('vbr-noxing'));
  expect(info.format).toBe('mp3');
  expect(index.points.some(p => p[2] > 0)).toBe(true);
});

test('mono48k', async () => {
  const { info, sequential } = await reference(wav());
  expect(info.frames).toBe(7 * 44100);
  expect(sequential.every((x, i) => x === sequential[i ^ 1])).toBe(true);
});

test.each(['cbr-44k1', 'mono-44k1', 'stereo-48k', 'vbr-xing'])('trimDelayOnce %s', async name => {
  const { info, index } = await reference(fixture(name));
  expect(index.delay).toBeGreaterThan(0);
  expect(info.frames).toBe(44100 * 2.5);
});

test.each([[44100, 1], [44100, 2], [48000, 2]])('WAV reference %i Hz %i channels', async (rate, channels) => {
  const result = await reference(wav(2.5, rate, channels));
  expect(result.info.frames).toBe(110250);
});

test('badHeader', async () => {
  const float = wav();
  float[20] = 3;
  for (const data of [new Uint8Array(1024), float, wav(1, 44100, 3)]) {
    await expect(inspectAudio(new File([data], 'bad.wav'), signal)).rejects.toThrow(/MP3 or a PCM WAV/);
  }
});

test('truncatedTail', async () => {
  for (const bytes of [wav(), fixture('vbr-xing')]) {
    await expect(inspectAudio(new File([bytes.slice(0, -3000)], 'cut'), signal)).rejects.toThrow(/MP3 or a PCM WAV/);
  }
});

test.each([
  ['one stray byte', (b: Uint8Array) => Buffer.concat([b, Buffer.from([7])])],
  ['2000 zeros', (b: Uint8Array) => Buffer.concat([b, Buffer.alloc(2000)])],
  ['a cut last frame', (b: Uint8Array) => b.slice(0, -100)],
])('plays an MP3 with a Xing header and %s after the sound', async (_, change) => {
  const { info } = await reference(new Uint8Array(change(fixture('vbr-xing'))));
  expect(info.frames).toBeGreaterThan(44100 * 2.4);
  expect(info.frames).toBeLessThanOrEqual(44100 * 2.6);
});

test('refuses half of an MP3 with a Xing header', async () => {
  const bytes = fixture('vbr-xing');
  await expect(inspectAudio(new File([bytes.slice(0, bytes.length / 2)], 'half.mp3'), signal))
    .rejects.toThrow(/MP3 or a PCM WAV/);
});

function sizes(riff: number | 'over', data?: number) {
  const bytes = wav(2, 44100);
  const view = new DataView(bytes.buffer);
  view.setUint32(4, riff === 'over' ? bytes.length : riff, true);
  if (data !== undefined) view.setUint32(40, data, true);
  return bytes;
}

test.each([
  ['nothing filled in', sizes(0, 0)],
  ['placeholders', sizes(0xffffffff, 0xffffffff)],
  ['a total placeholder over an empty sound size', sizes(0xffffffff, 0)],
  ['a total 8 bytes too large', sizes('over')],
])('reads a WAV with %s in its header as far as the sound goes', async (_, bytes) => {
  const { info } = await reference(bytes);
  expect(info.frames).toBe(2 * 44100);
});

test('refuses a WAV that promises much more than is there', async () => {
  await expect(inspectAudio(new File([sizes(1_000_000)], 'cut.wav'), signal)).rejects.toThrow(/MP3 or a PCM WAV/);
});

test('says the size of a too large file in MB', async () => {
  await expect(reindexAudio({ size: 300000001, read: vi.fn() }, 'wav', signal)).rejects.toThrow('This file is 301 MB.');
});

test('cuts a very long title and drops control and direction characters', async () => {
  const title = '\u0007A\u202e\nB ' + '\u{1F941}'.repeat(300);
  const text = Buffer.concat([Buffer.from([3]), Buffer.from(title)]);
  const frame = Buffer.alloc(10);
  frame.write('TIT2');
  frame.writeUInt32BE(text.length, 4);
  const header = new Uint8Array([73, 68, 51, 3, 0, 0, 0, 0, (frame.length + text.length) >> 7, (frame.length + text.length) & 127]);
  const file = new File([header, frame, text, fixture('vbr-noxing').slice(45)], 'test.mp3');
  const result = await inspectAudio(file, signal);
  expect(result.title).toBe('A B ' + '\u{1F941}'.repeat(196));
});

test('hugeCover', async () => {
  const tag = new Uint8Array(10 + 3 * 1024 * 1024);
  tag.set([73, 68, 51, 3, 0, 0, 1, 64, 0, 0, 65, 80, 73, 67, 0, 47, 255, 246]);
  const file = new File([tag, fixture('vbr-noxing')], 'Practice.mp3');
  const result = await inspectAudio(file, signal);
  expect(result.cover).toBeUndefined();
  expect(result.title).toBe('Practice');
});

test('abortSeek', async () => {
  const input = source(wav(15));
  const index = await reindexAudio(input, 'wav', signal);
  const decoder = await openDecoder(input, index);
  const original = input.read;
  const controller = new AbortController();
  input.read = async () => {
    input.read = original;
    controller.abort();
    return new Promise(() => undefined);
  };
  await expect(decoder.read(2, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
  expect((await decoder.read(0, signal)).length).toBe(441000);
  decoder.close();
  expect(terminated).toHaveBeenCalledTimes(2);
});

function tagged(art?: Uint8Array) {
  function frame(id: string, data: Uint8Array) {
    const head = Buffer.alloc(10);
    head.write(id);
    head.writeUInt32BE(data.length, 4);
    return Buffer.concat([head, data]);
  }
  const body = Buffer.concat([
    frame('TIT2', Buffer.from('\0Warm up')),
    frame('TPE1', Buffer.from('\0Studio')),
    ...(art ? [frame('APIC', Buffer.concat([Buffer.from('\0image/png\0\x03\0'), art]))] : []),
  ]);
  const header = new Uint8Array([73, 68, 51, 3, 0, 0, 0, 0, body.length >> 7, body.length & 127]);
  return new File([header, body, fixture('vbr-noxing').slice(45)], 'test.mp3');
}

test('reads ID3 title and artist without decoding a picture over four megapixels', async () => {
  const decode = vi.fn();
  vi.stubGlobal('createImageBitmap', decode);
  const png = Buffer.from('89504e470d0a1a0a0000000d494844520000080000000800', 'hex');
  const result = await inspectAudio(tagged(png), signal);
  expect(result.title).toBe('Warm up');
  expect(result.info.artist).toBe('Studio');
  expect(decode).not.toHaveBeenCalled();
  expect(result.cover).toBeUndefined();
});

test('scans across encoded windows and reopens without scanning the middle', async () => {
  const tone = fixture('vbr-noxing').slice(45);
  const input = source(new Uint8Array(Buffer.concat(Array(60).fill(tone))));
  const index = await reindexAudio(input, 'mp3', signal);
  expect(index.points.length).toBeGreaterThan(100);
  const read = vi.spyOn(input, 'read');
  const decoder = await openDecoder(input, index);
  expect(read.mock.calls.length).toBeLessThanOrEqual(2);
  const sought = await decoder.read(5, signal);
  expect(sought.some(x => x !== 0)).toBe(true);
  const codec = await openCodec(wasm(), input, signal);
  const sequential = await codec.range(0, 6 * PIECE_FRAMES, false, signal);
  expect(sought.every((x, i) => Math.abs(x - sequential[10 * PIECE_FRAMES + i]) <= 2)).toBe(true);
  decoder.close();
}, 10000);

test('rejects oversized files before reading, and rejects a format mismatch', async () => {
  const read = vi.fn();
  await expect(reindexAudio({ size: 300000001, read }, 'wav', signal)).rejects.toThrow(/300 MB/);
  expect(read).not.toHaveBeenCalled();
  await expect(reindexAudio(source(wav()), 'mp3', signal)).rejects.toThrow(/PCM WAV/);
});

test('a broken ID3 length does not hide the playable MP3', async () => {
  const bytes = fixture('vbr-noxing');
  bytes.set([127, 127, 127, 127], 6);
  const result = await inspectAudio(new File([bytes], 'Practice.mp3'), signal);
  expect(result.title).toBe('Practice');
  expect(result.info.frames).toBeGreaterThan(88200);
});

test('resizes accepted art to 256 px and closes the bitmap', async () => {
  const close = vi.fn();
  const canvas = {
    width: 0, height: 0,
    getContext: () => ({ drawImage: vi.fn() }),
    toBlob: (callback: (blob: Blob) => void) => callback(new Blob(['small'])),
  };
  vi.stubGlobal('createImageBitmap', async () => ({ width: 1024, height: 512, close }));
  vi.stubGlobal('document', { createElement: () => canvas });
  const png = Buffer.from('89504e470d0a1a0a0000000d494844520000040000000200', 'hex');
  const result = await inspectAudio(tagged(png), signal);
  expect(result.cover?.size).toBe(5);
  expect([canvas.width, canvas.height]).toEqual([256, 128]);
  expect(close).toHaveBeenCalledOnce();
});

test('checks the duration from WAV frames without reading the payload', async () => {
  const size = 44 + 10801 * 8000 * 2;
  const header = wav(1, 8000);
  const view = new DataView(header.buffer);
  view.setUint32(4, size - 8, true);
  view.setUint32(40, size - 44, true);
  const read = vi.fn(async (offset: number, length: number) => {
    const block = new Uint8Array(length);
    block.set(header.subarray(offset, offset + length));
    return block;
  });
  await expect(reindexAudio({ size, read }, 'wav', signal)).rejects.toThrow(/three hours.*181 minutes long/);
  expect(read.mock.calls.length).toBeLessThan(4);
});

test('says the reader did not load when its file cannot be fetched', async () => {
  vi.stubGlobal('fetch', async () => { throw new TypeError('Failed to fetch'); });
  await expect(inspectAudio(new File([wav(1)], 'a.wav'), signal)).rejects.toMatchObject({ name: 'PartNotLoaded' });
});

test('says the reader did not load when its worker script cannot start', async () => {
  vi.stubGlobal('Worker', class {
    onerror?: () => void;
    terminate = terminated;
    postMessage() { queueMicrotask(() => this.onerror?.()); }
  });
  await expect(inspectAudio(new File([wav(1)], 'a.wav'), signal)).rejects.toMatchObject({ name: 'PartNotLoaded' });
});
