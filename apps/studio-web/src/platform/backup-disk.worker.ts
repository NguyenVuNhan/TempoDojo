// Writes the temporary backup copy. Sync access handles exist only in workers,
// and iPhone Safari offers no other way to write into the private disk.
type Access = {
  write(data: Uint8Array, options: { at: number }): number;
  truncate(size: number): void;
  flush(): void;
  close(): void;
};
type Message =
  | { op: 'open'; folder: string; name: string }
  | { op: 'write'; bytes: Uint8Array }
  | { op: 'close'; marker: string; note: string };

let dir: FileSystemDirectoryHandle;
let access: Access;
let at = 0;

async function open(name: string) {
  const file = await dir.getFileHandle(name, { create: true });
  const handle = await (file as unknown as { createSyncAccessHandle(): Promise<Access> }).createSyncAccessHandle();
  handle.truncate(0);
  return handle;
}

function writeAll(handle: Access, bytes: Uint8Array, from: number) {
  for (let done = 0; done < bytes.length;) {
    const n = handle.write(bytes.subarray(done), { at: from + done });
    if (n <= 0) throw new DOMException('The disk is full.', 'QuotaExceededError');
    done += n;
  }
}

async function run(message: Message) {
  if (message.op === 'open') {
    const root = await navigator.storage.getDirectory();
    dir = await root.getDirectoryHandle(message.folder, { create: true });
    access = await open(message.name);
    at = 0;
  } else if (message.op === 'write') {
    writeAll(access, message.bytes, at);
    at += message.bytes.length;
  } else {
    access.flush();
    access.close();
    // Only now does the copy count as complete.
    const marker = await open(message.marker);
    writeAll(marker, new TextEncoder().encode(message.note), 0);
    marker.flush();
    marker.close();
  }
}

const scope = globalThis as unknown as {
  onmessage: (event: MessageEvent<Message>) => void;
  postMessage(message: object): void;
};

scope.onmessage = async ({ data }) => {
  try {
    await run(data);
    scope.postMessage({});
  } catch (error) {
    const { name, message } = error as Error;
    scope.postMessage({ error: { name, message } });
  }
};
