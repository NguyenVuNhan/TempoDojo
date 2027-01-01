import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { BackupError, type ArchivePort, type Job, type Restore } from '@tempodojo/storage';
import type { Copy, SaveEnv, TempDisk } from '../platform/backup-save';
import { BackupFiles, type BackupFilesProps } from './BackupFiles';

const exportedAt = new Date(2026, 10, 2, 9, 30).getTime();
const bytes = Uint8Array.from({ length: 25 }, (_, i) => i);
const NO_ROOM = "There isn't enough room to save this backup. Free up space and try again.";
const MISSING_PART = 'A part of this backup is missing. Choose all the parts and the last file together.';
const DAMAGED = "We couldn't restore this backup. Nothing changed.";
const QUESTION = 'Replace everything on this device, including your songs, with the backup from 2 Nov 2026?';
const NOT_INCLUDED = 'Your music is not in this backup. Keep your originals.';

async function send(sink: WritableStream<Uint8Array>, data = bytes) {
  const writer = sink.getWriter();
  await writer.write(data.slice());
  await writer.close();
}
const restore = (): Restore => ({ exportedAt, missing: 0, withoutMusic: 0, apply: vi.fn(async () => undefined), discard: vi.fn(async () => undefined) });
const fakeArchive = (patch: Partial<ArchivePort> = {}): ArchivePort => ({
  estimate: vi.fn(async (mode) => (mode === 'with-songs' ? 1.5e9 : 3e6)),
  write: vi.fn(async (_mode, sink) => {
    await send(sink);
    return { missing: 0 };
  }),
  stage: vi.fn(async () => restore()),
  ...patch,
});
/** Hangs until cancelled. */
const untilCancelled = (job: Job) =>
  new Promise<never>((_, reject) => job.signal.addEventListener('abort', () => reject(job.signal.reason)));

const madeAt = new Date(2026, 11, 31, 14, 5).getTime();
const copy = (file: File, patch: Partial<Copy> = {}): Copy => ({
  key: `id_${file.name}`,
  file,
  missing: 0,
  withoutSongs: false,
  madeAt,
  ...patch,
});
function fakeDisk(saved: Copy[] = [], full = false) {
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  const drop = vi.fn(async () => undefined);
  const disk = {
    create: vi.fn(async (name: string) => ({
      sink: new WritableStream<Uint8Array>({
        write(chunk) {
          if (full) throw new DOMException('Full', 'QuotaExceededError');
          chunks.push(chunk.slice());
        },
      }),
      keep: vi.fn(async (note) => copy(new File(chunks, name), note)),
      drop,
    })),
    saved: vi.fn(async () => saved),
    remove: vi.fn(async () => undefined),
  } satisfies TempDisk;
  return { disk, drop };
}
const fakeEnv = (patch: Partial<SaveEnv> = {}): SaveEnv => ({
  download: vi.fn(() => vi.fn()),
  ...patch,
});
const setup = (patch: Partial<BackupFilesProps> = {}) => {
  const props: BackupFilesProps = {
    archive: fakeArchive(),
    env: fakeEnv({ disk: fakeDisk().disk }),
    onImported: vi.fn(),
    confirm: vi.fn(() => true),
    now: () => new Date(2026, 10, 19, 20, 0).getTime(),
    ...patch,
  };
  return { ...props, view: render(<BackupFiles {...props} />) };
};
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const choose = (files: File[]) => fireEvent.change(screen.getByLabelText('Import backup'), { target: { files } });
const zip = () => new File([bytes], 'tempodojo-backup.zip');
const read = (file: Blob) =>
  new Promise<number[]>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve([...new Uint8Array(reader.result as ArrayBuffer)]);
    reader.readAsArrayBuffer(file);
  });

