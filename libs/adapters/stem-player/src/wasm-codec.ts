import type { AudioIndex, AudioInfo } from '@tempodojo/core-songlab';
import type { AudioSource } from './local-decoder';
import { SAMPLE_RATE } from './types';

const WINDOW = 128 * 1024;
const MAX_POINTS = 4096;
// Even 192 kHz, 32-bit stereo fits in four windows including the sinc overlap.
const WAV_BATCH = Math.floor(SAMPLE_RATE / 8);
export const UNREADABLE = 'We couldn’t read this recording. Try an MP3 or a PCM WAV.';
/** What the worker answers when its own files cannot be fetched. */
export const NOT_LOADED = 'part-not-loaded';

interface Codec {
  memory: WebAssembly.Memory;
  _initialize(): void;
  codec_alloc(bytes: number): number;
  codec_last_error(): number;
  codec_open(handle: number, size: number, hint: number): number;
  codec_index_begin(dec: number, max: number): number;
  codec_index_step(dec: number): number;
  codec_bind_index(dec: number, count: number, points: number, frames: number): number;
  codec_info_format(dec: number): number;
  codec_info_sample_rate(dec: number): number;
  codec_info_delay(dec: number): number;
  codec_info_padding(dec: number): number;
  codec_info_src_frames(dec: number): number;
  codec_info_out_frames(dec: number): number;
  codec_export_seek_points(dec: number, dest: number): void;
  codec_decode_range(dec: number, start: number, count: number, dest: number, seek: number): number;
}

