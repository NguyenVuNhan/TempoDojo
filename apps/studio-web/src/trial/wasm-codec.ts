import { PIECE_FRAMES, SAMPLE_RATE } from '@tempodojo/stem-player';
import {
  AudioDecodeError,
  type AudioFormat,
  type AudioIndex,
  type AudioInfo,
  type AudioSeekPoint,
  type AudioSource,
  type BitrateKind,
  type DecoderMemoryStats,
} from './types';

const WINDOW_SIZE = 131072; // 128 KiB per read window
const MAX_WINDOWS = 4; // 512 KiB ceiling for encoded read windows
const SUB_SLICE_FRAMES = SAMPLE_RATE; // 1 second = 44,100 frames (176.4 KiB in WASM)
const MAX_INDEX_POINTS = 4096;
const NEED_DATA_SENTINEL = 0xfffffffe;
const IO_ERROR_SENTINEL = 0xffffffff;

const ERR_MESSAGES: Record<number, string> = {
  1: 'Invalid decoder arguments.',
  2: 'This audio format is not supported. Choose an MP3 or PCM WAV file.',
  3: 'Could not read this file as MP3 or WAV. It may be broken or the wrong file type.',
  4: 'This file contains no playable audio.',
  5: 'This file is longer than the 3-hour limit.',
  6: 'The decoder ran out of memory.',
  7: 'Could not read data from the file.',
  8: 'Could not seek inside this audio file.',
};

type WasmExports = {
  memory: WebAssembly.Memory;
  _initialize?: () => void;
  codec_alloc(bytes: number): number;
  codec_free(ptr: number): void;
  codec_live_alloc_bytes(): number;
  codec_peak_alloc_bytes(): number;
  codec_reset_peak_alloc(): void;
  codec_wasm_memory_bytes(): number;
  codec_last_error(): number;
  codec_need_offset(dec: number): number;
  codec_open(ioHandle: number, fileSize: number, formatHint: number): number;
  codec_close(dec: number): void;
  codec_index_begin(dec: number, maxPoints: number): number;
  codec_index_step(dec: number): number;
  codec_bind_index(
    dec: number,
    count: number,
    pointsPtr: number,
    totalSrcFrames: number,
    bitrateKind: number,
  ): number;
  codec_info_format(dec: number): number;
  codec_info_channels(dec: number): number;
  codec_info_sample_rate(dec: number): number;
  codec_info_bitrate_kind(dec: number): number;
  codec_info_delay(dec: number): number;
  codec_info_padding(dec: number): number;
  codec_info_src_frames(dec: number): number;
  codec_info_out_frames(dec: number): number;
  codec_info_seek_count(dec: number): number;
  codec_export_seek_points(dec: number, outPtr: number): void;
  codec_decode_range(
    dec: number,
    outStart: number,
    outCount: number,
    outS16Ptr: number,
    forceSeek: number,
  ): number;
};

type WindowEntry = {
  start: number;
  data: Uint8Array;
};

type SyncSliceReader = (offset: number, length: number) => Uint8Array;

export type OpenSource = {
  source: AudioSource;
  /** Optional synchronous fast-path (e.g. FileReaderSync inside a dedicated Web Worker). */
  syncRead?: SyncSliceReader;
};

type IoChannel = {
  source: AudioSource;
  syncRead?: SyncSliceReader;
  windows: WindowEntry[];
  lastMissOffset: number | null;
};

function decodeFormat(code: number): AudioFormat {
  return code === 2 ? 'wav' : 'mp3';
}

function decodeBitrateKind(code: number): BitrateKind {
  switch (code) {
    case 0:
      return 'pcm';
    case 2:
      return 'vbr-xing';
    case 3:
      return 'vbr-no-xing';
    default:
      return 'cbr';
  }
}

function encodeBitrateKind(kind: BitrateKind): number {
  switch (kind) {
    case 'pcm':
      return 0;
    case 'vbr-xing':
      return 2;
    case 'vbr-no-xing':
      return 3;
    default:
      return 1;
  }
}

function checkAbort(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw signal.reason ?? new DOMException('Aborted', 'AbortError');
  }
}

export class WasmAudioCodec {
  private readonly exports: WasmExports;
  private readonly channels = new Map<number, IoChannel>();
  private nextHandle = 1;
  private outBufPtr = 0;
  private peakReadWindowBytes = 0;

  private constructor(exports: WasmExports) {
    this.exports = exports;
    this.exports._initialize?.();
    this.outBufPtr = this.exports.codec_alloc(SUB_SLICE_FRAMES * 4);
    if (!this.outBufPtr) {
      throw new AudioDecodeError('Could not allocate decoder output buffer.', 6);
    }
  }