it('estimateBeforeTap', async () => {
  const p = setup();
  const withSongs = await screen.findByRole('radio', { name: /With songs.*About 1\.4 GB/ });
  expect(withSongs).toHaveProperty('checked', true);
  expect(screen.getByText('This backup contains your music. Keep it private.')).toBeTruthy();
  fireEvent.click(screen.getByRole('radio', { name: /Without the songs.*About 2\.9 MB/ }));
  expect(screen.queryByText('This backup contains your music. Keep it private.')).toBeNull();
  expect(p.archive.write).not.toHaveBeenCalled();
});

it('pickerNeedsGesture', async () => {
  const picked: number[] = [];
  const picker = vi.fn(async () => ({
    createWritable: async () => new WritableStream<Uint8Array>({ write: (c) => void picked.push(...c) }),
  }));
  const p = setup({ env: fakeEnv({ picker }) });
  fireEvent.click(screen.getByRole('radio', { name: /Without the songs/ }));
  click('Export backup');
  // Still inside the tap: nothing may be awaited first.
  expect(picker).toHaveBeenCalledWith('tempodojo-backup-2026-11-19.zip');
  expect(await screen.findByText('Backup saved.')).toBeTruthy();
  expect(p.archive.write).toHaveBeenCalledWith('without-songs', expect.anything(), expect.anything());
  expect(picked).toEqual([...bytes]);
});

it('a closed picker says the backup was cancelled', async () => {
  const picker = vi.fn(async () => Promise.reject(new DOMException('Closed', 'AbortError')));
  const p = setup({ env: fakeEnv({ picker }) });
  click('Export backup');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(p.archive.write).not.toHaveBeenCalled();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByRole('status').textContent).toBe('Backup cancelled. Nothing was saved.');
});

it('shareRefusedZip', async () => {
  const { disk } = fakeDisk();
  const env = fakeEnv({ disk, share: { can: () => false, send: vi.fn() } });
  setup({ env });
  click('Export backup');
  await screen.findByRole('button', { name: 'Save file' });
  expect(screen.queryByRole('button', { name: 'Share' })).toBeNull();
  expect(screen.queryByText('Backup saved.')).toBeNull();
  click('Save file');
  expect(env.download).toHaveBeenCalledWith(expect.objectContaining({ name: 'tempodojo-backup-2026-11-19.zip' }));
  expect(disk.remove).not.toHaveBeenCalled();
  click('I saved it. Delete the copy here');
  await waitFor(() => expect(disk.remove).toHaveBeenCalledWith('id_tempodojo-backup-2026-11-19.zip'));
  expect(screen.queryByRole('button', { name: 'Save file' })).toBeNull();
});

it('shares the finished file when the device accepts it', async () => {
  const send = vi.fn(async () => undefined);
  const { disk } = fakeDisk();
  setup({ env: fakeEnv({ disk, share: { can: () => true, send } }) });
  click('Export backup');
  fireEvent.click(await screen.findByRole('button', { name: 'Share' }));
  await waitFor(() => expect(send).toHaveBeenCalled());
  expect(disk.remove).not.toHaveBeenCalled();
});

it('offers a finished copy again after a restart', async () => {
  const { disk } = fakeDisk([copy(zip(), { missing: 1 })]);
  setup({ env: fakeEnv({ disk }) });
  await screen.findByRole('button', { name: 'Save file' });
  expect(screen.getByText('1 song went without its music. Keep your original.')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Export backup' })).toHaveProperty('disabled', true);
});

it('says how many songs went without their music', async () => {
  const archive = fakeArchive({
    write: vi.fn(async (_m, sink) => {
      await send(sink);
      return { missing: 2 };
    }),
  });
  setup({ archive });
  click('Export backup');
  expect(await screen.findByText('2 songs went without their music. Keep your originals.')).toBeTruthy();
});

it('diskFull', async () => {
  const { disk, drop } = fakeDisk([], true);
  setup({ env: fakeEnv({ disk }) });
  click('Export backup');
  expect(await screen.findByRole('alert')).toHaveProperty('textContent', NO_ROOM);
  expect(drop).toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: 'Save file' })).toBeNull();
});

