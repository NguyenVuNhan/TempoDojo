/** File.arrayBuffer where available (all target browsers), FileReader otherwise (older engines, jsdom). */
export function readBytes(file: Blob, signal?: AbortSignal): Promise<Uint8Array> {
  if (!signal && typeof file.arrayBuffer === 'function') return file.arrayBuffer().then((b) => new Uint8Array(b));
  return readSlice(file, signal);
}

/** FileReader lets the picker stop a read when its sheet closes. */
export function readSlice(file: Blob, signal?: AbortSignal): Promise<Uint8Array> {
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    const abort = () => reader.abort();
    signal?.addEventListener('abort', abort, { once: true });
    reader.onloadend = () => signal?.removeEventListener('abort', abort);
    reader.onabort = () => reject(signal?.reason);
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(file);
  });
}
