import { useEffect, useState, type FormEvent } from 'react';
import { accounts, type PersonRow } from '../accounts';
import { IconButton } from '../Icon';
import { dayOf, playsOf, songsOf } from '../words';
import { CodePanel } from './CodePanel';

/** One line about someone: whether they can use it, and how much they do. */
export function aboutPerson(person: PersonRow): string {
  const parts = [person.owner && 'Owner', person.off && 'Off'];
  if (!person.hasCode) parts.push('No code yet');
  else if (person.devices === 0 && !person.off) parts.push('No device yet');
  else {
    parts.push(
      songsOf(person.songs),
      `${playsOf(person.plays7)} in 7 days, ${person.plays30} in 30`,
      person.lastUsed === null ? 'Never used' : `Last used ${dayOf(person.lastUsed)}`,
    );
  }
  return parts.filter(Boolean).join(' · ');
}

const messageOf = (err: unknown, fallback: string) => (err instanceof Error && err.message ? err.message : fallback);

export function People({
  onBack,
  onOpen,
  onSplits,
  onSections,
}: {
  onBack: () => void;
  onOpen: (id: number) => void;
  onSplits: () => void;
  onSections: () => void;
}) {
  const [people, setPeople] = useState<PersonRow[] | null>(null);
  const [name, setName] = useState('');
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [made, setMade] = useState<{ name: string; code: string } | null>(null);

  useEffect(() => {
    let gone = false;
    accounts.people().then(
      (list) => !gone && setPeople(list),
      (err: unknown) => !gone && setError(messageOf(err, 'Could not load people.')),
    );
    return () => {
      gone = true;
    };
  }, []);

  const add = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || adding) return;
    setAdding(true);
    setError(null);
    try {
      const { person, code } = await accounts.addPerson(trimmed);
      setPeople((before) => [...(before ?? []), person]);
      setName('');
      setMade({ name: person.name, code });
    } catch (err: unknown) {
      setError(messageOf(err, 'Could not add person.'));
    } finally {
      setAdding(false);
    }
  };

  return (
    <main className="people">
      <header className="people-header">
        <IconButton icon="back" label="Back to library" onClick={onBack} />
        <h1>People</h1>
        <button type="button" onClick={onSections}>
          Sections
        </button>
        <button type="button" onClick={onSplits}>
          Split songs
        </button>
      </header>

      {error && <div role="alert">{error}</div>}

      <form className="people-add" onSubmit={(event) => void add(event)}>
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

      {made && <CodePanel name={made.name} code={made.code} />}

      <ul className="people-list">
        {people?.map((person) => (
          <li key={person.id}>
            <button type="button" className="person-open" onClick={() => onOpen(person.id)}>
              <span className="person-name">{person.name}</span>
              <span className="person-about">{aboutPerson(person)}</span>
            </button>
          </li>
        ))}
      </ul>
      {people && people.every((person) => person.owner) && <p className="people-empty">Nobody else has a code yet.</p>}
    </main>
  );
}
