import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { PIECE_FRAMES, SAMPLE_RATE, type FrameLoop } from '@tempodojo/stem-player';
import { compareSeekSamples, detectClickOnsets, estimateCarrierHz, evaluateClickGrid } from './analysis';
import { LocalPieceLoader } from './local-loader';
import { buildToneWavBytes } from './synth';
import { AudioDecodeError, type AudioSource } from './types';
import { WasmAudioCodec } from './wasm-codec';

const WASM_PATH = path.resolve(import.meta.dirname, 'codec/decoder.wasm');
const FIXTURES_DIR = path.resolve(import.meta.dirname, '__fixtures__');

function memorySource(bytes: Uint8Array): AudioSource {
  return {
    size: bytes.byteLength,
    async read(offset: number, length: number, signal: AbortSignal): Promise<Uint8Array> {
      if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
      const end = Math.min(bytes.byteLength, offset + length);
      return bytes.slice(offset, end);
    },
  };
}

async function createCodec(): Promise<WasmAudioCodec> {
  const bytes = fs.readFileSync(WASM_PATH);
  return WasmAudioCodec.create(bytes);
}

describe('WasmAudioCodec seek accuracy across formats', () => {
  const mp3Cases = [
    { name: 'CBR 44.1 kHz MP3', file: 'cbr-44k1.mp3', expectedKind: 'cbr', expectedRate: 44100, expectedCh: 2 },
    { name: 'VBR with Xing MP3', file: 'vbr-xing.mp3', expectedKind: 'vbr-xing', expectedRate: 44100, expectedCh: 2 },
    { name: 'VBR without Xing MP3', file: 'vbr-noxing.mp3', expectedKind: 'vbr-no-xing', expectedRate: 44100, expectedCh: 2 },
    { name: 'Mono 44.1 kHz MP3', file: 'mono-44k1.mp3', expectedKind: 'vbr-xing', expectedRate: 44100, expectedCh: 1 },
    { name: 'Stereo 48 kHz MP3', file: 'stereo-48k.mp3', expectedKind: 'vbr-xing', expectedRate: 48000, expectedCh: 2 },
  ] as const;

  for (const tc of mp3Cases) {
    test(`seeking gives the same frames as decoding from the start (${tc.name})`, async () => {
      const codec = await createCodec();
      const raw = new Uint8Array(fs.readFileSync(path.join(FIXTURES_DIR, tc.file)));
      const src = { source: memorySource(raw) };

      const probed = await codec.inspect(src);
      expect(probed.info.format).toBe('mp3');
      expect(probed.info.sampleRate).toBe(tc.expectedRate);
      expect(probed.info.channels).toBe(tc.expectedCh);
      expect(probed.info.bitrateKind).toBe(tc.expectedKind);
      expect(probed.info.frames).toBeGreaterThan(SAMPLE_RATE * 2);

      // Decode the entire short fixture sequentially from frame 0 as the ground-truth reference.
      const seqSession = await codec.open(src, probed.index, probed.info);
      const sequential = await seqSession.decodeRange(0, probed.info.frames, false);
      seqSession.close();

      // Open a fresh indexed session and seek randomly including edges and last second.
      const seekSession = await codec.open(src, probed.index, probed.info);
      const total = probed.info.frames;
      const targets = [
        0,
        123,
        1152,
        12345,
        Math.floor(total * 0.25),
        Math.floor(total * 0.5),
        Math.floor(total * 0.75),
        Math.max(0, total - SAMPLE_RATE),
        Math.max(0, total - 1500),
      ];

      for (const target of targets) {
        const win = Math.min(1024, total - target);
        const sought = await seekSession.decodeRange(target, win, true);
        const cmp = compareSeekSamples(sought, sequential, target, 16);
        expect(cmp.lagFrames).toBe(0);
        // MP3 bit-reservoir / floating rounding should be exact or within 1-2 LSB.
        expect(cmp.exactMaxDiff).toBeLessThanOrEqual(2);
      }

      // Mono must be duplicated to stereo (L === R).
      if (tc.expectedCh === 1) {
        for (let i = 0; i < 500; i++) {
          expect(sequential[i * 2]).toBe(sequential[i * 2 + 1]);
        }
      }

      seekSession.close();
      codec.dispose();
    });
  }

  const wavCases = [
    { name: 'WAV 44.1 kHz stereo', sampleRate: 44100, channels: 2 as const },
    { name: 'WAV 44.1 kHz mono', sampleRate: 44100, channels: 1 as const },
    { name: 'WAV 48 kHz stereo', sampleRate: 48000, channels: 2 as const },
  ];

  for (const tc of wavCases) {
    test(`seeking gives the same frames as decoding from the start (${tc.name})`, async () => {
      const codec = await createCodec();
      const raw = buildToneWavBytes({
        sampleRate: tc.sampleRate,
        channels: tc.channels,
        seconds: 2.5,
        carrierHz: 440,
        includeBeatMarkers: true,
      });
      const src = { source: memorySource(raw) };
      const probed = await codec.inspect(src);
      expect(probed.info.format).toBe('wav');
      expect(probed.info.bitrateKind).toBe('pcm');
      expect(probed.info.sampleRate).toBe(tc.sampleRate);
      expect(probed.info.channels).toBe(tc.channels);

      const seqSession = await codec.open(src, probed.index, probed.info);
      const sequential = await seqSession.decodeRange(0, probed.info.frames, false);
      seqSession.close();

      const seekSession = await codec.open(src, probed.index, probed.info);
      const total = probed.info.frames;
      const targets = [0, 7, 1000, Math.floor(total * 0.33), Math.floor(total * 0.67), total - 1024];
      for (const target of targets) {
        const sought = await seekSession.decodeRange(target, 1024, true);
        const cmp = compareSeekSamples(sought, sequential, target, 16);
        expect(cmp.lagFrames).toBe(0);
        expect(cmp.exactMaxDiff).toBe(0);
      }

      seekSession.close();
      codec.dispose();
    });
  }
});

