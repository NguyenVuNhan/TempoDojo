import type { AudioIndex, AudioInfo } from '@tempodojo/core-songlab';
import type { Command, Probe, Reply } from './decode.worker';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { NOT_LOADED, UNREADABLE } from './wasm-codec';

export type AudioSource = {
  size: number;
  read(offset: number, length: number, signal: AbortSignal): Promise<Uint8Array>;
};
export type ProbedAudio = { info: AudioInfo; index: AudioIndex; title: string; cover?: Blob };
export type Reindex = (source: AudioSource, format: AudioInfo['format'], signal: AbortSignal) => Promise<AudioIndex>;

/** A file of the audio reader or player could not be fetched; the recording itself may be fine. */
export class PartNotLoaded extends Error {
  override name = 'PartNotLoaded';
}

type Job = {
  id: number;
  command: Command;
  controller: AbortController;
  resolve(value: Probe | Int16Array): void;
  reject(reason: unknown): void;
};

function client(source: AudioSource) {
  if (source.size > 300_000_000) {
    throw new Error('Choose a file of 300 MB or less. This file is ' + Math.ceil(source.size / 1e6) + ' MB.');
  }
  if (!Number.isSafeInteger(source.size) || source.size < 16) throw new Error(UNREADABLE);
  const worker = new Worker(new URL('./decode.worker.ts', import.meta.url), { type: 'module' });
  const jobs = new Map<number, Job>();
  let generation = 0;
  let active: Job | undefined;
  let closed = false;

  // dr_libs has a single cursor. Queue commands, never decoded pieces.
  function pump() {
    if (active || closed) return;
    active = jobs.values().next().value;
    if (active) worker.postMessage({ ...active.command, id: active.id });
  }

  function close(reason: Error = new DOMException('Closed', 'AbortError')) {
    if (closed) return;
    closed = true;
    worker.terminate();
    for (const job of jobs.values()) {
      job.controller.abort();
      job.reject(reason);
    }
    jobs.clear();
  }

  async function supply(job: Job, offset: number, length: number) {
    const { signal } = job.controller;
    try {
      const bytes = await source.read(offset, length, signal);
      if (signal.aborted || job !== active) return;
      // The source may return a view into a larger, shared storage block.
      if (bytes.length !== length) throw new Error(UNREADABLE);
      const data = new Uint8Array(bytes);
      worker.postMessage({ id: job.id, type: 'window', data }, [data.buffer]);
    } catch (error) {
      if (signal.aborted || job !== active) return;
      job.reject(error);
      worker.postMessage({ id: job.id, type: 'window' });
    }
  }

  // A worker whose script cannot be fetched fails before it has answered anything.
  let answered = false;
  worker.onerror = () => close(answered ? new DOMException(UNREADABLE) : new PartNotLoaded());
  worker.onmessage = ({ data }: MessageEvent<Reply>) => {
    answered = true;
    const job = active;
    if (!job || job.id !== data.id) return;
    if (data.type === 'window') {
      if (job.controller.signal.aborted) worker.postMessage({ id: job.id, type: 'window' });
      else void supply(job, data.offset, data.length);
      return;
    }
    if (data.type === 'failed') job.reject(data.message === NOT_LOADED ? new PartNotLoaded() : new Error(data.message));
    else job.resolve(data.type === 'ready' ? data.probe : data.pcm);
    jobs.delete(job.id);
    active = undefined;
    pump();
  };

  async function call(command: Command, signal: AbortSignal) {
    signal.throwIfAborted();
    if (closed) throw new DOMException('Closed', 'AbortError');
    const id = ++generation;
    function abort() {
      const job = jobs.get(id);
      if (!job) return;
      job.controller.abort();
      job.reject(new DOMException('Aborted', 'AbortError'));
      if (job === active) worker.postMessage({ id, type: 'window' });
      else jobs.delete(id);
    }
    signal.addEventListener('abort', abort, { once: true });
    try {
      return await new Promise<Probe | Int16Array>((resolve, reject) => {
        jobs.set(id, { id, command, controller: new AbortController(), resolve, reject });
        pump();
      });
    } finally {
      signal.removeEventListener('abort', abort);
    }
  }
  return { call, close };
}

export async function openDecoder(source: AudioSource, index: AudioIndex) {
  const worker = client(source);
  try {
    await worker.call({ type: 'open', size: source.size, index }, new AbortController().signal);
    return {
      async read(piece: number, signal: AbortSignal): Promise<Int16Array> {
        if (!Number.isSafeInteger(piece) || piece < 0) throw new RangeError('Invalid piece');
        return await worker.call({ type: 'read', piece }, signal) as Int16Array;
      },
      close: () => worker.close(),
    };
  } catch (error) {
    worker.close();
    throw error;
  }
}

