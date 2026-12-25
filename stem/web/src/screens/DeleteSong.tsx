import { useId, useLayoutEffect, useRef, useState } from 'react';
import { api, SignedOut } from '../api';
import { DELETED, type Song } from '../types';

function stillThere(people: string[]): string {
  if (people.length === 0) return '';
  const last = people[people.length - 1];
  const names = people.length === 1 ? last : `${people.slice(0, -1).join(', ')} and ${last}`;
  return ` ${names} still ${people.length === 1 ? 'has' : 'have'} this song on their list.`;
}

export function DeleteSong({
  song,
  onCancel,
  onDeleted,
}: {
  song: Song;
  onCancel: () => void;
  onDeleted: () => void;
}) {
  const labelId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const messageRef = useRef<HTMLParagraphElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const deleteRef = useRef<HTMLButtonElement>(null);
  const active = useRef(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useLayoutEffect(() => {
    const dialog = dialogRef.current!;
    active.current = true;
    if (typeof dialog.showModal === 'function') dialog.showModal();
    if (!dialog.open) dialog.setAttribute('open', '');
    cancelRef.current?.focus();
    return () => {
      active.current = false;
      if (typeof dialog.close === 'function') dialog.close();
      if (dialog.open) dialog.removeAttribute('open');
    };
  }, []);

  useLayoutEffect(() => {
    if (deleting) messageRef.current?.focus();
    else if (error) deleteRef.current?.focus();
  }, [deleting, error]);

  const cancel = () => {
    if (!deleting) onCancel();
  };

  const confirm = async () => {
    if (deleting) return;
    setDeleting(true);
    setError(null);
    try {
      await api.remove(song.id);
    } catch (err: unknown) {
      if (!active.current) return;
      if (err instanceof SignedOut) {
        onCancel();
        return;
      }
      if (!(err instanceof Error) || err.message !== DELETED) {
        setError(err instanceof Error && err.message ? err.message : 'Could not delete song.');
        setDeleting(false);
        return;
      }
    }
    if (active.current) onDeleted();
  };

  return (
    <dialog
      className="dialog delete-song"
      ref={dialogRef}
      aria-modal="true"
      aria-labelledby={labelId}
      onCancel={(event) => {
        event.preventDefault();
        cancel();
      }}
      onClick={(event) => {
        if (event.target !== event.currentTarget) return;
        const bounds = event.currentTarget.getBoundingClientRect();
        if (event.clientX < bounds.left || event.clientX >= bounds.right ||
            event.clientY < bounds.top || event.clientY >= bounds.bottom) cancel();
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          cancel();
        }
        if (event.key !== 'Tab') return;
        const first = cancelRef.current;
        const last = deleteRef.current;
        if (deleting || (event.shiftKey ? event.target !== last : event.target !== first)) {
          event.preventDefault();
          if (!deleting) (event.shiftKey ? last : first)?.focus();
        }
      }}
    >
      <p id={labelId} className="dialog-message" ref={messageRef} tabIndex={-1}>
        {`Delete "${song.title}"? This removes the song and everyone's settings for it.${stillThere(song.people ?? [])}`}
      </p>
      {error && <p className="delete-song-error" role="alert">{error}</p>}
      <div className="dialog-actions">
        <button type="button" ref={cancelRef} onClick={cancel} disabled={deleting}>
          Cancel
        </button>
        <button type="button" className="danger" ref={deleteRef} onClick={() => void confirm()} disabled={deleting}>
          Delete
        </button>
      </div>
    </dialog>
  );
}
