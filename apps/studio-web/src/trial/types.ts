export type AudioSource = {
  size: number;
  read(offset: number, length: number, signal: AbortSignal): Promise<Uint8Array>;
};

export type AudioFormat = 'mp3' | 'wav';

export type BitrateKind = 'pcm' | 'cbr' | 'vbr-xing' | 'vbr-no-xing';

export type AudioSeekPoint = [
  byte: number,
  frame: number,
  discardMp3Frames: number,
  discardPcmFrames: number,
];

export type AudioIndex = {
  version: 1;
  rate: number;
  delay: number;
  padding: number;
  points: AudioSeekPoint[];
};

export type AudioInfo = {
  format: AudioFormat;
  bitrateKind: BitrateKind;
  channels: number;
  sampleRate: number;
  srcFrames: number;
  frames: number;
  durationSec: number;
  sizeBytes: number;
};

export type ProbedAudio = {
  info: AudioInfo;
  index: AudioIndex;
  probeMs: number;
  memory: DecoderMemoryStats;
};

export type DecoderMemoryStats = {
  wasmMemoryBytes: number;
  wasmLiveAllocBytes: number;
  wasmPeakAllocBytes: number;
  readWindowBytes: number;
  peakReadWindowBytes: number;
  readWindowCount: number;
};

export type MemorySnapshot = DecoderMemoryStats & {
  residentPieces: number;
  peakResidentPieces: number;
  queuedPcmBytes: number;
  peakQueuedPcmBytes: number;
  totalCountedBytes: number;
  peakCountedBytes: number;
  jsHeapBytes: number | null;
};

export class AudioDecodeError extends Error {
  readonly code: number;
  constructor(message: string, code = 0) {
    super(message);
    this.name = 'AudioDecodeError';
    this.code = code;
  }
}

export function createBlobAudioSource(blob: Blob): AudioSource {
  return {
    size: blob.size,
    async read(offset: number, length: number, signal: AbortSignal): Promise<Uint8Array> {
      if (signal.aborted) throw signal.reason ?? new DOMException('Aborted', 'AbortError');
      const end = Math.min(blob.size, offset + length);
      if (offset >= end) return new Uint8Array(0);
      const buf = await blob.slice(offset, end).arrayBuffer();
      if (signal.aborted) throw signal.reason ?? new DOMException('Aborted', 'AbortError');
      return new Uint8Array(buf);
    },
  };
}