  static async create(wasmBytes: BufferSource | WebAssembly.Module): Promise<WasmAudioCodec> {
    let instanceRef: WasmAudioCodec | null = null;
    const imports = {
      env: {
        io_read: (handle: number, offset: number, dstPtr: number, len: number): number => {
          if (!instanceRef) return IO_ERROR_SENTINEL;
          return instanceRef.handleIoRead(handle, offset, dstPtr, len);
        },
      },
    };
    const instantiated =
      wasmBytes instanceof WebAssembly.Module
        ? await WebAssembly.instantiate(wasmBytes, imports)
        : (await WebAssembly.instantiate(wasmBytes, imports)).instance;
    const codec = new WasmAudioCodec(instantiated.exports as unknown as WasmExports);
    instanceRef = codec;
    return codec;
  }

  memoryStats(): DecoderMemoryStats {
    let readWindowBytes = 0;
    let readWindowCount = 0;
    for (const ch of this.channels.values()) {
      readWindowCount += ch.windows.length;
      for (const w of ch.windows) readWindowBytes += w.data.byteLength;
    }
    if (readWindowBytes > this.peakReadWindowBytes) {
      this.peakReadWindowBytes = readWindowBytes;
    }
    return {
      wasmMemoryBytes: this.exports.codec_wasm_memory_bytes(),
      wasmLiveAllocBytes: this.exports.codec_live_alloc_bytes(),
      wasmPeakAllocBytes: this.exports.codec_peak_alloc_bytes(),
      readWindowBytes,
      peakReadWindowBytes: this.peakReadWindowBytes,
      readWindowCount,
    };
  }

  resetPeakStats(): void {
    this.exports.codec_reset_peak_alloc();
    let current = 0;
    for (const ch of this.channels.values()) {
      for (const w of ch.windows) current += w.data.byteLength;
    }
    this.peakReadWindowBytes = current;
  }

  async inspect(
    openSource: OpenSource,
    signal?: AbortSignal,
  ): Promise<{ info: AudioInfo; index: AudioIndex; memory: DecoderMemoryStats }> {
    checkAbort(signal);
    const session = await this.openSession(openSource, null, null, signal);
    try {
      return {
        info: session.info,
        index: session.index,
        memory: this.memoryStats(),
      };
    } finally {
      session.close();
    }
  }

  async open(
    openSource: OpenSource,
    existingIndex: AudioIndex | null,
    existingInfo: AudioInfo | null,
    signal?: AbortSignal,
  ): Promise<WasmDecoderSession> {
    return this.openSession(openSource, existingIndex, existingInfo, signal);
  }

  dispose(): void {
    if (this.outBufPtr) {
      this.exports.codec_free(this.outBufPtr);
      this.outBufPtr = 0;
    }
    this.channels.clear();
  }

