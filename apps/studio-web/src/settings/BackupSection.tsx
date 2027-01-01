import { lazy, Suspense } from 'react';
import { IMPORT_MESSAGES } from '../songs/types';
import type { BackupFilesProps } from './BackupFiles';
import './backup.css';

// Fetched when Settings first opens, so that the start file stays small.
const BackupFiles = lazy(() => import('./BackupFiles').then(
  (m) => ({ default: m.BackupFiles }),
  () => ({ default: NotLoaded }),
));

function NotLoaded(_: unknown) {
  return <p role="alert" className="backup-message backup-alert">{IMPORT_MESSAGES['not-loaded']}</p>;
}

/** Export and import of TempoDojo backups. */
export function BackupSection(props: BackupFilesProps) {
  return (
    <Suspense fallback={null}>
      <BackupFiles {...props} />
    </Suspense>
  );
}