describe('WasmAudioCodec error handling and format detection', () => {
  test('broken file gives a plain message', async () => {
    const codec = await createCodec();
    const garbage = new Uint8Array(32768);
    for (let i = 0; i < garbage.length; i++) garbage[i] = (i * 73 + 19) & 0xff;
    await expect(codec.inspect({ source: memorySource(garbage) })).rejects.toThrow(AudioDecodeError);
    await expect(codec.inspect({ source: memorySource(garbage) })).rejects.toThrow(/MP3 or WAV/i);

    const text = new TextEncoder().encode('This is plain text, not an audio file.');
    await expect(codec.inspect({ source: memorySource(text) })).rejects.toThrow(AudioDecodeError);
    codec.dispose();
  });

  test('detects WAV by header even when filename ending is wrong', async () => {
    const codec = await createCodec();
    const wavBytes = buildToneWavBytes({ sampleRate: 44100, channels: 2, seconds: 1.0 });
    const probed = await codec.inspect({ source: memorySource(wavBytes) });
    expect(probed.info.format).toBe('wav');
    expect(probed.info.frames).toBe(44100);
    codec.dispose();
  });
});

describe('LocalPieceLoader piece limit and loop over a piece border', () => {
  test('never keeps more than 8 pieces across seeks and loops', async () => {
    const totalFrames = 60 * PIECE_FRAMES; // 5 minutes
    const delivered = new Set<number>();
    const loader = new LocalPieceLoader(
      totalFrames,
      async (pieceIndex) => {
        const frames = Math.min(PIECE_FRAMES, totalFrames - pieceIndex * PIECE_FRAMES);
        return new Int16Array(frames * 2);
      },
      {
        onPiece: (idx) => delivered.add(idx),
        onDrop: (idx) => delivered.delete(idx),
        onError: (err) => {
          throw err;
        },
      },
    );

    const loops: FrameLoop[] = [
      null,
      { a: PIECE_FRAMES - 10_000, b: PIECE_FRAMES + 10_000 },
      { a: 25 * PIECE_FRAMES - 5_000, b: 30 * PIECE_FRAMES + 5_000 },
      { a: 58 * PIECE_FRAMES, b: totalFrames },
    ];

    for (let i = 0; i < 100; i++) {
      const piece = (i * 13) % 60;
      const reading = piece * PIECE_FRAMES + ((i * 7919) % PIECE_FRAMES);
      const loop = loops[i % loops.length];
      loader.update(reading, loop);
      // Let microtasks flush so pieces finish loading
      await new Promise((r) => setTimeout(r, 0));
      expect(delivered.size).toBeLessThanOrEqual(8);
      expect(loader.stats().residentPieces).toBeLessThanOrEqual(8);
    }

    expect(loader.stats().peakResidentPieces).toBeLessThanOrEqual(8);
    expect(loader.stats().piecesDropped).toBeGreaterThan(0);
    loader.dispose();
  });

  test('loads and plays seamlessly across a piece border loop with real WASM pieces', async () => {
    const codec = await createCodec();
    // 6.5 s WAV crosses the 5.0 s (PIECE_FRAMES = 220,500) piece boundary.
    const raw = buildToneWavBytes({ sampleRate: 44100, channels: 2, seconds: 6.5, carrierHz: 440 });
    const src = { source: memorySource(raw) };
    const probed = await codec.inspect(src);
    const session = await codec.open(src, probed.index, probed.info);

    const pieces = new Map<number, Int16Array[]>();
    const loader = new LocalPieceLoader(
      probed.info.frames,
      (idx, signal) => session.readPiece(idx, signal),
      {
        onPiece: (idx, parts) => pieces.set(idx, parts),
        onDrop: (idx) => pieces.delete(idx),
        onError: (err) => {
          throw err;
        },
      },
    );

    const loop = { a: PIECE_FRAMES - 4410, b: PIECE_FRAMES + 4410 }; // 4.9 s -> 5.1 s across piece 0/1 border
    loader.update(loop.a, loop);

    // Wait until both piece 0 and piece 1 are loaded
    for (let t = 0; t < 50 && (!pieces.has(0) || !pieces.has(1)); t++) {
      await new Promise((r) => setTimeout(r, 5));
    }
    expect(pieces.has(0)).toBe(true);
    expect(pieces.has(1)).toBe(true);
    const p0Parts = pieces.get(0);
    const p1Parts = pieces.get(1);
    expect(p0Parts).toBeDefined();
    expect(p1Parts).toBeDefined();
    const p0 = (p0Parts ?? [])[0];
    const p1 = (p1Parts ?? [])[0];
    expect(p0.length).toBe(PIECE_FRAMES * 2);
    expect(p1.length).toBe((probed.info.frames - PIECE_FRAMES) * 2);

    // Verify seamless 440 Hz waveform continuity right across frame PIECE_FRAMES - 1 -> PIECE_FRAMES
    const combined = new Float32Array(44100);
    for (let i = 0; i < 22050; i++) {
      combined[i] = p0[(PIECE_FRAMES - 22050 + i) * 2] / 32768;
      combined[22050 + i] = p1[i * 2] / 32768;
    }
    const hz = estimateCarrierHz(combined, SAMPLE_RATE, 440);
    expect(Math.abs(hz - 440)).toBeLessThan(0.5);

    loader.dispose();
    session.close();
    codec.dispose();
  });
});