  private async openSession(
    openSource: OpenSource,
    existingIndex: AudioIndex | null,
    existingInfo: AudioInfo | null,
    signal?: AbortSignal,
  ): Promise<WasmDecoderSession> {
    checkAbort(signal);
    const ioHandle = this.nextHandle++;
    const channel: IoChannel = {
      source: openSource.source,
      syncRead: openSource.syncRead,
      windows: [],
      lastMissOffset: null,
    };
    this.channels.set(ioHandle, channel);

    const formatHint = existingInfo ? (existingInfo.format === 'wav' ? 2 : 1) : 0;
    let decPtr = 0;

    try {
      // Prefetch header window for async sources so codec_open succeeds in 1 call.
      if (!channel.syncRead && openSource.source.size > 0) {
        await this.fetchWindow(channel, 0, signal);
      }

      for (let attempt = 0; attempt < 16; attempt++) {
        checkAbort(signal);
        channel.lastMissOffset = null;
        decPtr = this.exports.codec_open(ioHandle, openSource.source.size, formatHint);
        if (decPtr !== 0) break;
        const err = this.exports.codec_last_error();
        if (err === 9 && channel.lastMissOffset !== null) {
          await this.fetchWindow(channel, channel.lastMissOffset, signal);
          continue;
        }
        throw this.errorFromCode(err);
      }
      if (!decPtr) {
        throw this.errorFromCode(this.exports.codec_last_error());
      }

      let index: AudioIndex;
      if (existingIndex && existingInfo) {
        const count = existingIndex.points.length;
        let ptsPtr = 0;
        if (count > 0) {
          ptsPtr = this.exports.codec_alloc(count * 4 * 8);
          if (!ptsPtr) throw this.errorFromCode(6);
          const f64 = new Float64Array(this.exports.memory.buffer, ptsPtr, count * 4);
          for (let i = 0; i < count; i++) {
            const pt = existingIndex.points[i];
            f64[i * 4 + 0] = pt[0];
            f64[i * 4 + 1] = pt[1];
            f64[i * 4 + 2] = pt[2];
            f64[i * 4 + 3] = pt[3];
          }
        }
        try {
          const rc = this.exports.codec_bind_index(
            decPtr,
            count,
            ptsPtr,
            existingInfo.srcFrames,
            encodeBitrateKind(existingInfo.bitrateKind),
          );
          if (rc < 0) throw this.errorFromCode(this.exports.codec_last_error());
        } finally {
          if (ptsPtr) this.exports.codec_free(ptsPtr);
        }
        index = existingIndex;
      } else {
        const beginRc = this.exports.codec_index_begin(decPtr, MAX_INDEX_POINTS);
        if (beginRc < 0) throw this.errorFromCode(this.exports.codec_last_error());

        for (;;) {
          checkAbort(signal);
          channel.lastMissOffset = null;
          const stepRc = this.exports.codec_index_step(decPtr);
          if (stepRc >= 0) break;
          if (stepRc === -2) {
            const need = channel.lastMissOffset ?? this.exports.codec_need_offset(decPtr);
            await this.fetchWindow(channel, need, signal);
            continue;
          }
          throw this.errorFromCode(this.exports.codec_last_error());
        }

        const count = this.exports.codec_info_seek_count(decPtr);
        const points: AudioSeekPoint[] = [];
        if (count > 0) {
          const ptsPtr = this.exports.codec_alloc(count * 4 * 8);
          if (!ptsPtr) throw this.errorFromCode(6);
          try {
            this.exports.codec_export_seek_points(decPtr, ptsPtr);
            const f64 = new Float64Array(this.exports.memory.buffer, ptsPtr, count * 4);
            for (let i = 0; i < count; i++) {
              points.push([f64[i * 4 + 0], f64[i * 4 + 1], f64[i * 4 + 2], f64[i * 4 + 3]]);
            }
          } finally {
            this.exports.codec_free(ptsPtr);
          }
        }
        index = {
          version: 1,
          rate: this.exports.codec_info_sample_rate(decPtr),
          delay: this.exports.codec_info_delay(decPtr),
          padding: this.exports.codec_info_padding(decPtr),
          points,
        };
      }

      const frames = Math.floor(this.exports.codec_info_out_frames(decPtr));
      const info: AudioInfo = {
        format: decodeFormat(this.exports.codec_info_format(decPtr)),
        bitrateKind: decodeBitrateKind(this.exports.codec_info_bitrate_kind(decPtr)),
        channels: this.exports.codec_info_channels(decPtr),
        sampleRate: this.exports.codec_info_sample_rate(decPtr),
        srcFrames: Math.floor(this.exports.codec_info_src_frames(decPtr)),
        frames,
        durationSec: frames / SAMPLE_RATE,
        sizeBytes: openSource.source.size,
      };

      return new WasmDecoderSession(this, decPtr, ioHandle, info, index);
    } catch (error) {
      if (decPtr) this.exports.codec_close(decPtr);
      this.channels.delete(ioHandle);
      throw error;
    }
  }

  /** @internal */
  async decodeRangeInternal(
    decPtr: number,
    ioHandle: number,
    totalOutFrames: number,
    startFrame: number,
    frameCount: number,
    forceSeek: boolean,
    signal?: AbortSignal,
  ): Promise<Int16Array> {
    checkAbort(signal);
    const channel = this.channels.get(ioHandle);
    if (!channel) throw new AudioDecodeError('Decoder is closed.', 1);

    const start = Math.max(0, Math.floor(startFrame));
    const count = Math.max(0, Math.min(Math.floor(frameCount), totalOutFrames - start));
    const result = new Int16Array(count * 2);
    if (count === 0) return result;

    let done = 0;
    while (done < count) {
      checkAbort(signal);
      const batch = Math.min(SUB_SLICE_FRAMES, count - done);
      const sliceStart = start + done;
      const shouldForceSeek = done === 0 ? forceSeek : false;

      let got = -1;
      for (let retries = 0; retries < 64; retries++) {
        checkAbort(signal);
        channel.lastMissOffset = null;
        got = this.exports.codec_decode_range(
          decPtr,
          sliceStart,
          batch,
          this.outBufPtr,
          shouldForceSeek || retries > 0 ? 1 : 0,
        );
        if (got >= 0) break;
        if (got === -2) {
          const need = channel.lastMissOffset ?? this.exports.codec_need_offset(decPtr);
          await this.fetchWindow(channel, need, signal);
          continue;
        }
        throw this.errorFromCode(this.exports.codec_last_error());
      }
      if (got < 0) {
        throw this.errorFromCode(this.exports.codec_last_error());
      }

      const view = new Int16Array(this.exports.memory.buffer, this.outBufPtr, got * 2);
      result.set(view, done * 2);
      done += got;
      if (got < batch) break;
    }

    return result;
  }

