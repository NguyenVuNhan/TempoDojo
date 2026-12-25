import { useEffect, useRef, useState } from 'react';
import { IconButton } from '../Icon';

export function SongMenu({
  title,
  disabled,
  onRename,
  onDelete,
}: {
  title: string;
  disabled: boolean;
  onRename: () => void;
  onDelete: (opener: HTMLButtonElement) => void;
}) {
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;

    const panel = panelRef.current;
    if (panel && panel.getBoundingClientRect().bottom > window.innerHeight) {
      panel.scrollIntoView?.({ block: 'nearest' });
    }

    const onPointerDown = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setOpen(false);
    };

    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [open]);

  return (
    <div
      className="song-menu"
      ref={menuRef}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onMouseDown={(event) => {
        // Keep focus inside until the click, including in Safari.
        if (open) event.preventDefault();
      }}
      onKeyDown={(event) => {
        if (open && event.key === 'Escape') {
          event.preventDefault();
          setOpen(false);
          buttonRef.current?.focus();
        }
      }}
    >
      <IconButton
        ref={buttonRef}
        icon="more"
        label={`More for ${title}`}
        disabled={disabled}
        aria-expanded={open}
        onClick={(event) => {
          event.currentTarget.focus();
          setOpen((prev) => !prev);
        }}
      />
      {open && (
        <div className="menu-list" ref={panelRef}>
          <button
            type="button"
            aria-label={`Rename ${title}`}
            onClick={() => {
              setOpen(false);
              onRename();
            }}
          >
            Rename
          </button>
          <button
            type="button"
            aria-label={`Delete ${title}`}
            onClick={() => {
              setOpen(false);
              if (buttonRef.current) onDelete(buttonRef.current);
            }}
          >
            Delete
          </button>
        </div>
      )}
    </div>
  );
}
