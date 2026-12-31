// Getting a backup out of the app and back in: save picker, temporary disk,
// share, and numbered parts of one ZIP stream.
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { BackupError } from '@tempodojo/storage';
import { readSlice } from './readBytes';

const MiB = 1024 * 1024;
/** Part sizes: cut from the temporary file, or held in memory without one. */
export const PART = { disk: 64 * MiB, memory: 8 * MiB };
const FOLDER = 'backup';
const DONE = '.done';
const FORMAT = 'tempodojo-parts';

export interface TempFile {
  sink: WritableStream<Uint8Array>;
  /** Flushes and closes the file, then remembers it as complete. */
  keep(missing: number): Promise<File>;
  drop(): Promise<void>;
}
export interface TempDisk {
  create(name: string): Promise<TempFile>;
  /** Complete copies nobody has confirmed yet. Removes unfinished ones. */
  saved(): Promise<{ file: File; missing: number }[]>;
  remove(name: string): Promise<void>;
}
export interface SaveEnv {
  picker?: (name: string) => Promise<{ createWritable(): Promise<WritableStream<Uint8Array>> }>;
  disk?: TempDisk;
  /** Starts a download. The returned function frees its URL. */
  download(file: File): () => void;
  share?: { can(file: File): boolean; send(file: File): Promise<void> };
  /** Tests make the parts small. */
  partSize?: number;
}

const typed = (file: File) =>
  new File([file], file.name, { type: file.name.endsWith('.json') ? 'application/json' : 'application/zip' });

function download(file: File) {
  const url = URL.createObjectURL(typed(file));
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  return () => URL.revokeObjectURL(url);
}

function opfsDisk(): TempDisk | undefined {
  if (!navigator.storage?.getDirectory || typeof Worker === 'undefined') return undefined;
  const folder = async () => (await navigator.storage.getDirectory()).getDirectoryHandle(FOLDER, { create: true });
  const remove = async (name: string) => {
    const dir = await folder();
    // Another tab may still be writing it; that one stays.
    await dir.removeEntry(name + DONE).catch(() => undefined);
    await dir.removeEntry(name).catch(() => undefined);
  };
  return {
    async create(name) {
      const worker = new Worker(new URL('./backup-disk.worker.ts', import.meta.url), { type: 'module' });
      let settle: (error?: { name: string; message: string }) => void = () => undefined;
      worker.onmessage = ({ data }) => settle(data.error);
      worker.onerror = () => settle({ name: 'Error', message: 'The disk worker stopped.' });
      // One message at a time: the stream waits for each write.
      const call = (message: object, transfer: Transferable[] = []) =>
        new Promise<void>((resolve, reject) => {
          settle = (error) => (error ? reject(new DOMException(error.message, error.name)) : resolve());
          worker.postMessage(message, transfer);
        });
      try {
        await call({ op: 'open', folder: FOLDER, name });
      } catch (error) {
        worker.terminate();
        await remove(name);
        throw error;
      }
      return {
        sink: new WritableStream<Uint8Array>({
          write(chunk) {
            const bytes = chunk.slice();
            return call({ op: 'write', bytes }, [bytes.buffer]);
          },
        }),
        async keep(missing) {
          await call({ op: 'close', marker: name + DONE, note: JSON.stringify({ missing }) });
          worker.terminate();
          return (await (await folder()).getFileHandle(name)).getFile();
        },
        async drop() {
          // Ending the worker releases the file, also after a failed write.
          worker.terminate();
          await remove(name);
        },
      };
    },
    async saved() {
      const dir = await folder();
      const names: string[] = [];
      for await (const name of (dir as unknown as { keys(): AsyncIterable<string> }).keys()) names.push(name);
      const found: { file: File; missing: number }[] = [];
      for (const name of names) {
        if (name.endsWith(DONE)) continue;
        try {
          const marker = await (await dir.getFileHandle(name + DONE)).getFile();
          const { missing } = JSON.parse(await marker.text()) as { missing: number };
          found.push({ file: await (await dir.getFileHandle(name)).getFile(), missing });
        } catch {
          await remove(name);
        }
      }
      return found;
    },
    remove,
  };
}

