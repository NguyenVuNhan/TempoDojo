import type { WorkerState } from '../types';

export function EmptyLibrary({
  worker,
  onChooseFile,
  onPasteLink,
}: {
  worker: WorkerState;
  onChooseFile: () => void;
  onPasteLink: () => void;
}) {
  return (
    <section className="empty-library">
      <h2>Add a song to get started.</h2>
      <p>
        We split it into vocals, drums, bass, guitar, piano and other, so you can mute the part you
        play, loop the hard bits and slow them down. It usually takes a few minutes.
      </p>
      <div className="empty-library-actions">
        <button type="button" className="primary" onClick={onChooseFile}>
          Choose a file
        </button>
        <button type="button" onClick={onPasteLink}>
          Paste a YouTube link
        </button>
      </div>
      {worker === 'away' && (
        <p className="empty-library-away">
          The PC is off right now. You can add songs already; they start when it&apos;s on.
        </p>
      )}
    </section>
  );
}
