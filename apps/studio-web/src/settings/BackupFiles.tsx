// The backup screen with music: trial builds only, until step 10.
import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { createPortal } from 'react-dom';
import { BackupError, type ArchivePort, type BackupMode, type Job } from '@tempodojo/storage';
import { Sheet } from '@tempodojo/ui-kit';
import { assemble, browserEnv, PART, partSet, partSink, splitFile, type Offer, type SaveEnv } from '../platform/backup-save';
import { useWakeLock } from '../platform/useWakeLock';
import { formatBytes } from './StorageLine';
import './backup.css';
import './backup-files.css';

export interface BackupFilesProps {
  archive: ArchivePort;
  onImported: () => void;
  confirm?: (message: string) => boolean;
  env?: SaveEnv;
  now?: () => number;
}

const FAILED = "Backup didn't finish. Try again or save without the songs.";
const DAMAGED = "We couldn't restore this backup. Nothing changed.";

function restoreMessage(error: unknown) {
  if (error instanceof BackupError) {
    if (error.code === 'newer-version') {
      return 'That backup comes from a newer version of TempoDojo. Update the app, then try again. Nothing was changed.';
    }
    if (error.code === 'no-room') {
      const space = error.needed === undefined ? 'space' : formatBytes(error.needed);
      return `There isn't enough room. Free up ${space} and try again.`;
    }
  }
  return DAMAGED;
}

const without = (n: number) =>
  n === 1
    ? '1 song went without its music. Keep your original.'
    : `${n} songs went without their music. Keep your originals.`;