it('announces cancellation of a running backup', async () => {
  const { disk, drop } = fakeDisk();
  setup({ env: fakeEnv({ disk }), archive: fakeArchive({ write: vi.fn((_m, _s, job) => untilCancelled(job)) }) });
  click('Export backup');
  fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(drop).toHaveBeenCalled();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByRole('status').textContent).toBe('Backup cancelled. Nothing was saved.');
});

it('stays on the backup screen while it runs', async () => {
  setup({ archive: fakeArchive({ write: vi.fn((_m, _s, job) => untilCancelled(job)) }) });
  click('Export backup');
  const dialog = await screen.findByRole('dialog');
  fireEvent.click(dialog.parentElement as HTMLElement);
  expect(screen.getByRole('dialog')).toBeTruthy();
});

/** Without temporary disk: every part waits for Save and confirmation. */
async function saveInParts() {
  const saved: File[] = [];
  const env = fakeEnv({
    partSize: 10,
    download: vi.fn((file: File) => {
    saved.push(file);
    return vi.fn();
  }),
  });
  setup({ env });
  click('Export backup');
  for (const part of [1, 2, 3]) {
    fireEvent.click(await screen.findByRole('button', { name: `Save part ${part}` }));
    // The next part waits for this one.
    expect(screen.queryByRole('button', { name: `Save part ${part + 1}` })).toBeNull();
    click(`I saved part ${part}`);
  }
  expect(await screen.findByText('Save the last file to finish your backup.')).toBeTruthy();
  click('Save last file');
  click('I saved the last file');
  expect(await screen.findByText('Backup saved.')).toBeTruthy();
  return saved;
}

it('saves numbered parts and restores them in order', async () => {
  const saved = await saveInParts();
  expect(saved.map((f) => f.size <= 10)).toEqual([true, true, true, false]);
  const stage = vi.fn(async () => restore());
  document.body.innerHTML = '';
  setup({ archive: fakeArchive({ stage }) });
  choose([...saved].reverse());
  await waitFor(() => expect(stage).toHaveBeenCalled());
  const parts = (stage.mock.calls[0] as unknown as [File[]])[0];
  expect((await Promise.all(parts.map(read))).flat()).toEqual([...bytes]);
});

it('missingVolume', async () => {
  const saved = await saveInParts();
  const [first, second, third, last] = saved;
  const damaged = new File([new Uint8Array(second.size)], second.name);
  const selections = [
    { files: [first, third, last], message: MISSING_PART },
    { files: [first, damaged, third, last], message: DAMAGED },
    { files: [first, second, third], message: MISSING_PART },
    { files: [first], message: MISSING_PART },
  ];
  for (const { files, message } of selections) {
    document.body.innerHTML = '';
    const p = setup();
    choose(files);
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', message);
    expect(p.archive.stage).not.toHaveBeenCalled();
  }
});

it.each([
  [new BackupError('corrupt', 'secret detail'), DAMAGED],
  [new BackupError('not-a-backup'), DAMAGED],
  [new Error('secret detail'), DAMAGED],
  [new BackupError('no-room', 'x', 3e6), "There isn't enough room. Free up 2.9 MB and try again."],
  [
    new BackupError('newer-version'),
    'That backup comes from a newer version of TempoDojo. Update the app, then try again. Nothing was changed.',
  ],
])('explains a refused restore: %s', async (error, message) => {
  const p = setup({ archive: fakeArchive({ stage: vi.fn(async () => Promise.reject(error)) }) });
  choose([zip()]);
  expect(await screen.findByRole('alert')).toHaveProperty('textContent', message);
  expect(p.onImported).not.toHaveBeenCalled();
});

it('cancelRestore', async () => {
  let signal!: AbortSignal;
  const p = setup({
    archive: fakeArchive({
      stage: vi.fn((_parts, job) => {
        signal = job.signal;
        return untilCancelled(job);
      }),
    }),
  });
  choose([zip()]);
  fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(signal.aborted).toBe(true);
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByRole('status').textContent).toBe('Restore cancelled. Nothing changed.');
  expect(p.onImported).not.toHaveBeenCalled();
});