  /** @internal */
  closeSessionInternal(decPtr: number, ioHandle: number): void {
    this.exports.codec_close(decPtr);
    this.channels.delete(ioHandle);
  }

  private handleIoRead(handle: number, offset: number, dstPtr: number, len: number): number {
    const ch = this.channels.get(handle);
    if (!ch) return IO_ERROR_SENTINEL;
    if (offset < 0 || offset >= ch.source.size || len === 0) return 0;

    // Look for a cached read window containing `offset`.
    let entry: WindowEntry | undefined;
    for (let i = ch.windows.length - 1; i >= 0; i--) {
      const w = ch.windows[i];
      if (offset >= w.start && offset < w.start + w.data.byteLength) {
        entry = w;
        // Move to MRU end.
        if (i !== ch.windows.length - 1) {
          ch.windows.splice(i, 1);
          ch.windows.push(w);
        }
        break;
      }
    }

    if (!entry) {
      if (ch.syncRead) {
        const aligned = Math.floor(offset / WINDOW_SIZE) * WINDOW_SIZE;
        const want = Math.min(WINDOW_SIZE, ch.source.size - aligned);
        try {
          const data = ch.syncRead(aligned, want);
          entry = { start: aligned, data };
          this.pushWindow(ch, entry);
        } catch {
          return IO_ERROR_SENTINEL;
        }
      } else {
        ch.lastMissOffset = offset;
        return NEED_DATA_SENTINEL;
      }
    }

    const inWin = offset - entry.start;
    const avail = entry.data.byteLength - inWin;
    if (avail <= 0) return 0;
    const toCopy = Math.min(len, avail);
    const mem = new Uint8Array(this.exports.memory.buffer, dstPtr, toCopy);
    mem.set(entry.data.subarray(inWin, inWin + toCopy));
    return toCopy;
  }

  private async fetchWindow(ch: IoChannel, offset: number, signal?: AbortSignal): Promise<void> {
    checkAbort(signal);
    const aligned = Math.max(0, Math.floor(offset / WINDOW_SIZE) * WINDOW_SIZE);
    if (aligned >= ch.source.size) return;
    const want = Math.min(WINDOW_SIZE, ch.source.size - aligned);
    const data = await ch.source.read(aligned, want, signal ?? new AbortController().signal);
    checkAbort(signal);
    this.pushWindow(ch, { start: aligned, data });
  }

  private pushWindow(ch: IoChannel, entry: WindowEntry): void {
    // Replace same-start window if present.
    const existing = ch.windows.findIndex((w) => w.start === entry.start);
    if (existing >= 0) ch.windows.splice(existing, 1);
    ch.windows.push(entry);
    while (ch.windows.length > MAX_WINDOWS) {
      ch.windows.shift();
    }
    let total = 0;
    for (const c of this.channels.values()) {
      for (const w of c.windows) total += w.data.byteLength;
    }
    if (total > this.peakReadWindowBytes) this.peakReadWindowBytes = total;
  }

  private errorFromCode(code: number): AudioDecodeError {
    return new AudioDecodeError(ERR_MESSAGES[code] ?? `Audio decode error (${code}).`, code);
  }
}

export class WasmDecoderSession {
  readonly info: AudioInfo;
  readonly index: AudioIndex;
  private readonly codec: WasmAudioCodec;
  private readonly decPtr: number;
  private readonly ioHandle: number;
  private closed = false;

  /** @internal */
  constructor(
    codec: WasmAudioCodec,
    decPtr: number,
    ioHandle: number,
    info: AudioInfo,
    index: AudioIndex,
  ) {
    this.codec = codec;
    this.decPtr = decPtr;
    this.ioHandle = ioHandle;
    this.info = info;
    this.index = index;
  }

  async readPiece(pieceIndex: number, signal?: AbortSignal): Promise<Int16Array> {
    if (this.closed) throw new AudioDecodeError('Decoder session is closed.', 1);
    const start = pieceIndex * PIECE_FRAMES;
    const frames = Math.min(PIECE_FRAMES, Math.max(0, this.info.frames - start));
    return this.codec.decodeRangeInternal(
      this.decPtr,
      this.ioHandle,
      this.info.frames,
      start,
      frames,
      true,
      signal,
    );
  }

  async decodeRange(
    startFrame: number,
    frameCount: number,
    forceSeek: boolean,
    signal?: AbortSignal,
  ): Promise<Int16Array> {
    if (this.closed) throw new AudioDecodeError('Decoder session is closed.', 1);
    return this.codec.decodeRangeInternal(
      this.decPtr,
      this.ioHandle,
      this.info.frames,
      startFrame,
      frameCount,
      forceSeek,
      signal,
    );
  }

  memoryStats(): DecoderMemoryStats {
    return this.codec.memoryStats();
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.codec.closeSessionInternal(this.decPtr, this.ioHandle);
  }
}
