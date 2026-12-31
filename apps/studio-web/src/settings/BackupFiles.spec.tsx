import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { BackupError, type ArchivePort, type Job, type Restore } from '@tempodojo/storage';
import type { SaveEnv, TempDisk } from '../platform/backup-save';
import { BackupFiles, type BackupFilesProps } from './BackupFiles';
import { BackupSection } from './BackupSection';

const exportedAt = new Date(2026, 10, 2, 9, 30).getTime();
const bytes = Uint8Array.from({ length: 25 }, (_, i) => i);
const FAILED = "Backup didn't finish. Try again or save without the songs.";
const DAMAGED = "We couldn't restore this backup. Nothing changed.";

async function send(sink: WritableStream<Uint8Array>, data = bytes) {
  const writer = sink.getWriter();
  await writer.write(data.slice());
  await writer.close();
}
const restore = (): Restore => ({ exportedAt, missing: 0, apply: vi.fn(async () => undefined), discard: vi.fn(async () => undefined) });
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

function fakeDisk(saved: { file: File; missing: number }[] = [], full = false) {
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
      keep: vi.fn(async () => new File(chunks, name)),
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

it('a closed picker writes nothing and says nothing', async () => {
  const picker = vi.fn(async () => Promise.reject(new DOMException('Closed', 'AbortError')));
  const p = setup({ env: fakeEnv({ picker }) });
  click('Export backup');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(p.archive.write).not.toHaveBeenCalled();
  expect(screen.queryByRole('alert')).toBeNull();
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
  await waitFor(() => expect(disk.remove).toHaveBeenCalledWith('tempodojo-backup-2026-11-19.zip'));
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
  const { disk } = fakeDisk([{ file: zip(), missing: 1 }]);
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
  expect(await screen.findByRole('alert')).toHaveProperty('textContent', FAILED);
  expect(drop).toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: 'Save file' })).toBeNull();
});

it('cancels a running backup without a word', async () => {
  const { disk, drop } = fakeDisk();
  setup({ env: fakeEnv({ disk }), archive: fakeArchive({ write: vi.fn((_m, _s, job) => untilCancelled(job)) }) });
  click('Export backup');
  fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(drop).toHaveBeenCalled();
  expect(screen.queryByRole('alert')).toBeNull();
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
  for (const files of [[first, third, last], [first, damaged, third, last], [first, second, third]]) {
    document.body.innerHTML = '';
    const p = setup();
    choose(files);
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', DAMAGED);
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
  expect(p.onImported).not.toHaveBeenCalled();
});

it('a declined restore is discarded', async () => {
  const staged = restore();
  const p = setup({ confirm: vi.fn(() => false), archive: fakeArchive({ stage: vi.fn(async () => staged) }) });
  choose([zip()]);
  await waitFor(() => expect(staged.discard).toHaveBeenCalled());
  expect(staged.apply).not.toHaveBeenCalled();
  expect(p.onImported).not.toHaveBeenCalled();
});

it('restoredGeneration', async () => {
  const staged = restore();
  const p = setup({ archive: fakeArchive({ stage: vi.fn(async () => staged) }) });
  choose([zip()]);
  expect(await screen.findByText('Backup restored.')).toBeTruthy();
  expect(p.confirm).toHaveBeenCalledWith('Replace practice on this device with the backup from 2 Nov 2026?');
  expect(staged.apply).toHaveBeenCalled();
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

it.each([undefined, '1'])('shows the new screen only in trial builds (%s)', async (flag) => {
  vi.stubEnv('VITE_AUDIO_FILES', flag);
  const archive = fakeArchive();
  render(
    <BackupSection
      archive={archive}
      exportBackup={vi.fn()}
      readBackup={vi.fn()}
      importBackup={vi.fn()}
      onImported={vi.fn()}
    />,
  );
  if (flag) {
    expect(await screen.findByRole('radio', { name: /With songs/ })).toBeTruthy();
  } else {
    expect(screen.queryByRole('radio')).toBeNull();
    expect(screen.getByText('Progress, practice log, presets, settings and your song files, in one file.')).toBeTruthy();
    expect(archive.estimate).not.toHaveBeenCalled();
  }
  vi.unstubAllEnvs();
});
