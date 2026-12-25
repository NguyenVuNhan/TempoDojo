import { useEffect, useRef, useState, type FormEvent } from 'react';
import { accounts, type PersonRow } from '../accounts';
import { IconButton } from '../Icon';

type LinkInfo = {
  id: number;
  name: string;
  link: string;
};

type PendingAction =
  | { kind: 'link'; person: PersonRow }
  | { kind: 'remove'; person: PersonRow };

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

export function People({ onBack }: { onBack: () => void }) {
  const [people, setPeople] = useState<PersonRow[]>([]);
  const [name, setName] = useState('');
  const [adding, setAdding] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [linkInfo, setLinkInfo] = useState<LinkInfo | null>(null);
  const [copied, setCopied] = useState(false);
  const [pending, setPending] = useState<PendingAction | null>(null);
  const [confirming, setConfirming] = useState(false);

  const linkInputRef = useRef<HTMLInputElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    void accounts
      .people()
      .then((list) => {
        if (!cancelled && mountedRef.current) setPeople(list);
      })
      .catch((err: unknown) => {
        if (!cancelled && mountedRef.current) {
          setError(errorMessage(err, 'Could not load people.'));
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (pending) cancelRef.current?.focus();
  }, [pending]);

  useEffect(() => {
    if (!pending) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !confirming) {
        event.preventDefault();
        setPending(null);
        const prev = returnFocusRef.current;
        returnFocusRef.current = null;
        if (prev?.isConnected) prev.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pending, confirming]);

  const openDialog = (action: PendingAction) => {
    returnFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setPending(action);
  };

  const closeDialog = (restoreFocus: boolean) => {
    setPending(null);
    const prev = returnFocusRef.current;
    returnFocusRef.current = null;
    if (restoreFocus && prev?.isConnected) prev.focus();
  };

  const showLink = (person: PersonRow, link: string) => {
    setLinkInfo({ id: person.id, name: person.name, link });
    setCopied(false);
  };

  const handleAdd = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || adding) return;
    setAdding(true);
    setError(null);
    try {
      const result = await accounts.addPerson(trimmed);
      if (!mountedRef.current) return;
      setPeople((prev) => [...prev, result.person]);
      setName('');
      showLink(result.person, result.link);
    } catch (err: unknown) {
      if (!mountedRef.current) return;
      setError(errorMessage(err, 'Could not add person.'));
    } finally {
      if (mountedRef.current) setAdding(false);
    }
  };

  const createLink = async (person: PersonRow) => {
    setBusyId(person.id);
    setError(null);
    try {
      const result = await accounts.newLink(person.id);
      if (!mountedRef.current) return;
      showLink(person, result.link);
    } catch (err: unknown) {
      if (!mountedRef.current) return;
      setError(errorMessage(err, 'Could not make a new link.'));
    } finally {
      if (mountedRef.current) setBusyId(null);
    }
  };

  const handleNewLinkClick = (person: PersonRow) => {
    if (person.joined) {
      openDialog({ kind: 'link', person });
    } else {
      void createLink(person);
    }
  };

  const handleConfirm = async () => {
    if (!pending || confirming) return;
    const action = pending;
    setConfirming(true);
    setError(null);
    try {
      if (action.kind === 'link') {
        const result = await accounts.newLink(action.person.id);
        if (!mountedRef.current) return;
        showLink(action.person, result.link);
        closeDialog(false);
      } else {
        await accounts.removePerson(action.person.id);
        if (!mountedRef.current) return;
        setPeople((prev) => prev.filter((item) => item.id !== action.person.id));
        setLinkInfo((prev) => (prev?.id === action.person.id ? null : prev));
        closeDialog(false);
      }
    } catch (err: unknown) {
      if (!mountedRef.current) return;
      setError(
        errorMessage(
          err,
          action.kind === 'link' ? 'Could not make a new link.' : 'Could not remove person.',
        ),
      );
      closeDialog(false);
    } finally {
      if (mountedRef.current) setConfirming(false);
    }
  };

  const handleCopy = async () => {
    if (!linkInfo) return;
    try {
      if (!navigator.clipboard?.writeText) {
        throw new Error('Clipboard unavailable');
      }
      await navigator.clipboard.writeText(linkInfo.link);
      if (mountedRef.current) setCopied(true);
    } catch {
      const input = linkInputRef.current;
      if (input) {
        input.focus();
        input.select();
      }
    }
  };

  return (
    <main className="people">
      <header className="people-header">
        <IconButton icon="back" label="Back to library" onClick={onBack} />
        <h1>People</h1>
      </header>

      {error && <div role="alert">{error}</div>}

      <form className="people-add" onSubmit={(event) => void handleAdd(event)}>
        <label htmlFor="people-name">Name</label>
        <input
          id="people-name"
          type="text"
          value={name}
          onChange={(event) => setName(event.target.value)}
          disabled={adding}
        />
        <button type="submit" disabled={adding || !name.trim()}>
          Add person
        </button>
      </form>

      {linkInfo && (
        <div className="link-panel" role="status">
          <p>{`Send this link to ${linkInfo.name}. It works once, for 7 days.`}</p>
          <label htmlFor="people-link">Link</label>
          <input
            ref={linkInputRef}
            id="people-link"
            type="text"
            readOnly
            value={linkInfo.link}
          />
          <button type="button" onClick={() => void handleCopy()}>
            {copied ? 'Copied' : 'Copy'}
          </button>
        </div>
      )}

      <ul className="people-list">
        {people.map((person) => (
          <li key={person.id} className="person">
            <span>{person.name}</span>
            {person.owner ? (
              <span>Owner</span>
            ) : (
              <>
                {!person.joined && <span>{"Hasn't joined yet"}</span>}
                <button
                  type="button"
                  onClick={() => handleNewLinkClick(person)}
                  disabled={busyId === person.id}
                >
                  New link
                </button>
                <IconButton
                  icon="delete"
                  label={`Remove ${person.name}`}
                  onClick={() => openDialog({ kind: 'remove', person })}
                  disabled={busyId === person.id}
                />
              </>
            )}
          </li>
        ))}
      </ul>

      {pending && (
        <div className="dialog-backdrop">
          <div
            className="dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="people-dialog-title"
          >
            <p id="people-dialog-title" className="dialog-message">
              {pending.kind === 'link'
                ? `Make a new link for ${pending.person.name}? This signs them out everywhere.`
                : `Remove ${pending.person.name}? Their settings for every song will be deleted. Songs they added stay.`}
            </p>
            <div className="dialog-actions">
              <button
                ref={cancelRef}
                type="button"
                onClick={() => closeDialog(true)}
                disabled={confirming}
              >
                Cancel
              </button>
              <button
                type="button"
                className="danger"
                onClick={() => void handleConfirm()}
                disabled={confirming}
              >
                {pending.kind === 'link' ? 'Make link' : 'Remove'}
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