async function probe(source: AudioSource, signal: AbortSignal) {
  signal.throwIfAborted();
  const worker = client(source);
  try {
    return await worker.call({ type: 'open', size: source.size }, signal) as Probe;
  } finally {
    worker.close();
  }
}

export const reindexAudio: Reindex = async (source, format, signal) => {
  const result = await probe(source, signal);
  if (format !== result.format) throw new Error(UNREADABLE);
  return result.index;
};

export async function inspectAudio(file: File, signal: AbortSignal): Promise<ProbedAudio> {
  const size = file.size;
  const source: AudioSource = {
    size,
    async read(offset, length, abort) {
      abort.throwIfAborted();
      return new Uint8Array(await file.slice(offset, offset + length).arrayBuffer());
    },
  };
  const { index, format, frames } = await probe(source, signal);
  const hash = sha256.create();
  for (let offset = 0; offset < size; offset += 1048576) {
    hash.update(await source.read(offset, Math.min(size - offset, 1048576), signal));
  }
  signal.throwIfAborted();
  const title = file.name.replace(/\.[^.]+$/, '');
  const info = { size, format, frames, sha256: bytesToHex(hash.digest()), artist: '', countIn: false, oneSec: null };
  const tags = await readTags(file, format, signal);
  signal.throwIfAborted();
  info.artist = shortText(tags?.artist);
  return { index, info, title: shortText(tags?.title) || title || file.name, cover: tags?.cover };
}

// Tag text is untrusted: no line breaks or direction overrides, 200 characters at most.
function shortText(text = '') {
  const plain = text.replace(/[\p{Cc}\u2028-\u202e\u2066-\u2069]+/gu, ' ').replace(/\s+/g, ' ').trim();
  return Array.from(plain).slice(0, 200).join('').trim();
}

const MAX_ART = 2 * 1024 * 1024;
const MAX_TAG = MAX_ART + 64 * 1024;

// music-metadata uses random Blob slices (including ID3v1 and trailing WAV
// chunks). Bound cumulative reads as well as the size of any one allocation.
class TagFile extends Blob {
  private remaining = MAX_TAG * 2;
  override slice(start = 0, end = this.size, type?: string) {
    const part = super.slice(start, end, type);
    this.remaining -= part.size;
    if (this.remaining < 0) throw new RangeError('Metadata read limit exceeded');
    return part;
  }
}

async function readTags(file: File, format: AudioInfo['format'], signal: AbortSignal) {
  try {
    const { parseBlob } = await import('music-metadata');
    const type = format === 'wav' ? 'audio/wav' : 'audio/mpeg';
    const { common } = await parseBlob(new TagFile([file], { type }), {
      signal, maxMemoryAllocation: MAX_TAG, maxMetadataEntries: 256, maxWarnings: 16,
    });
    signal.throwIfAborted();
    const art = common.picture?.[0]?.data;
    const cover = art && await thumbnail(art).catch(() => undefined);
    return { title: common.title, artist: common.artist, cover };
  } catch {
    // Tags are optional. The caller checks cancellation separately.
    return undefined;
  }
}

// Inspect dimensions before invoking a browser image decoder. Unknown formats
// and malformed markers are ignored, even if the embedded MIME claims PNG.
function dimensions(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  if (view.getUint32(0) === 0x89504e47 && view.getUint32(4) === 0x0d0a1a0a &&
      view.getUint32(12) === 0x49484452) {
    return { width: view.getUint32(16), height: view.getUint32(20), type: 'image/png' };
  }
  if (view.getUint16(0) !== 0xffd8) return;
  let pos = 2;
  while (pos < bytes.length && bytes[pos++] === 0xff) {
    while (bytes[pos] === 0xff) pos++;
    const marker = bytes[pos++];
    if (marker === 0xda || marker === 0xd9) return;
    const length = view.getUint16(pos);
    if (length < 2 || pos + length > bytes.length) return;
    if (marker >= 0xc0 && marker <= 0xc3 && length >= 8) {
      return { width: view.getUint16(pos + 5), height: view.getUint16(pos + 3), type: 'image/jpeg' };
    }
    pos += length;
  }
  return undefined;
}

async function thumbnail(bytes: Uint8Array) {
  if (bytes.length > MAX_ART) return;
  const size = dimensions(bytes);
  if (!size || !size.width || !size.height || size.width * size.height > 4_000_000) return;
  const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)], { type: size.type }));
  try {
    const scale = Math.min(1, 256 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d');
    if (!context) return;
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob | undefined>(resolve =>
      canvas.toBlob(blob => resolve(blob ?? undefined), 'image/jpeg', 0.85));
  } finally {
    bitmap.close();
  }
}
