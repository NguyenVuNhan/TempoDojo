import { useEffect, useId, useRef, useState } from 'react';
import { parseYoutubeId } from '@tempodojo/core-songlab';
import { Sheet } from '@tempodojo/ui-kit';
import { IMPORT_MESSAGES, SongImportError, type SongImportErrorCode } from './types';
import { videoTitle } from './video-title';

interface AddSongSheetProps {
  open: boolean;
  onClose: () => void;
  onAdd: (input: { url: string; title: string; bpm: null }) => Promise<void>;
  importFile: (file: File) => Promise<unknown>;
  fetchTitle?: (youtubeId: string, signal: AbortSignal) => Promise<string | null>;
}

const defaultFetchTitle = (id: string, signal: AbortSignal) => videoTitle(id, undefined, signal);

export function AddSongSheet(props: AddSongSheetProps) {
  return props.open ? <AddSongForm {...props} /> : null;
}

function AddSongForm({ onClose, onAdd, importFile, fetchTitle = defaultFetchTitle }: AddSongSheetProps) {
  const [url, setUrl] = useState('');
  const [title, setTitle] = useState('');
  const [phase, setPhase] = useState<'idle' | 'lookup' | 'manual' | 'saving'>('idle');
  const [error, setError] = useState<SongImportErrorCode | null>(null);
  const errorId = useId();
  const invalid = error === 'bad-youtube-link';
  const busy = phase === 'lookup' || phase === 'saving';
  const pending = useRef<AbortController | null>(null);

  useEffect(() => () => pending.current?.abort(), []);

  function close() {
    pending.current?.abort();
    onClose();
  }

  async function save(action: () => Promise<unknown>) {
    const controller = new AbortController();
    pending.current = controller;
    setPhase('saving');
    setError(null);
    try {
      await action();
    } catch (err) {
      if (!controller.signal.aborted) setPhase(phase === 'manual' ? 'manual' : 'idle');
      if (!(err instanceof SongImportError)) throw err;
      if (!controller.signal.aborted) setError(err.code);
      return;
    }
    if (!controller.signal.aborted) close();
  }

  async function changeLink(value: string, pasted: boolean) {
    if (busy) return;
    setUrl(value);
    setTitle('');
    setError(null);
    const id = parseYoutubeId(value);
    if (!id) {
      setPhase('idle');
      if (pasted) setError('bad-youtube-link');
      return;
    }

    const controller = new AbortController();
    pending.current = controller;
    setPhase('lookup');
    const found = await fetchTitle(id, controller.signal).catch(() => null);
    if (controller.signal.aborted) return;
    if (found) {
      await save(() => onAdd({ url: value, title: found, bpm: null }));
    } else {
      setPhase('manual');
    }
  }

  return (
    <Sheet open title="Add a song" onClose={close} doneLabel="Cancel">
      <form onSubmit={(event) => {
        event.preventDefault();
        if (busy) return;
        if (phase === 'manual') void save(() => onAdd({ url, title, bpm: null }));
        else setError('bad-youtube-link');
      }}>
        <div className="field">
          <label className="num">
            <span>YouTube link</span>
            <input
              type="text"
              inputMode="url"
              placeholder="Paste a link"
              disabled={busy}
              aria-invalid={invalid}
              aria-describedby={invalid ? errorId : undefined}
              value={url}
              onPaste={(event) => {
                event.preventDefault();
                const { selectionStart, selectionEnd } = event.currentTarget;
                const text = event.clipboardData.getData('text/plain').replace(/[\r\n]/g, '');
                const value = url.slice(0, selectionStart ?? 0) + text + url.slice(selectionEnd ?? 0);
                void changeLink(value, true);
              }}
              onChange={(event) => void changeLink(event.target.value, false)}
            />
          </label>
        </div>
        {phase === 'lookup' && <p role="status">Getting the title…</p>}
        {error && <p role="alert" id={errorId} className="songs-error">{IMPORT_MESSAGES[error]}</p>}
        {phase === 'manual' && (
          <div className="field">
            <p className="songs-hint">The title could not be found. You can type one.</p>
            <label className="num">
              <span>Title</span>
              <input type="text" value={title} onChange={(event) => setTitle(event.target.value)} />
            </label>
            <button type="submit" className="songs-sheet-primary">Add video</button>
          </div>
        )}
        <div className="field">
          <label className="songs-add-btn">
            <input
              type="file"
              disabled={busy}
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (file && !busy) void save(() => importFile(file));
              }}
            />
            <span>Choose a file</span>
          </label>
          <p className="songs-hint">Guitar Pro, MusicXML or PDF</p>
        </div>
      </form>
    </Sheet>
  );
}