it('a declined restore is discarded', async () => {
  const staged = restore();
  const p = setup({ confirm: vi.fn(() => false), archive: fakeArchive({ stage: vi.fn(async () => staged) }) });
  choose([zip()]);
  await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Restore cancelled. Nothing changed.'));
  expect(staged.discard).toHaveBeenCalled();
  expect(staged.apply).not.toHaveBeenCalled();
  expect(p.onImported).not.toHaveBeenCalled();
});

it('restoredGeneration', async () => {
  const staged = restore();
  const p = setup({ archive: fakeArchive({ stage: vi.fn(async () => staged) }) });
  choose([zip()]);
  expect(await screen.findByText('Backup restored.')).toBeTruthy();
  expect(p.confirm).toHaveBeenCalledWith(QUESTION);
  expect(staged.apply).toHaveBeenCalled();
  click('Done');
  expect(p.onImported).toHaveBeenCalledTimes(1);
});

it('leaving the screen cancels', async () => {
  let signal!: AbortSignal;
  const p = setup({
    archive: fakeArchive({
      write: vi.fn((_m, _s, job) => {
        signal = job.signal;
        return untilCancelled(job);
      }),
    }),
  });
  click('Export backup');
  await waitFor(() => expect(signal).toBeTruthy());
  p.view.unmount();
  expect(signal.aborted).toBe(true);
});

