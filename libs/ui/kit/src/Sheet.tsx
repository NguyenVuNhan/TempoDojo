import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode } from 'react';
import './sheet.css';

export interface SheetProps {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  doneLabel?: string;
}

/** Bottom sheet (side panel on wide screens): a labelled modal dialog that closes on Done, Escape or the backdrop. */
export function Sheet({ open, title, onClose, children, doneLabel = 'Done' }: SheetProps) {
  const titleId = useId();
  const panel = useRef<HTMLDivElement>(null);

  // Focus moves in on open and goes back to whatever opened the sheet on close.
  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement;
    panel.current?.focus();
    return () => {
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, [open]);

  // A control that vanishes or switches off drops the focus on the page behind; bring it back.
  useEffect(() => {
    if (open && document.activeElement === document.body) panel.current?.focus({ preventScroll: true });
  });

  const keepFocusInside = (e: KeyboardEvent<HTMLDivElement>) => {
    const items = [
      ...e.currentTarget.querySelectorAll<HTMLElement>(
        'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href]',
      ),
    ];
    if (items.length === 0) return;
    const first = items[0];
    const last = items[items.length - 1];
    const at = document.activeElement;
    if (e.shiftKey && (at === first || at === e.currentTarget)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && at === last) {
      e.preventDefault();
      first.focus();
    }
  };

  if (!open) return null;
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div
        ref={panel}
        className="sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Escape') onClose();
          if (e.key === 'Tab') keepFocusInside(e);
        }}
      >
        <header className="sheet-head">
          <h2 id={titleId}>{title}</h2>
          <button type="button" className="sheet-done" onClick={onClose}>
            {doneLabel}
          </button>
        </header>
        <div className="sheet-body">{children}</div>
      </div>
    </div>
  );
}
