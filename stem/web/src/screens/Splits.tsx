import { useEffect, useMemo, useState } from 'react';
import { accounts, type Split } from '../accounts';
import { IconButton } from '../Icon';
import type { SongStatus } from '../types';
import { sizeOf, songsOf } from '../words';

type Order = 'newest' | 'largest' | 'title';

const ORDERS: { id: Order; label: string }[] = [
  { id: 'newest', label: 'Newest' },
  { id: 'largest', label: 'Largest' },
  { id: 'title', label: 'Title' },
];

const STATUS_WORDS: Partial<Record<SongStatus, string>> = {
  waiting: 'Waiting',
  downloading: 'Downloading',
  splitting: 'Splitting',
  failed: 'Failed',
};

const messageOf = (err: unknown, fallback: string) => (err instanceof Error && err.message ? err.message : fallback);

function detailOf(split: Split): string {
  const parts: string[] = [];
  const status = STATUS_WORDS[split.status];
  if (status) parts.push(status);
  parts.push(split.people.length > 0 ? split.people.join(', ') : "On nobody's list");
  return parts.join(' · ');
}

function sorted(splits: Split[], order: Order): Split[] {
  if (order === 'newest') return splits;
  if (order === 'largest') return [...splits].sort((a, b) => b.bytes - a.bytes);
  return [...splits].sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }));
}

export function Splits({ onBack }: { onBack: () => void }) {
  const [splits, setSplits] = useState<Split[] | null>(null);
  const [order, setOrder] = useState<Order>('newest');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let gone = false;
    accounts.splits().then(
      (list) => !gone && setSplits(list),
      (err: unknown) => !gone && setError(messageOf(err, 'Could not load split songs.')),
    );
    return () => {
      gone = true;
    };
  }, []);

  const totalBytes = useMemo(() => (splits ? splits.reduce((sum, split) => sum + split.bytes, 0) : 0), [splits]);
  const shown = useMemo(() => (splits ? sorted(splits, order) : []), [splits, order]);

  return (
    <main className="people">
      <header className="people-header">
        <IconButton icon="back" label="Back to people" onClick={onBack} />
        <h1>Split songs</h1>
      </header>

      {error && <div role="alert">{error}</div>}

      {splits && splits.length > 0 && (
        <>
          <p className="person-about">{`${songsOf(splits.length)} · ${sizeOf(totalBytes)}`}</p>
          <div className="people-actions" role="group" aria-label="Sort by">
            {ORDERS.map((item) => {
              const active = order === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  className={active ? 'on' : undefined}
                  aria-pressed={active}
                  onClick={() => setOrder(item.id)}
                >
                  {item.label}
                </button>
              );
            })}
          </div>
          <ul className="people-list">
            {shown.map((split) => (
              <li key={split.id} className="people-row">
                <div>
                  <p>{`${split.title}${split.artist ? ` · ${split.artist}` : ''}`}</p>
                  <p>{detailOf(split)}</p>
                </div>
                <span>{sizeOf(split.bytes)}</span>
              </li>
            ))}
          </ul>
        </>
      )}

      {splits && splits.length === 0 && <p className="people-empty">No songs yet.</p>}
    </main>
  );
}
