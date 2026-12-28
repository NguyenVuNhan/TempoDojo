import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { parseYoutubeId } from '@tempodojo/core-songlab';
import { Sheet } from '@tempodojo/ui-kit';
import { IMPORT_MESSAGES, SongImportError } from './types';
import { videoTitle } from './video-title';

const TITLE_DELAY_MS = 300;
const defaultFetchTitle = (youtubeId: string, signal?: AbortSignal) =>
  videoTitle(youtubeId, undefined, signal);

export interface AddYoutubeSheetProps {
  open: boolean;
  onClose: () => void;
  onAdd: (input: { url: string; title: string; bpm: number | null }) => Promise<void>;
  withStem?: boolean;
  fetchTitle?: (youtubeId: string, signal?: AbortSignal) => Promise<string | null>;
}

/** Modal sheet for adding a YouTube song link with optional title and BPM. */
export function AddYoutubeSheet({
  open,
  onClose,
  onAdd,
  withStem = false,
  fetchTitle = defaultFetchTitle,
}: AddYoutubeSheetProps) {
  const [url, setUrl] = useState('');
  const [title, setTitle] = useState('');
  const [bpmInput, setBpmInput] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [askingTitle, setAskingTitle] = useState(false);
  const errorId = useId();
  const linkRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const titleSourceRef = useRef<'none' | 'auto' | 'user'>('none');
  const fetchTitleRef = useRef(fetchTitle);
  fetchTitleRef.current = fetchTitle;

  const youtubeId = open ? parseYoutubeId(url) : null;

  const stopTitleLookup = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (abortRef.current !== null) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    setAskingTitle(false);
  }, []);

  useEffect(() => {
    stopTitleLookup();

    if (titleSourceRef.current === 'auto') {
      titleSourceRef.current = 'none';
      setTitle('');
    }

    if (!open || !youtubeId) return;

    let cancelled = false;
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      if (cancelled) return;
      const controller = new AbortController();
      abortRef.current = controller;
      setAskingTitle(true);

      void fetchTitleRef
        .current(youtubeId, controller.signal)
        .then((found) => {
          if (cancelled || controller.signal.aborted) return;
          if (titleSourceRef.current !== 'user') {
            if (found) {
              titleSourceRef.current = 'auto';
              setTitle(found);
            } else {
              titleSourceRef.current = 'none';
              setTitle('');
            }
          }
        })
        .catch(() => {
          // Ignore lookup failures so the person can type a title or save as-is.
        })
        .finally(() => {
          if (abortRef.current === controller) {
            abortRef.current = null;
          }
          if (!cancelled) {
            setAskingTitle(false);
          }
        });
    }, TITLE_DELAY_MS);

    return () => {
      cancelled = true;
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      if (abortRef.current !== null) {
        abortRef.current.abort();
        abortRef.current = null;
      }
    };
  }, [open, youtubeId, stopTitleLookup]);

  const reset = () => {
    stopTitleLookup();
    titleSourceRef.current = 'none';
    setUrl('');
    setTitle('');
    setBpmInput('');
    setError(null);
  };

  const handleClose = () => {
    reset();
    onClose();
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    stopTitleLookup();
    setError(null);
    const trimmedBpm = bpmInput.trim();
    const parsedBpm = trimmedBpm === '' ? null : Number(trimmedBpm);
    try {
      await onAdd({
        url,
        title,
        bpm: parsedBpm !== null && Number.isFinite(parsedBpm) ? parsedBpm : null,
      });
      reset();
      onClose();
    } catch (err) {
      if (err instanceof SongImportError) {
        setError(IMPORT_MESSAGES[err.code]);
        linkRef.current?.focus();
      } else {
        throw err;
      }
    }
  };

  return (
    <Sheet open={open} title="Add a YouTube video" onClose={handleClose} doneLabel="Cancel">
      <form onSubmit={handleSubmit}>
        <div className="field">
          <label className="num">
            <span>Link</span>
            <input
              type="text"
              inputMode="url"
              ref={linkRef}
              aria-invalid={error !== null}
              aria-describedby={error ? errorId : undefined}
              value={url}
              onChange={(e) => setUrl(e.target.value)}
            />
          </label>
        </div>

        <div className="field">
          <label className="num">
            <span>Title</span>
            <input
              type="text"
              placeholder={askingTitle ? 'Getting the title…' : undefined}
              value={title}
              onChange={(e) => {
                titleSourceRef.current = 'user';
                setTitle(e.target.value);
              }}
            />
          </label>
        </div>

        <div className="field">
          <label className="num">
            <span>Song BPM (optional)</span>
            <input
              type="number"
              inputMode="numeric"
              min={1}
              value={bpmInput}
              onChange={(e) => setBpmInput(e.target.value)}
            />
          </label>
          <p className="songs-hint">
            {withStem
              ? 'STEM fills this in when it has finished the song.'
              : 'Only needed for a count-in before each loop.'}
          </p>
        </div>

        {error && (
          <p role="alert" id={errorId} className="songs-error">
            {error}
          </p>
        )}

        <button type="submit" className="songs-sheet-primary">
          Add video
        </button>
      </form>
    </Sheet>
  );
}