it.each([
  [1, '1 song has no music in this backup. You will need its original file.'],
  [3, '3 songs have no music in this backup. You will need their original files.'],
])('says before and after a restore how many songs have no music (%i)', async (withoutMusic, line) => {
  const staged = { ...restore(), missing: 5, withoutMusic };
  const p = setup({ archive: fakeArchive({ stage: vi.fn(async () => staged) }) });
  choose([zip()]);
  const result = await screen.findByRole('dialog', { name: 'Backup restored.' });
  expect(p.confirm).toHaveBeenCalledWith(`${QUESTION} ${line}`);
  expect(result.textContent).toContain(line);
  // The app reloads its screens, and closes this one, only when the person has read it.
  expect(p.onImported).not.toHaveBeenCalled();
  fireEvent.click(result.parentElement as HTMLElement);
  expect(screen.getByRole('dialog', { name: 'Backup restored.' })).toBeTruthy();
  click('Done');
  expect(p.onImported).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('refreshes the app if the screen goes away before the result is closed', async () => {
  const p = setup();
  choose([zip()]);
  await screen.findByRole('dialog', { name: 'Backup restored.' });
  p.view.unmount();
  expect(p.onImported).toHaveBeenCalledTimes(1);
});

it.each([
  ['picker', { picker: vi.fn(async () => ({ createWritable: async () => new WritableStream<Uint8Array>() })) }],
  ['temporary copy', { disk: fakeDisk().disk }],
])('says that music is not in a backup without the songs (%s)', async (_route, env) => {
  setup({ env: fakeEnv(env) });
  expect(screen.queryByText(NOT_INCLUDED)).toBeNull();
  fireEvent.click(screen.getByRole('radio', { name: /Without the songs/ }));
  click('Export backup');
  expect(await screen.findByText(NOT_INCLUDED)).toBeTruthy();
});

it('shows when a copy found after a restart was made and what it lacks', async () => {
  const { disk } = fakeDisk([copy(zip(), { withoutSongs: true })]);
  setup({ env: fakeEnv({ disk }) });
  await screen.findByRole('button', { name: 'Save file' });
  expect(screen.getByText(/made 31 Dec 2026, 14:05/)).toBeTruthy();
  expect(screen.getByText(NOT_INCLUDED)).toBeTruthy();
});

it('does not call a copy unsaved once all its parts are saved', async () => {
  const { disk } = fakeDisk([copy(zip())]);
  setup({ env: fakeEnv({ disk, partSize: 100 - 85 }) });
  fireEvent.click(await screen.findByRole('button', { name: 'Save in parts' }));
  for (const name of ['part 1', 'part 2']) {
    fireEvent.click(await screen.findByRole('button', { name: `Save ${name}` }));
    click(`I saved ${name}`);
  }
  fireEvent.click(await screen.findByRole('button', { name: 'Save last file' }));
  click('I saved the last file');
  expect(await screen.findByText('All parts saved.')).toBeTruthy();
  expect(screen.queryByText(/not saved yet/)).toBeNull();
  expect(screen.getByRole('button', { name: 'I saved it. Delete the copy here' })).toBeTruthy();
});

it('moves to the ready copy, which tells what it is and what is missing', async () => {
  const archive = fakeArchive({
    write: vi.fn(async (_m, sink) => {
      await send(sink);
      return { missing: 2 };
    }),
  });
  setup({ archive, env: fakeEnv({ disk: fakeDisk().disk }) });
  const start = screen.getByRole('button', { name: 'Export backup' });
  start.focus();
  fireEvent.click(start);
  await waitFor(() => expect(document.activeElement?.textContent).toContain('Your backup is ready'));
  const box = document.activeElement as HTMLElement;
  expect(box.getAttribute('role')).toBe('status');
  expect(box.textContent).toContain('2 songs went without their music.');
  click('I saved it. Delete the copy here');
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Export backup' })));
});

it('announces missing music when the file was saved straight away', async () => {
  const picker = vi.fn(async () => ({ createWritable: async () => new WritableStream<Uint8Array>() }));
  const archive = fakeArchive({ write: vi.fn(async () => ({ missing: 1 })) });
  setup({ archive, env: fakeEnv({ picker }) });
  const region = screen.getByRole('status');
  click('Export backup');
  await waitFor(() => expect(region.textContent).toContain('1 song went without its music.'));
});

it('says plainly that the backup part did not load', async () => {
  const gone = async () => { throw Object.assign(new Error('x'), { name: 'PartNotLoaded' }); };
  setup({ archive: fakeArchive({ write: vi.fn(gone), stage: vi.fn(gone) }) });
  const said = 'This part of TempoDojo didn’t load. Check your connection and try again.';
  choose([zip()]);
  expect((await screen.findByRole('alert')).textContent).toBe(said);
  click('Export backup');
  await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(said));
});

it('says so where the browser cannot make backups, instead of measuring for ever', () => {
  vi.stubGlobal('TransformStream', undefined);
  const archive = fakeArchive();
  setup({ archive });
  expect(screen.getByText('This browser can’t make or open backups. Update your browser.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Export backup' })).toBeNull();
  expect(archive.estimate).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

it('leaves the selected file in place when the picker cannot say it was newly created', async () => {
  const remove = vi.fn();
  const abort = vi.fn();
  const sink = new WritableStream<Uint8Array>({ abort });
  const picker = async () => ({ createWritable: async () => sink, remove });
  const archive = fakeArchive({
    write: vi.fn(async (_mode, stream, job) => {
      try {
        return await untilCancelled(job);
      } finally {
        await stream.abort();
      }
    }),
  });
  setup({ env: fakeEnv({ picker }), archive });
  const result = screen.getByRole('status');
  click('Export backup');
  await waitFor(() => expect(archive.write).toHaveBeenCalled());
  click('Cancel');
  await waitFor(() => expect(result.textContent).toBe(
    "Backup cancelled. You can delete the unfinished file if it's empty.",
  ));
  expect(abort).toHaveBeenCalled();
  expect(remove).not.toHaveBeenCalled();
});

it('reports a wrapped quota error while opening the temporary copy', async () => {
  const { disk } = fakeDisk();
  disk.create.mockRejectedValue({ name: 'UnknownError', inner: new DOMException('Full', 'QuotaExceededError') });
  setup({ env: fakeEnv({ disk }) });
  click('Export backup');
  expect(await screen.findByRole('alert')).toHaveProperty('textContent', NO_ROOM);
});
