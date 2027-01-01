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

/** What the screen has to say about a copy, also after a restart. */
export type CopyNote = { missing: number; withoutSongs: boolean };
export type Copy = CopyNote & { key: string; file: File; madeAt: number };
export interface TempFile {
  sink: WritableStream<Uint8Array>;
  /** Flushes and closes the file, then remembers it as complete. */
  keep(note: CopyNote): Promise<Copy>;
  drop(): Promise<void>;
}
export interface TempDisk {
  create(name: string): Promise<TempFile>;
  /** Complete copies nobody has confirmed yet, newest first. Removes abandoned ones. */
  saved(): Promise<Copy[]>;
  remove(key: string): Promise<void>;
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

// Every temporary copy has its own key, so no tab ever writes over another's.
// The key ends in the name under which the copy is saved.
const nameOf = (key: string) => key.slice(key.indexOf('_') + 1);
const lockOf = (key: string) => `tempodojo:backup:${key}`;

/** Held while a copy is written; a closed tab lets go by itself. */
function hold(key: string) {
  return new Promise<() => void>((granted) => {
    if (!navigator.locks) return granted(() => undefined);
    void navigator.locks.request(lockOf(key), () => new Promise<void>((release) => granted(release)));
  });
}

/** Without locks the browser still refuses to remove a file that is open. */
async function unlessWritten(key: string, task: () => Promise<void>) {
  if (!navigator.locks) return task();
  await navigator.locks.request(lockOf(key), { ifAvailable: true }, (lock) => (lock ? task() : undefined));
}

function opfsDisk(): TempDisk | undefined {
  if (!navigator.storage?.getDirectory || typeof Worker === 'undefined') return undefined;
  const folder = async () => (await navigator.storage.getDirectory()).getDirectoryHandle(FOLDER, { create: true });
  const read = async (dir: FileSystemDirectoryHandle, name: string) => (await dir.getFileHandle(name)).getFile();
  const copyOf = (key: string, data: File, note: CopyNote & { madeAt: number }): Copy => ({
    ...note,
    key,
    file: new File([data], nameOf(key)),
  });
  const remove = async (key: string) => {
    const dir = await folder();
    await dir.removeEntry(key + DONE).catch(() => undefined);
    await dir.removeEntry(key).catch(() => undefined);
  };
  return {
    async create(name) {
      const key = `${crypto.randomUUID()}_${name}`;
      const release = await hold(key);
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
      const drop = async () => {
        // Ending the worker releases the file, also after a failed write.
        worker.terminate();
        await remove(key);
        release();
      };
      try {
        await call({ op: 'open', folder: FOLDER, name: key });
      } catch (error) {
        await drop();
        throw error;
      }
      let size = 0;
      return {
        sink: new WritableStream<Uint8Array>({
          write(chunk) {
            const bytes = chunk.slice();
            size += bytes.length;
            return call({ op: 'write', bytes }, [bytes.buffer]);
          },
        }),
        async keep(note) {
          const kept = { ...note, madeAt: Date.now() };
          await call({ op: 'close', marker: key + DONE, note: JSON.stringify({ ...kept, size }) });
          worker.terminate();
          release();
          return copyOf(key, await read(await folder(), key), kept);
        },
        drop,
      };
    },
    async saved() {
      const dir = await folder();
      const keys = new Set<string>();
      for await (const name of (dir as unknown as { keys(): AsyncIterable<string> }).keys()) {
        keys.add(name.endsWith(DONE) ? name.slice(0, -DONE.length) : name);
      }
      const found: Copy[] = [];
      for (const key of keys) {
        await unlessWritten(key, async () => {
          try {
            const marker = await read(dir, key + DONE);
            const { size, ...note } = JSON.parse(await marker.text()) as CopyNote & { madeAt: number; size: number };
            const data = await read(dir, key);
            // A copy that was cut off is never offered.
            if (data.size !== size) throw new Error('Incomplete copy');
            found.push(copyOf(key, data, note));
          } catch {
            await remove(key);
          }
        });
      }
      return found.sort((a, b) => b.madeAt - a.madeAt);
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
  if (!lists.length) {
    const partName = /^tempodojo-backup-.+-part-\d{3,}(?: \(\d+\))?\.zip$/i;
    if (files.length && files.every((file) => partName.test(file.name))) throw new BackupError('missing-part');
    if (files.length === 1) return files;
  }
  if (lists.length !== 1 || lists[0].size > MiB) throw new BackupError('corrupt');
  const { format, version, parts } = JSON.parse(new TextDecoder().decode(await readSlice(lists[0], signal)));
  if (format !== FORMAT || !Array.isArray(parts) || !parts.length) throw new BackupError('corrupt');
  if (version !== 1) throw new BackupError('newer-version');
  const listed: Listed[] = parts;
  if (listed.some((p) => !p || !Number.isSafeInteger(p.size) || p.size <= 0 || !/^[a-f0-9]{64}$/.test(p.sha256))) {
    throw new BackupError('corrupt');
  }
  // Match by content because a downloads folder may have renamed a part.
  const sizes = new Set(listed.map((part) => part.size));
  const found = new Map<string, File[]>();
  for (const file of files) {
    if (file === lists[0] || !sizes.has(file.size)) continue;
    const key = file.size + ':' + await digest(file, signal);
    const matches = found.get(key) ?? [];
    matches.push(file);
    found.set(key, matches);
  }
  const ordered = listed.map((part) => found.get(part.size + ':' + part.sha256)?.pop());
  const present = ordered.filter((file) => file !== undefined);
  if (present.length !== listed.length) {
    // A selected file that couldn't be matched may be damaged. Only report a
    // missing part when every selected volume matched an entry in the list.
    throw new BackupError(present.length === files.length - 1 ? 'missing-part' : 'corrupt');
  }
  return present;
}
