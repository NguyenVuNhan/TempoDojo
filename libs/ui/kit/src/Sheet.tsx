import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { useAboveKeyboard } from './useAboveKeyboard';
import './sheet.css';

export interface SheetProps {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  doneLabel?: string;
  /** Render inline inside the container without a backdrop, modal state, or focus trap. */
  docked?: boolean;
  /** Optional controls shown in the header before Done. */
  actions?: ReactNode;
}

/** Bottom sheet (side panel on wide screens, or docked inline): a labelled dialog that closes on Done or Escape. */
export function Sheet({
  open,
  title,
  onClose,
  children,
  doneLabel = 'Done',
  docked = false,
  actions,
}: SheetProps) {
  const titleId = useId();
  const panel = useRef<HTMLDivElement>(null);
  const backdrop = useRef<HTMLDivElement>(null);
  useAboveKeyboard(backdrop, open && !docked);

  // Focus moves in on open and goes back to whatever opened the sheet on close.
  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement;
    panel.current?.focus({ preventScroll: true });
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

  const dialog = (
    <div
      ref={panel}
      className={docked ? 'sheet sheet-docked' : 'sheet'}
      data-docked={docked ? 'true' : undefined}
      role="dialog"
      aria-modal={docked ? undefined : 'true'}
      aria-labelledby={titleId}
      tabIndex={-1}
      onClick={docked ? undefined : (e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          // Closing can install a fullscreen listener before this key reaches window.
          e.preventDefault();
          onClose();
        }
        if (!docked && e.key === 'Tab') keepFocusInside(e);
      }}
    >
      <header className="sheet-head">
        <h2 id={titleId}>{title}</h2>
        {actions ? (
          <div className="sheet-head-actions">
            {actions}
            <button type="button" className="sheet-done" onClick={onClose}>
              {doneLabel}
            </button>
          </div>
        ) : (
          <button type="button" className="sheet-done" onClick={onClose}>
            {doneLabel}
          </button>
        )}
      </header>
      <div className="sheet-body">{children}</div>
    </div>
  );

  if (docked) return dialog;
  return (
    <div ref={backdrop} className="sheet-backdrop" onClick={onClose}>
      {dialog}
    </div>
  );
}
