import { useEffect, useId, useRef, useState } from 'react';
import { parseYoutubeId } from '@tempodojo/core-songlab';
import { Sheet } from '@tempodojo/ui-kit';
import { DuplicateAudioError } from '@tempodojo/storage';
import { audioEnabled } from './audio-import';
import { IMPORT_MESSAGES, SongImportError } from './types';
import { videoTitle } from './video-title';

interface AddSongSheetProps {
  open: boolean;
  onClose: () => void;
  onAdd: (input: { url: string; title: string; bpm: null }) => Promise<void>;
  importFile: (file: File, signal?: AbortSignal) => Promise<unknown>;
  onExisting?: (id: string) => void;
  fetchTitle?: (youtubeId: string, signal: AbortSignal) => Promise<string | null>;
}

const defaultFetchTitle = (id: string, signal: AbortSignal) => videoTitle(id, undefined, signal);

export function AddSongSheet(props: AddSongSheetProps) {
  return props.open ? <AddSongForm {...props} /> : null;
}

function AddSongForm({ onClose, onAdd, importFile, onExisting, fetchTitle = defaultFetchTitle }: AddSongSheetProps) {
  const audio = audioEnabled();
  const [duplicate, setDuplicate] = useState<string | null>(null);
  const [url, setUrl] = useState('');
  const [title, setTitle] = useState('');
  const [phase, setPhase] = useState<'idle' | 'lookup' | 'manual' | 'saving' | 'reading'>('idle');
  const [error, setError] = useState<string | null>(null);
  const errorId = useId();
  const invalid = error === IMPORT_MESSAGES['bad-youtube-link'];
  const busy = phase === 'lookup' || phase === 'saving' || phase === 'reading';
  const pending = useRef<AbortController | null>(null);

  useEffect(() => () => pending.current?.abort(), []);

  function close() {
    pending.current?.abort();
    onClose();
  }

  async function save(action: (signal: AbortSignal) => Promise<unknown>, reading = false) {
    const controller = new AbortController();
    pending.current = controller;
    setPhase(reading ? 'reading' : 'saving');
    setError(null);
    setDuplicate(null);
    try {
      await action(controller.signal);
    } catch (err) {
      if (controller.signal.aborted) return;
      setPhase(phase === 'manual' ? 'manual' : 'idle');
      if (err instanceof DuplicateAudioError) setDuplicate(err.songId);
      else if (err instanceof SongImportError) setError(err.message);
      else if (reading) setError(IMPORT_MESSAGES['unreadable-audio']);
      else throw err;
      return;
    }
    if (!controller.signal.aborted) close();
  }

  async function changeLink(value: string, pasted: boolean) {
    if (busy) return;
    setDuplicate(null);
    setUrl(value);
    setTitle('');
    setError(null);
    const id = parseYoutubeId(value);
    if (!id) {
      setPhase('idle');
      if (pasted) setError(IMPORT_MESSAGES['bad-youtube-link']);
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
        else setError(IMPORT_MESSAGES['bad-youtube-link']);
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
        {phase === 'reading' && <p role="status">Reading file…</p>}
        {error && <p role="alert" id={errorId} className="songs-error">{error}</p>}
        {duplicate && onExisting && (
          <button type="button" className="songs-sheet-primary" onClick={() => {
            close();
            onExisting(duplicate);
          }}>Open existing song</button>
        )}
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
                if (file && !busy) void save((signal) => audio ? importFile(file, signal) : importFile(file), audio);
              }}
            />
            <span>Choose a file</span>
          </label>
          <p className="songs-hint">{audio ? 'MP3, WAV, Guitar Pro, MusicXML or PDF' : 'Guitar Pro, MusicXML or PDF'}</p>
        </div>
      </form>
    </Sheet>
  );
}
