import { useId, useRef, useState, type FormEvent, type JSX } from 'react';
import { StemError } from '@tempodojo/stem-player';
import { Sheet } from '@tempodojo/ui-kit';
import type { Stem } from '../stem/types';
import './code.css';

const TURN_OFF_CONFIRM =
  'Turn this off on this device? You need the code to turn it on again.';
const UNREACHABLE_MESSAGE =
  "STEM can't be reached right now. Try again in a minute.";

function defaultConfirm(message: string): boolean {
  return window.confirm(message);
}

function stemErrorMessage(err: unknown): string {
  if (err instanceof StemError && err.kind === 'refused') {
    return err.message;
  }
  return UNREACHABLE_MESSAGE;
}

/** Also opened from the player. onDone is called after a successful activation. */
export function CodeSheet({
  open,
  stem,
  onClose,
  onDone,
}: {
  open: boolean;
  stem: Stem;
  onClose: () => void;
  onDone?: () => void;
}): JSX.Element {
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const errorId = useId();
  const inputRef = useRef<HTMLInputElement>(null);

  const reset = () => {
    setCode('');
    setError(null);
  };

  const handleClose = () => {
    reset();
    onClose();
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const trimmed = code.trim();
    if (trimmed === '') {
      setError('Type the code you were given.');
      inputRef.current?.focus();
      return;
    }

    setError(null);
    setBusy(true);
    try {
      await stem.activate(trimmed);
      reset();
      onClose();
      onDone?.();
    } catch (err) {
      setError(stemErrorMessage(err));
      inputRef.current?.focus();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet open={open} title="Activation code" onClose={handleClose} doneLabel="Cancel">
      <form onSubmit={handleSubmit}>
        <div className="field">
          <label className="num">
            <span>Code</span>
            <input
              type="text"
              ref={inputRef}
              autoCapitalize="characters"
              autoComplete="off"
              spellCheck={false}
              aria-invalid={error !== null}
              aria-describedby={error ? errorId : undefined}
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
          </label>
        </div>

        <p className="backup-note">
          The person who gave you this code can see which songs you split and how often you play them.
        </p>

        {error && (
          <p role="alert" id={errorId} className="songs-error">
            {error}
          </p>
        )}

        <button type="submit" className="songs-sheet-primary" disabled={busy}>
          Activate
        </button>
      </form>
    </Sheet>
  );
}

/** Settings row showing this device's activation code status and actions. */
export function CodeSection({
  stem,
  confirm = defaultConfirm,
}: {
  stem: Stem;
  confirm?: (message: string) => boolean;
}): JSX.Element {
  const [sheetOpen, setSheetOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [turningOff, setTurningOff] = useState(false);

  const openSheet = () => {
    setError(null);
    setSheetOpen(true);
  };

  const handleTurnOff = async () => {
    if (turningOff) return;
    setError(null);
    if (!confirm(TURN_OFF_CONFIRM)) return;

    setTurningOff(true);
    try {
      await stem.turnOff();
    } catch (err) {
      setError(stemErrorMessage(err));
    } finally {
      setTurningOff(false);
    }
  };

  return (
    <div className="code-section">
      <h3 className="field-label">Activation code</h3>
      {stem.access.kind === 'on' && (
        <p className="backup-note">Active for {stem.access.name}.</p>
      )}
      {stem.access.kind === 'signed-out' && (
        <p className="backup-note">This device is no longer active.</p>
      )}
      {stem.access.kind !== 'loading' && (
        <div className="code-actions">
          <button type="button" className="text-button" onClick={openSheet}>
            Enter a code
          </button>
          {stem.access.kind === 'on' && (
            <button
              type="button"
              className="text-button"
              disabled={turningOff}
              onClick={handleTurnOff}
            >
              Turn off on this device
            </button>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="backup-message backup-alert">
          {error}
        </p>
      )}
      <CodeSheet open={sheetOpen} stem={stem} onClose={() => setSheetOpen(false)} />
    </div>
  );
}