describe('analysis DSP helpers', () => {
  test('estimates 440 Hz carrier accurately and detects 120 BPM clicks cleanly', () => {
    const n = SAMPLE_RATE * 3;
    const buf = new Float32Array(n);
    const period = SAMPLE_RATE / 2; // 0.5 s = 120 BPM
    const clickLen = Math.round(SAMPLE_RATE * 0.04);
    for (let i = 0; i < n; i++) {
      buf[i] = 0.25 * Math.sin((2 * Math.PI * 440 * i) / SAMPLE_RATE);
    }
    // Add ClickTrack-style cosine clicks every 0.5 s starting at 0.25 s
    for (let start = Math.round(SAMPLE_RATE * 0.25); start < n - clickLen; start += period) {
      for (let t = 0; t < clickLen; t++) {
        buf[start + t] += Math.cos((2 * Math.PI * 1760 * t) / SAMPLE_RATE) * Math.exp((-90 * t) / SAMPLE_RATE) * 0.5;
      }
    }

    const hz = estimateCarrierHz(buf.subarray(0, SAMPLE_RATE), SAMPLE_RATE, 440);
    expect(Math.abs(hz - 440)).toBeLessThan(0.5);

    const onsets = detectClickOnsets(buf, SAMPLE_RATE);
    const grid = evaluateClickGrid(onsets, period, SAMPLE_RATE, n);
    expect(grid.missed).toBe(0);
    expect(grid.doubled).toBe(0);
    expect(grid.maxErrorMs).toBeLessThan(1.0);
  });
});
