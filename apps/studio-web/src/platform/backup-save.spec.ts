import { assemble, browserEnv, partSet, type TempDisk } from './backup-save';

/** The private disk as the browser behaves: an open file cannot be removed. */
const files = new Map<string, { data: number[]; open: boolean }>();
const held = new Set<string>();

const dir = {
  async getFileHandle(name: string, options?: { create: boolean }) {
    if (!files.has(name)) {
      if (!options?.create) throw new DOMException('Missing', 'NotFoundError');
      files.set(name, { data: [], open: false });
    }
    return {
      async getFile() {
        const data = new Uint8Array(files.get(name)?.data ?? []);
        return Object.assign(new File([data], name), { text: async () => new TextDecoder().decode(data) });
      },
    };
  },
  async removeEntry(name: string) {
    if (files.get(name)?.open) throw new DOMException('Locked', 'NoModificationAllowedError');
    files.delete(name);
  },
  async *keys() {
    yield* [...files.keys()];
  },
};

class FakeWorker {
  static all: FakeWorker[] = [];
  onmessage: (event: { data: object }) => void = () => undefined;
  private name = '';
  constructor() {
    FakeWorker.all.push(this);
  }
  postMessage(message: { op: string; name: string; bytes: Uint8Array; marker: string; note: string }) {
    if (message.op === 'open') {
      this.name = message.name;
      files.set(this.name, { data: [], open: true });
    } else if (message.op === 'write') {
      files.get(this.name)?.data.push(...message.bytes);
    } else {
      this.terminate();
      files.set(message.marker, { data: [...new TextEncoder().encode(message.note)], open: false });
    }
    queueMicrotask(() => this.onmessage({ data: {} }));
  }
  terminate() {
    const file = files.get(this.name);
    if (file) file.open = false;
  }
}

/** A closed tab: its worker is gone and its locks are free. */
function closeTabs() {
  for (const worker of FakeWorker.all) worker.terminate();
  held.clear();
}

beforeEach(() => {
  files.clear();
  held.clear();
  FakeWorker.all = [];
  vi.stubGlobal('Worker', FakeWorker);
  vi.stubGlobal('navigator', {
    storage: { getDirectory: async () => ({ getDirectoryHandle: async () => dir }) },
    locks: {
      async request(name: string, ...rest: unknown[]) {
        const task = rest[rest.length - 1] as (lock: object | null) => unknown;
        if (held.has(name)) return task(null);
        held.add(name);
        try {
          return await task({});
        } finally {
          held.delete(name);
        }
      },
    },
  });
});
afterEach(() => vi.unstubAllGlobals());

const disk = () => browserEnv().disk as TempDisk;
const NAME = 'tempodojo-backup-2026-12-31.zip';

async function begin(bytes: number[]) {
  const temp = await disk().create(NAME);
  const writer = temp.sink.getWriter();
  await writer.write(new Uint8Array(bytes));
  return { temp, writer };
}
async function finished(bytes: number[], note = { missing: 0, withoutSongs: false }) {
  const { temp, writer } = await begin(bytes);
  await writer.close();
  return temp.keep(note);
}

it('keeps a finished copy whole when another tab breaks off on the same day', async () => {
  await finished([1, 2, 3]);
  await begin([9]);
  closeTabs();
  const found = await disk().saved();
  expect(found.map((copy) => [copy.file.name, copy.file.size])).toEqual([[NAME, 3]]);
  expect(files.size).toBe(2);
});

it('keeps the finished copy when another export is cancelled', async () => {
  await finished([1, 2, 3]);
  const { temp } = await begin([9]);
  await temp.drop();
  expect((await disk().saved()).map((copy) => copy.file.size)).toEqual([3]);
});

it('leaves a copy another tab is still writing alone', async () => {
  const { temp, writer } = await begin([1, 2]);
  expect(await disk().saved()).toEqual([]);
  await writer.write(new Uint8Array([3]));
  await writer.close();
  expect((await temp.keep({ missing: 0, withoutSongs: false })).file.size).toBe(3);
});

it('does not offer a copy whose size differs from the one written', async () => {
  const copy = await finished([1, 2, 3]);
  const data = files.get(copy.key)?.data as number[];
  data.pop();
  expect(await disk().saved()).toEqual([]);
  expect(files.size).toBe(0);
});

it('remembers when the copy was made and what it holds', async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: 1_000 });
  await finished([1], { missing: 2, withoutSongs: true });
  vi.useRealTimers();
  expect(await disk().saved()).toMatchObject([{ missing: 2, withoutSongs: true, madeAt: 1_000 }]);
});

it('requires every part even when two parts contain identical bytes', async () => {
  const saved: File[] = [];
  const set = partSet(crypto.randomUUID(), async (file) => { saved.push(file); });
  const bytes = new Blob(['Same bytes']);
  await set.add(bytes);
  await set.add(bytes);
  await set.finish();
  const [first, second, last] = saved;
  const signal = new AbortController().signal;
  await expect(assemble([first, last], signal)).rejects.toMatchObject({ code: 'missing-part' });
  await expect(assemble([second, first, last], signal)).resolves.toHaveLength(2);
});