export function browserEnv(): SaveEnv {
  const { showSaveFilePicker } = window as unknown as {
    showSaveFilePicker?: (options: object) => ReturnType<NonNullable<SaveEnv['picker']>>;
  };
  return {
    picker: showSaveFilePicker
      ? (suggestedName) =>
          showSaveFilePicker({
            suggestedName,
            types: [{ description: 'TempoDojo backup', accept: { 'application/zip': ['.zip'] } }],
          })
      : undefined,
    disk: opfsDisk(),
    download,
    share:
      'canShare' in navigator && 'share' in navigator
        ? {
            can: (file) => navigator.canShare({ files: [typed(file)] }),
            send: (file) => navigator.share({ files: [typed(file)] }),
          }
        : undefined,
  };
}

async function digest(blob: Blob, signal?: AbortSignal) {
  const hash = sha256.create();
  for (let at = 0; at < blob.size; at += MiB) hash.update(await readSlice(blob.slice(at, at + MiB), signal));
  return bytesToHex(hash.digest());
}

type Listed = { name: string; size: number; sha256: string };
export type Offer = (file: File, part: number | 'last') => Promise<void>;

/** Numbered slices of one ZIP and, last, the list that proves the set is whole. */
export function partSet(id: string, offer: Offer) {
  const parts: Listed[] = [];
  return {
    async add(blob: Blob) {
      const name = `tempodojo-backup-${id}-part-${String(parts.length + 1).padStart(3, '0')}.zip`;
      parts.push({ name, size: blob.size, sha256: await digest(blob) });
      await offer(new File([blob], name), parts.length);
    },
    finish() {
      const list = JSON.stringify({ format: FORMAT, version: 1, id, parts });
      return offer(new File([list], `tempodojo-backup-${id}-last.json`), 'last');
    },
  };
}
type PartSet = ReturnType<typeof partSet>;

/** Without temporary disk: hold one part and wait until it has left the app. */
export function partSink(size: number, set: PartSet) {
  let held: Uint8Array<ArrayBuffer>[] = [];
  let used = 0;
  async function flush() {
    if (!used) return;
    const blob = new Blob(held);
    held = [];
    used = 0;
    await set.add(blob);
  }
  return new WritableStream<Uint8Array>({
    async write(chunk) {
      for (let at = 0; at < chunk.length;) {
        const n = Math.min(size - used, chunk.length - at);
        held.push(chunk.slice(at, at + n));
        used += n;
        at += n;
        if (used === size) await flush();
      }
    },
    async close() {
      await flush();
      await set.finish();
    },
  });
}

export async function splitFile(file: File, size: number, set: PartSet, signal: AbortSignal) {
  for (let at = 0; at < file.size; at += size) {
    signal.throwIfAborted();
    await set.add(file.slice(at, at + size));
  }
  await set.finish();
}

/** The chosen files as the restore wants them: one ZIP, or its parts in order. */
export async function assemble(files: File[], signal: AbortSignal): Promise<File[]> {
  const lists = files.filter((file) => /\.json$/i.test(file.name));
  if (!lists.length && files.length === 1) return files;
  if (lists.length !== 1 || lists[0].size > MiB) throw new BackupError('corrupt');
  const { format, version, parts } = JSON.parse(new TextDecoder().decode(await readSlice(lists[0], signal)));
  if (format !== FORMAT || !Array.isArray(parts) || !parts.length) throw new BackupError('corrupt');
  if (version !== 1) throw new BackupError('newer-version');
  // Found by content: a downloads folder may have renamed a part.
  const found = new Map<string, File>();
  for (const file of files) {
    if (file === lists[0] || !(parts as Listed[]).some((p) => p.size === file.size)) continue;
    found.set(await digest(file, signal), file);
  }
  return (parts as Listed[]).map((part) => {
    const file = found.get(part.sha256);
    if (!file || file.size !== part.size) throw new BackupError('corrupt');
    return file;
  });
}