const pad = (n: number) => String(n).padStart(2, '0');
function day(timestamp: number) {
  const d = new Date(timestamp);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

type Feedback = { alert?: string; status?: string; missing?: number };
type Work = { title: string; /** Absent while the step reports none. */ percent?: number };
type Waiting = { file: File; part: number | 'last'; tapped: boolean; confirmed: () => void };

export function BackupFiles({
  archive,
  onImported,
  confirm = (message) => window.confirm(message),
  env: given,
  now = Date.now,
}: BackupFilesProps) {
  const [env] = useState(() => given ?? browserEnv());
  const [mode, setMode] = useState<BackupMode>('with-songs');
  const [sizes, setSizes] = useState<Partial<Record<BackupMode, number>>>({});
  const [work, setWork] = useState<Work | null>(null);
  const [waiting, setWaiting] = useState<Waiting | null>(null);
  const [kept, setKept] = useState<{ file: File; missing: number }[]>([]);
  const [feedback, setFeedback] = useState<Feedback>({});
  const running = useRef<AbortController | null>(null);
  // Frees the URL of the latest download, once the person says it arrived.
  const release = useRef<(() => void) | null>(null);
  useWakeLock(!!work);

  useEffect(() => {
    let live = true;
    void (async () => {
      for (const each of ['with-songs', 'without-songs'] as const) {
        const size = await archive.estimate(each).catch(() => undefined);
        if (!live) return;
        setSizes((all) => ({ ...all, [each]: size }));
      }
    })();
    return () => {
      live = false;
    };
  }, [archive]);

  useEffect(() => {
    let live = true;
    env.disk
      ?.saved()
      .then((found) => live && setKept(found))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [env]);

  // Leaving cancels: nothing may keep running without its progress and Cancel.
  useEffect(() => () => running.current?.abort(), []);

  /** One backup or restore at a time, with progress and Cancel. */
  async function run(title: string, failure: (error: unknown) => string, task: (job: Job) => Promise<void>) {
    const controller = new AbortController();
    running.current = controller;
    setFeedback({});
    setWork({ title, percent: 0 });
    try {
      await task({
        signal: controller.signal,
        progress: (done, total) => {
          const percent = total ? Math.floor((100 * done) / total) : 0;
          setWork((w) => w && (w.percent === percent ? w : { ...w, percent }));
        },
      });
    } catch (error) {
      if (!controller.signal.aborted) setFeedback({ alert: failure(error) });
    } finally {
      setWork(null);
      setWaiting(null);
    }
  }

  const forget = () => {
    release.current?.();
    release.current = null;
  };

  const offer =
    (signal: AbortSignal): Offer =>
    (file, part) =>
      new Promise((resolve, reject) => {
        signal.throwIfAborted();
        const abort = () => reject(signal.reason);
        signal.addEventListener('abort', abort, { once: true });
        const confirmed = () => {
          signal.removeEventListener('abort', abort);
          forget();
          setWaiting(null);
          resolve();
        };
        setWaiting({ file, part, tapped: false, confirmed });
      });

  const exportTo = () => {
    const name = `tempodojo-backup-${day(now())}.zip`;
    // The picker opens only from the tap itself: ask before anything is awaited.
    const picked = env.picker?.(name);
    void run('Preparing backup', () => FAILED, async (job) => {
      let handle;
      try {
        handle = await picked;
      } catch (error) {
        if ((error as Error).name === 'AbortError') return;
        // The picker is there but refused: prepare the file here instead.
      }
      job.signal.throwIfAborted();
      if (handle) {
        const { missing } = await archive.write(mode, await handle.createWritable(), job);
        setFeedback({ status: 'Backup saved.', missing });
        return;
      }
      const temp = await env.disk?.create(name).catch(() => undefined);
      if (temp) {
        try {
          job.signal.throwIfAborted();
          const { missing } = await archive.write(mode, temp.sink, job);
          const file = await temp.keep(missing);
          setKept((all) => [{ file, missing }, ...all.filter((k) => k.file.name !== name)]);
        } catch (error) {
          await temp.drop();
          throw error;
        }
        return;
      }
      const set = partSet(crypto.randomUUID(), offer(job.signal));
      const { missing } = await archive.write(mode, partSink(env.partSize ?? PART.memory, set), job);
      setFeedback({ status: 'Backup saved.', missing });
    });
  };

  const ready = kept[0];
  const partSize = env.partSize ?? PART.disk;

  const saveInParts = (file: File) =>
    run('Saving in parts', () => FAILED, async (job) => {
      await splitFile(file, partSize, partSet(crypto.randomUUID(), offer(job.signal)), job.signal);
      setFeedback({ status: 'All parts saved.' });
    });

  const discardCopy = async (name: string) => {
    forget();
    await env.disk?.remove(name);
    setKept((all) => all.filter((k) => k.file.name !== name));
  };

  const restore = (event: ChangeEvent<HTMLInputElement>) => {
    const files = [...(event.target.files ?? [])];
    event.target.value = '';
    if (!files.length) return;
    void run('Checking backup', restoreMessage, async (job) => {
      const staged = await archive.stage(await assemble(files, job.signal), job);
      const date = new Date(staged.exportedAt).toLocaleDateString('en-GB', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      });
      if (!confirm(`Replace practice on this device with the backup from ${date}?`)) {
        await staged.discard();
        return;
      }
      setWork({ title: 'Restoring' });
      await staged.apply();
      onImported();
      setFeedback({ status: 'Backup restored.' });
    });
  };

  const size = (each: BackupMode) => {
    const bytes = sizes[each];
    return bytes === undefined ? 'Measuring…' : `About ${formatBytes(bytes)}`;
  };
  const missing = feedback.missing || ready?.missing;

  return (
    <div className="backup">
      <h3 className="field-label">Backup</h3>
      <p className="backup-note">Progress, practice log, presets, settings, scores and PDFs.</p>
      <div className="segmented backup-modes" role="radiogroup" aria-label="Songs in the backup">
        {(['with-songs', 'without-songs'] as const).map((each) => (
          <label key={each}>
            <input type="radio" name="backup-mode" checked={mode === each} onChange={() => setMode(each)} />
            <span>
              {each === 'with-songs' ? 'With songs' : 'Without the songs'}
              <small>{size(each)}</small>
            </span>
          </label>
        ))}
      </div>
      {mode === 'with-songs' && <p className="backup-note">This backup contains your music. Keep it private.</p>}
      <div className="backup-actions">
        <button type="button" className="text-button" onClick={exportTo} disabled={!!ready || !!work}>
          Export backup
        </button>
        <label className="text-button backup-import">
          Import backup
          <input
            type="file"
            multiple
            accept=".zip,.json,application/zip,application/json"
            className="visually-hidden-input"
            onChange={restore}
          />
        </label>
      </div>
      <p className="backup-note">Saved in parts? Select all the parts and the last file.</p>

      {ready && (
        <div className="backup-ready">
          <p className="backup-message">
            <strong>Your backup is ready, but not saved yet.</strong> {formatBytes(ready.file.size)}
          </p>
          <div className="backup-actions">
            <button
              type="button"
              className="text-button"
              onClick={() => {
                forget();
                release.current = env.download(ready.file);
              }}
            >
              Save file
            </button>
            {env.share?.can(ready.file) && (
              <button
                type="button"
                className="text-button"
                onClick={() => {
                  // Closing the share sheet is not an error, and the copy stays either way.
                  void env.share?.send(ready.file).catch(() => undefined);
                }}
              >
                Share
              </button>
            )}
            {ready.file.size > partSize && (
              <button type="button" className="text-button" onClick={() => void saveInParts(ready.file)}>
                Save in parts
              </button>
            )}
          </div>
          <p className="backup-note">Check Downloads in Files before you delete the copy here.</p>
          <button type="button" className="text-button" onClick={() => void discardCopy(ready.file.name)}>
            I saved it. Delete the copy here
          </button>
        </div>
      )}

      {feedback.alert && (
        <p role="alert" className="backup-message backup-alert">
          {feedback.alert}
        </p>
      )}
      {feedback.status && (
        <p role="status" className="backup-message">
          {feedback.status}
        </p>
      )}
      {!!missing && <p className="backup-message backup-alert">{without(missing)}</p>}

      {work &&
        createPortal(
          // Over everything: any change to the library stops a backup, so the person stays here.
          <div
            onClick={(e) => e.stopPropagation()}
            onClickCapture={(e) => {
              // A tap beside the panel must not cancel.
              if (e.target === e.currentTarget.firstElementChild) e.stopPropagation();
            }}
            onKeyDown={(e) => e.stopPropagation()}
          >
            <Sheet open title={work.title} doneLabel="Cancel" onClose={() => running.current?.abort()}>
              <div className="backup backup-work">
                {waiting ? (
                  <>
                    <p className="backup-message">
                      {waiting.part === 'last' ? 'Save the last file to finish your backup.' : `Part ${waiting.part}`}
                    </p>
                    <div className="backup-actions">
                      <button
                        type="button"
                        className="text-button"
                        onClick={() => {
                          forget();
                          release.current = env.download(waiting.file);
                          setWaiting({ ...waiting, tapped: true });
                        }}
                      >
                        {waiting.part === 'last' ? 'Save last file' : `Save part ${waiting.part}`}
                      </button>
                      {waiting.tapped && (
                        <button type="button" className="text-button" onClick={waiting.confirmed}>
                          {waiting.part === 'last' ? 'I saved the last file' : `I saved part ${waiting.part}`}
                        </button>
                      )}
                    </div>
                  </>
                ) : (
                  <>
                    <progress className="backup-progress" max={100} value={work.percent} aria-label={work.title} />
                    <p className="backup-note">
                      {work.percent !== undefined && `${work.percent}% · `}Keep TempoDojo open.
                    </p>
                  </>
                )}
              </div>
            </Sheet>
          </div>,
          document.body,
        )}
    </div>
  );
}