// One instance and one file per worker. The synchronous dr_libs callback reports
// a cache miss to the resumable indexer or the current, retryable PCM batch.
export async function openCodec(bytes: Uint8Array<ArrayBuffer>, source: AudioSource,
  signal: AbortSignal, saved?: AudioIndex) {
  const windows = new Map<number, Uint8Array>();
  let miss = 0;
  function io_read(_handle: number, offset: number, ptr: number, length: number) {
    if (offset >= source.size) return 0;
    const start = offset - offset % WINDOW;
    const data = windows.get(start);
    if (!data) {
      miss = start;
      return 0xfffffffe;
    }
    windows.delete(start);
    windows.set(start, data);
    const part = data.subarray(offset - start, offset - start + length);
    new Uint8Array(api.memory.buffer, ptr, part.length).set(part);
    return part.length;
  }

  async function fill(abort: AbortSignal) {
    abort.throwIfAborted();
    const length = Math.min(WINDOW, source.size - miss);
    if (windows.size === 4) {
      const oldest = windows.keys().next();
      if (!oldest.done) windows.delete(oldest.value);
    }
    const data = await source.read(miss, length, abort);
    abort.throwIfAborted();
    if (data.length !== length) throw new Error(UNREADABLE);
    windows.set(miss, data);
  }

  const { instance } = await WebAssembly.instantiate(bytes, { env: { io_read } });
  const api = instance.exports as unknown as Codec;
  api._initialize();
  await fill(signal);
  const head = windows.get(0);
  if (!head || head.length < 16) throw new Error(UNREADABLE);
  const header = new DataView(head.buffer, head.byteOffset, head.length);
  if (header.getUint32(0) === 0x52494646) {
    const size = header.getUint32(4, true);
    // A recorder that never finished its header leaves 0 or FFFFFFFF there.
    // Some writers count the whole file, 8 bytes too many. Anything larger is a cut file.
    if (size === 0 || size === 0xffffffff) readToEnd(head);
    else if (size > source.size) throw new Error(UNREADABLE);
  }
  // An empty sound size in an unfinished header means "to the end of the file",
  // which dr_wav understands as FFFFFFFF. Only the private window is changed.
  function readToEnd(first: Uint8Array) {
    const repaired = new Uint8Array(first);
    const view = new DataView(repaired.buffer);
    for (let pos = 12; pos + 8 <= repaired.length;) {
      const size = view.getUint32(pos + 4, true);
      if (view.getUint32(pos) === 0x64617461) {
        if (size === 0) view.setUint32(pos + 4, 0xffffffff, true);
        break;
      }
      pos += 8 + size + size % 2;
    }
    windows.set(0, repaired);
  }
  // A bogus ID3 length can make dr_mp3 seek beyond EOF before looking
  // for MPEG sync. Ignore the signature only in this private read window.
  if (head[0] === 73 && head[1] === 68 && head[2] === 51) {
    const length = head.subarray(6, 10).reduce((n, b) => n * 128 + (b & 127), 0);
    if (length + 10 >= source.size || head.subarray(6, 10).some(b => b >= 128)) {
      const repaired = new Uint8Array(head);
      repaired[0] = 0;
      windows.set(0, repaired);
    }
  }
  let dec = 0;
  for (let retry = 0; retry < 16; retry++) {
    dec = api.codec_open(1, source.size, 0);
    if (dec) break;
    if (api.codec_last_error() !== 9) throw new Error(UNREADABLE);
    await fill(signal);
  }
  if (!dec) throw new Error(UNREADABLE);
  const format: AudioInfo['format'] = api.codec_info_format(dec) === 2 ? 'wav' : 'mp3';
  const rate = api.codec_info_sample_rate(dec);
  const delay = api.codec_info_delay(dec);
  const padding = api.codec_info_padding(dec);
  const index: AudioIndex = saved ?? { version: 1, rate, delay, padding, points: [] };
  if (index.version !== 1 || index.rate !== rate || index.delay !== delay || index.padding !== padding) {
    throw new Error(UNREADABLE);
  }
  // Reuse the same scratch space for seek table exchange and PCM.
  const batchSize = format === 'mp3' ? SAMPLE_RATE : WAV_BATCH;
  const ptr = api.codec_alloc(Math.max(MAX_POINTS * 32, batchSize * 4));
  if (!ptr) throw new Error(UNREADABLE);
  if (format === 'mp3' && saved) {
    const count = saved.points.length - 1;
    const end = saved.points[count];
    if (!end || count > MAX_POINTS || end[0] !== source.size) throw new Error(UNREADABLE);
    const total = end[1] - delay - padding;
    if (!Number.isSafeInteger(total) || total <= 0) throw new Error(UNREADABLE);
    const table = new Float64Array(api.memory.buffer, ptr, count * 4);
    for (let i = 0; i < count; i++) table.set(saved.points[i], i * 4);
    if (api.codec_bind_index(dec, count, ptr, total) < 0) throw new Error(UNREADABLE);
  } else if (format === 'mp3') {
    if (api.codec_index_begin(dec, MAX_POINTS) < 0) throw new Error(UNREADABLE);
    let count: number;
    while ((count = api.codec_index_step(dec)) === -2) await fill(signal);
    if (count < 0) throw new Error(UNREADABLE);
    api.codec_export_seek_points(dec, ptr);
    const table = new Float64Array(api.memory.buffer, ptr, count * 4);
    for (let i = 0; i < table.length; i += 4) {
      index.points.push([table[i], table[i + 1], table[i + 2], table[i + 3]]);
    }
    // The EOF checkpoint records absolute source length even without Xing.
    // It is never a seek target. Binding uses the playable length exactly once.
    index.points.push([source.size, api.codec_info_src_frames(dec) + delay + padding, 0, 0]);
  }
  const frames = api.codec_info_out_frames(dec);
  if (api.codec_info_src_frames(dec) > rate * 10800) {
    throw new Error('Choose a recording of three hours or less. This recording is ' +
      Math.ceil(frames / SAMPLE_RATE / 60) + ' minutes long.');
  }

  async function range(start: number, length: number, seek: boolean, abort: AbortSignal) {
    const count = Math.min(length, Math.max(0, frames - start));
    const pcm = new Int16Array(count * 2);
    for (let done = 0; done < count;) {
      const batch = Math.min(batchSize, count - done);
      for (let retry = 0; ; retry++) {
        abort.throwIfAborted();
        const force = (done === 0 && seek) || retry > 0;
        const got = api.codec_decode_range(dec, start + done, batch, ptr, Number(force));
        if (got === batch) break;
        if (got !== -2 || retry >= 64) throw new Error(UNREADABLE);
        await fill(abort);
      }
      pcm.set(new Int16Array(api.memory.buffer, ptr, batch * 2), done * 2);
      done += batch;
    }
    return pcm;
  }
  return { index, format, frames, range };
}
