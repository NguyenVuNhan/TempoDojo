import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { IconButton } from '../Icon';

export function AddLink({
  onAdd,
  onClose,
}: {
  onAdd: (link: string) => Promise<boolean>;
  onClose: () => void;
}) {
  const [link, setLink] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = link.trim();
    if (!trimmed || submitting) return;
    setSubmitting(true);
    try {
      const ok = await onAdd(trimmed);
      if (!mountedRef.current) return;
      if (ok) {
        onClose();
      } else {
        setSubmitting(false);
      }
    } catch {
      if (mountedRef.current) setSubmitting(false);
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLFormElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      onClose();
    }
  };

  return (
    <form className="library-link" onSubmit={(event) => void handleSubmit(event)} onKeyDown={handleKeyDown}>
      <input
        type="text"
        aria-label="YouTube link"
        placeholder="Paste a YouTube link"
        inputMode="url"
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        autoFocus
        value={link}
        onChange={(event) => setLink(event.target.value)}
      />
      <IconButton
        icon="add"
        label="Add this song"
        type="submit"
        disabled={submitting || !link.trim()}
      />
    </form>
  );
}
