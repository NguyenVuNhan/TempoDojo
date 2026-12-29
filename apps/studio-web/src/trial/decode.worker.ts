import wasmUrl from './codec/decoder.wasm?url';
import {
  createBlobAudioSource,
  type AudioIndex,
  type AudioInfo,
  type DecoderMemoryStats,
} from './types';
import { WasmAudioCodec, type OpenSource, type WasmDecoderSession } from './wasm-codec';

type InspectRequest = {
  id: number;
  type: 'inspect';
  file: Blob;
};

type OpenRequest = {
  id: number;
  type: 'open';
  file: Blob;
  index: AudioIndex;
  info: AudioInfo;
};

type ReadPieceRequest = {
  id: number;
  type: 'readPiece';
  pieceIndex: number;
  generation: number;
};

type DecodeRangeRequest = {
  id: number;
  type: 'decodeRange';
  startFrame: number;
  frameCount: number;
  forceSeek: boolean;
};

type CancelRequest = {
  id: number;
  type: 'cancel';
  generation: number;
};

type MemoryRequest = {
  id: number;
  type: 'memory';
  resetPeak?: boolean;
};

type CloseRequest = {
  id: number;
  type: 'close';
};

export type WorkerRequest =
  | InspectRequest
  | OpenRequest
  | ReadPieceRequest
  | DecodeRangeRequest
  | CancelRequest
  | MemoryRequest
  | CloseRequest;

export type WorkerResponse =
  | { id: number; ok: true; kind: 'inspect'; info: AudioInfo; index: AudioIndex; probeMs: number; memory: DecoderMemoryStats }
  | { id: number; ok: true; kind: 'open'; info: AudioInfo; memory: DecoderMemoryStats }
  | { id: number; ok: true; kind: 'pcm'; pcm: Int16Array; memory: DecoderMemoryStats }
  | { id: number; ok: true; kind: 'cancelled'; memory: DecoderMemoryStats }
  | { id: number; ok: true; kind: 'memory'; memory: DecoderMemoryStats }
  | { id: number; ok: true; kind: 'ok'; memory: DecoderMemoryStats }
  | { id: number; ok: false; error: string; code: number };

let codecPromise: Promise<WasmAudioCodec> | null = null;
let activeSession: WasmDecoderSession | null = null;
let currentGeneration = 0;

async function getCodec(): Promise<WasmAudioCodec> {
  if (!codecPromise) {
    codecPromise = (async () => {
      const response = await fetch(wasmUrl);
      if (!response.ok) throw new Error(`Failed to load decoder.wasm (${response.status}).`);
      const bytes = await response.arrayBuffer();
      return WasmAudioCodec.create(bytes);
    })();
  }
  return codecPromise;
}

function makeBlobOpenSource(file: Blob): OpenSource {
  const source = createBlobAudioSource(file);
  const ReaderSyncCtor = (globalThis as { FileReaderSync?: new () => { readAsArrayBuffer(blob: Blob): ArrayBuffer } })
    .FileReaderSync;
  if (!ReaderSyncCtor) {
    return { source };
  }
  const reader = new ReaderSyncCtor();
  return {
    source,
    syncRead: (offset: number, length: number): Uint8Array => {
      const end = Math.min(file.size, offset + length);
      if (offset >= end) return new Uint8Array(0);
      return new Uint8Array(reader.readAsArrayBuffer(file.slice(offset, end)));
    },
  };
}

function reply(msg: WorkerResponse, transfer: Transferable[] = []): void {
  (globalThis as unknown as Worker).postMessage(msg, transfer);
}

(globalThis as unknown as Worker).onmessage = (event: MessageEvent<WorkerRequest>) => {
  void handleMessage(event.data);
};

async function handleMessage(msg: WorkerRequest): Promise<void> {
  try {
    const codec = await getCodec();
    switch (msg.type) {
      case 'inspect': {
        const started = performance.now();
        const { info, index, memory } = await codec.inspect(makeBlobOpenSource(msg.file));
        const probeMs = performance.now() - started;
        reply({ id: msg.id, ok: true, kind: 'inspect', info, index, probeMs, memory });
        break;
      }
      case 'open': {
        activeSession?.close();
        activeSession = null;
        currentGeneration++;
        activeSession = await codec.open(makeBlobOpenSource(msg.file), msg.index, msg.info);
        reply({ id: msg.id, ok: true, kind: 'open', info: activeSession.info, memory: codec.memoryStats() });
        break;
      }
      case 'cancel': {
        if (msg.generation > currentGeneration) currentGeneration = msg.generation;
        reply({ id: msg.id, ok: true, kind: 'ok', memory: codec.memoryStats() });
        break;
      }
      case 'readPiece': {
        if (msg.generation < currentGeneration) {
          reply({ id: msg.id, ok: true, kind: 'cancelled', memory: codec.memoryStats() });
          break;
        }
        if (!activeSession) throw new Error('No audio file is open in the decoder.');
        const pcm = await activeSession.readPiece(msg.pieceIndex);
        if (msg.generation < currentGeneration) {
          reply({ id: msg.id, ok: true, kind: 'cancelled', memory: codec.memoryStats() });
          break;
        }
        reply({ id: msg.id, ok: true, kind: 'pcm', pcm, memory: codec.memoryStats() }, [pcm.buffer]);
        break;
      }
      case 'decodeRange': {
        if (!activeSession) throw new Error('No audio file is open in the decoder.');
        const pcm = await activeSession.decodeRange(msg.startFrame, msg.frameCount, msg.forceSeek);
        reply({ id: msg.id, ok: true, kind: 'pcm', pcm, memory: codec.memoryStats() }, [pcm.buffer]);
        break;
      }
      case 'memory': {
        if (msg.resetPeak) codec.resetPeakStats();
        reply({ id: msg.id, ok: true, kind: 'memory', memory: codec.memoryStats() });
        break;
      }
      case 'close': {
        activeSession?.close();
        activeSession = null;
        reply({ id: msg.id, ok: true, kind: 'ok', memory: codec.memoryStats() });
        break;
      }
    }
  } catch (error) {
    const err = error as { message?: string; code?: number };
    reply({
      id: msg.id,
      ok: false,
      error: err?.message ?? String(error),
      code: typeof err?.code === 'number' ? err.code : 0,
    });
  }
}
