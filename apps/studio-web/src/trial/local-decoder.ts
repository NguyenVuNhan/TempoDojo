import {
  AudioDecodeError,
  type AudioIndex,
  type AudioInfo,
  type DecoderMemoryStats,
  type ProbedAudio,
} from './types';
import type { WorkerRequest, WorkerResponse } from './decode.worker';
import DecodeWorker from './decode.worker?worker';

type WorkerRequestBody = WorkerRequest extends infer T
  ? T extends WorkerRequest
    ? Omit<T, 'id'>
    : never
  : never;

type PendingCall = {
  resolve: (value: WorkerResponse) => void;
  reject: (reason: unknown) => void;
};

export type LocalDecoderHandle = {
  readonly info: AudioInfo;
  readonly index: AudioIndex;
  readPiece(pieceIndex: number, signal?: AbortSignal): Promise<Int16Array>;
  decodeRange(startFrame: number, frameCount: number, forceSeek: boolean): Promise<Int16Array>;
  cancelPending(): void;
  memoryStats(resetPeak?: boolean): Promise<DecoderMemoryStats>;
  lastMemoryStats(): DecoderMemoryStats;
  close(): Promise<void>;
};

const ZERO_MEM: DecoderMemoryStats = {
  wasmMemoryBytes: 0,
  wasmLiveAllocBytes: 0,
  wasmPeakAllocBytes: 0,
  readWindowBytes: 0,
  peakReadWindowBytes: 0,
  readWindowCount: 0,
};

/** Manages one dedicated decoder worker and serializes requests with generation cancellation. */
export class WorkerDecoderClient {
  private readonly worker: Worker;
  private readonly pending = new Map<number, PendingCall>();
  private nextId = 1;
  private generation = 1;
  private lastMem: DecoderMemoryStats = ZERO_MEM;
  private terminated = false;

  constructor() {
    this.worker = new DecodeWorker();
    this.worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
      const msg = event.data;
      const call = this.pending.get(msg.id);
      if (!call) return;
      this.pending.delete(msg.id);
      if (msg.ok) {
        this.lastMem = msg.memory;
        call.resolve(msg);
      } else {
        call.reject(new AudioDecodeError(msg.error, msg.code));
      }
    };
    this.worker.onerror = (event: ErrorEvent) => {
      const err = new AudioDecodeError(event.message || 'Decoder worker crashed.');
      for (const call of this.pending.values()) call.reject(err);
      this.pending.clear();
    };
  }

  async inspect(file: Blob): Promise<ProbedAudio> {
    const res = await this.call({ type: 'inspect', file });
    if (!res.ok || res.kind !== 'inspect') throw new AudioDecodeError('Unexpected inspect reply.');
    return { info: res.info, index: res.index, probeMs: res.probeMs, memory: res.memory };
  }

  async open(file: Blob, index: AudioIndex, info: AudioInfo): Promise<LocalDecoderHandle> {
    const res = await this.call({ type: 'open', file, index, info });
    if (!res.ok || res.kind !== 'open') throw new AudioDecodeError('Unexpected open reply.');
    this.generation++;

    return {
      info: res.info,
      index,
      readPiece: async (pieceIndex: number, signal?: AbortSignal): Promise<Int16Array> => {
        if (signal?.aborted) throw signal.reason ?? new DOMException('Aborted', 'AbortError');
        const gen = this.generation;
        const onAbort = () => {
          this.generation++;
          void this.call({ type: 'cancel', generation: this.generation }).catch(() => undefined);
        };
        signal?.addEventListener('abort', onAbort, { once: true });
        try {
          const reply = await this.call({ type: 'readPiece', pieceIndex, generation: gen });
          if (signal?.aborted || (reply.ok && reply.kind === 'cancelled')) {
            throw new DOMException('Aborted', 'AbortError');
          }
          if (!reply.ok || reply.kind !== 'pcm') throw new AudioDecodeError('Unexpected piece reply.');
          return reply.pcm;
        } finally {
          signal?.removeEventListener('abort', onAbort);
        }
      },
      decodeRange: async (startFrame: number, frameCount: number, forceSeek: boolean): Promise<Int16Array> => {
        const reply = await this.call({ type: 'decodeRange', startFrame, frameCount, forceSeek });
        if (!reply.ok || reply.kind !== 'pcm') throw new AudioDecodeError('Unexpected range reply.');
        return reply.pcm;
      },
      cancelPending: () => {
        this.generation++;
        void this.call({ type: 'cancel', generation: this.generation }).catch(() => undefined);
      },
      memoryStats: async (resetPeak = false) => {
        const reply = await this.call({ type: 'memory', resetPeak });
        if (!reply.ok || reply.kind !== 'memory') return this.lastMem;
        return reply.memory;
      },
      lastMemoryStats: () => this.lastMem,
      close: async () => {
        if (this.terminated) return;
        await this.call({ type: 'close' }).catch(() => undefined);
      },
    };
  }

  async memoryStats(resetPeak = false): Promise<DecoderMemoryStats> {
    if (this.terminated) return this.lastMem;
    const reply = await this.call({ type: 'memory', resetPeak });
    if (!reply.ok || reply.kind !== 'memory') return this.lastMem;
    return reply.memory;
  }

  lastMemoryStats(): DecoderMemoryStats {
    return this.lastMem;
  }

  terminate(): void {
    if (this.terminated) return;
    this.terminated = true;
    const err = new DOMException('Decoder terminated', 'AbortError');
    for (const call of this.pending.values()) call.reject(err);
    this.pending.clear();
    this.worker.terminate();
  }

  private call(request: WorkerRequestBody): Promise<WorkerResponse> {
    if (this.terminated) {
      return Promise.reject(new AudioDecodeError('Decoder worker is terminated.'));
    }
    const id = this.nextId++;
    return new Promise<WorkerResponse>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.worker.postMessage({ ...request, id } as WorkerRequest);
    });
  }
}
