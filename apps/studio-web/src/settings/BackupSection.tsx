import { readBytes } from '../platform/readBytes';
import { lazy, Suspense, useState, type ChangeEvent } from 'react';
import { BackupError, type ArchivePort, type BackupData } from '@tempodojo/storage';
import { IMPORT_MESSAGES } from '../songs/types';
import './backup.css';

// Pure, so that a build without the flag drops the screen altogether.
const BackupFiles = /* @__PURE__ */ lazy(() => import('./BackupFiles').then(
  (m) => ({ default: m.BackupFiles }),
  () => ({ default: NotLoaded }),
));

function NotLoaded(_: unknown) {
  return <p role="alert" className="backup-message backup-alert">{IMPORT_MESSAGES['not-loaded']}</p>;
}

export interface BackupSectionProps {
  hasAudio?: boolean;
  /** Streaming backup with music, used in trial builds only until step 10. */
  archive?: ArchivePort;
  exportBackup: () => Promise<Uint8Array>;
  readBackup: (zip: Uint8Array) => Promise<BackupData>;
  importBackup: (data: BackupData) => Promise<void>;
  onImported: () => void;
  confirm?: (message: string) => boolean;
  download?: (bytes: Uint8Array, filename: string) => void;
  now?: () => number;
}

type Feedback =
  | { kind: 'alert'; message: string }
  | { kind: 'status'; message: string };

const ERROR_MESSAGES: Record<BackupError['code'], string> = {
  'not-a-backup': 'That file is not a TempoDojo backup. Nothing was changed.',
  'newer-version':
    'That backup comes from a newer version of TempoDojo. Update the app, then try again. Nothing was changed.',
  'no-room': "There isn't enough room. Free up space and try again. Nothing was changed.",
  corrupt: 'That backup file is damaged and cannot be read. Nothing was changed.',
};

function defaultConfirm(message: string): boolean {
  return window.confirm(message);
}

function defaultDownload(bytes: Uint8Array, filename: string): void {
  const blob = new Blob([new Uint8Array(bytes)], { type: 'application/zip' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function formatLocalDate(timestamp: number): string {
  const d = new Date(timestamp);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function errorMessage(err: unknown): string {
  if (err instanceof BackupError) {
    return ERROR_MESSAGES[err.code] ?? ERROR_MESSAGES.corrupt;
  }
  return ERROR_MESSAGES.corrupt;
}

/** Export and import controls for TempoDojo backup archives. */
export function BackupSection(props: BackupSectionProps) {
  const { archive, onImported, confirm, now } = props;
  if (import.meta.env.VITE_AUDIO_FILES === '1' && archive) {
    return (
      <Suspense fallback={null}>
        <BackupFiles archive={archive} onImported={onImported} confirm={confirm} now={now} />
      </Suspense>
    );
  }
  return <SingleFileBackup {...props} />;
}

function SingleFileBackup({
  hasAudio = false,
  exportBackup,
  readBackup,
  importBackup,
  onImported,
  confirm = defaultConfirm,
  download = defaultDownload,
  now = Date.now,
}: BackupSectionProps) {
  const [feedback, setFeedback] = useState<Feedback | null>(null);

  const handleExport = async () => {
    setFeedback(null);
    const bytes = await exportBackup();
    download(bytes, `tempodojo-backup-${formatLocalDate(now())}.zip`);
  };

  const handleImport = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    setFeedback(null);
    const bytes = await readBytes(file);

    let data: BackupData;
    try {
      data = await readBackup(bytes);
    } catch (err) {
      setFeedback({ kind: 'alert', message: errorMessage(err) });
      return;
    }

    const date = new Date(data.exportedAt).toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });

    if (!confirm(`Replace everything on this device with the backup from ${date}?`)) {
      return;
    }

    await importBackup(data);
    onImported();
    setFeedback({ kind: 'status', message: 'Backup restored.' });
  };

  return (
    <div className="backup">
      <h3 className="field-label">Backup</h3>
      <p className="backup-note">
        {hasAudio
          ? <>Progress, practice log, presets, settings, scores and PDFs. <strong>Music is not included yet. Keep your originals.</strong></>
          : 'Progress, practice log, presets, settings and your song files, in one file.'}
      </p>
      <div className="backup-actions">
        <button type="button" className="text-button" onClick={handleExport}>
          Export backup
        </button>
        <label className="text-button backup-import">
          Import backup
          <input
            type="file"
            accept=".zip,application/zip"
            className="visually-hidden-input"
            onChange={handleImport}
          />
        </label>
      </div>
      {feedback?.kind === 'alert' && (
        <p role="alert" className="backup-message backup-alert">
          {feedback.message}
        </p>
      )}
      {feedback?.kind === 'status' && (
        <p role="status" className="backup-message backup-status">
          {feedback.message}
        </p>
      )}
    </div>
  );
}
