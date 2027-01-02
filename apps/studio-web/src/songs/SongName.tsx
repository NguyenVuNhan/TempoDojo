import { useEffect, useRef, useState } from 'react';
import { Sheet } from '@tempodojo/ui-kit';
import './song-player.css';

const MAX_TITLE_LENGTH = 200;

export interface SongNameProps {
  title: string;
  onRename: (title: string) => void | Promise<void>;
  onOpenRename?: () => void;
}

/** Song heading button that opens a modal sheet to rename the song. */
export function SongName({ title, onRename, onOpenRename }: SongNameProps) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <h1 className="song-name" aria-label={title}>
        <button
          type="button"
          className="song-name-button"
          aria-label={`Rename ${title}`}
          title={title}
          onClick={() => {
            onOpenRename?.();
            setOpen(true);
          }}
        >
          <span className="song-name-text">{title}</span>
        </button>
      </h1>
      {open && (
        <RenameSongSheet
          title={title}
          onClose={() => setOpen(false)}
          onSave={(next) => {
            setOpen(false);
            if (next !== title) void onRename(next);
          }}
        />
      )}
    </>
  );
}

interface RenameSongSheetProps {
  title: string;
  onClose: () => void;
  onSave: (title: string) => void;
}

function RenameSongSheet({ title, onClose, onSave }: RenameSongSheetProps) {
  const [draft, setDraft] = useState(title);
  const inputRef = useRef<HTMLInputElement>(null);

  // Runs after child Sheet's mount effect so the field keeps focus and starts selected.
  useEffect(() => {
    inputRef.current?.focus({ preventScroll: true });
    inputRef.current?.select();
  }, []);

  const trimmed = draft.trim();
  const canSave = trimmed.length > 0;

  return (
    <Sheet open title="Rename song" onClose={onClose} doneLabel="Cancel">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!canSave) return;
          onSave(trimmed);
        }}
      >
        <div className="field">
          <label className="num">
            <span>Name</span>
            <input
              ref={inputRef}
              type="text"
              maxLength={MAX_TITLE_LENGTH}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
            />
          </label>
        </div>
        <button type="submit" className="song-name-save" disabled={!canSave}>
          Save
        </button>
      </form>
    </Sheet>
  );
}
