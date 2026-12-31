import { useEffect, useRef, useState } from 'react';
import { IMPORT_MESSAGES, SongImportError, type SongLibrary } from './types';

interface Props {
  library: SongLibrary;
  songId: string;
  onSaved: () => void;
}

export function ChooseOriginal({ library, songId, onSaved }: Props) {
  const pending = useRef<AbortController | null>(null);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => () => pending.current?.abort(), []);

  async function choose(file: File) {
    if (!library.relink || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setError('');
    setReading(true);
    try {
      await library.relink(songId, file, controller.signal);
      if (!controller.signal.aborted) onSaved();
    } catch (err) {
      if (!controller.signal.aborted) {
        setError(err instanceof SongImportError ? err.message : IMPORT_MESSAGES['wrong-original']);
      }
    } finally {
      pending.current = null;
      setReading(false);
    }
  }

  return (
    <div className="song-split">
      {reading ? <>
        <p role="status">Reading file…</p>
        <button type="button" className="text-button" onClick={() => pending.current?.abort()}>Cancel</button>
      </> : <>
        <p>Choose the original recording to play this song.</p>
        <label className="songs-add-btn">
          <input type="file" onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) void choose(file);
          }} />
          Choose original
        </label>
        {error && <p role="alert">{error}</p>}
      </>}
    </div>
  );
}
