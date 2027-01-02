import { useEffect, useState } from 'react';

// A normal start is over before the first of these, so it shows nothing at all.
const QUIET_MS = 300;
const SLOW_MS = 5000;

/** Stands in for a tab that cannot be shown yet, or at all, so that it is never empty without a word. */
export function PanelWait({ label, error, announced }: { label: string; error?: string; announced?: boolean }) {
  const [waited, setWaited] = useState<'quiet' | 'loading' | 'slow'>('quiet');
  useEffect(() => {
    const loading = setTimeout(() => setWaited('loading'), QUIET_MS);
    const slow = setTimeout(() => setWaited('slow'), SLOW_MS);
    return () => {
      clearTimeout(loading);
      clearTimeout(slow);
    };
  }, []);

  return (
    <main className="songs">
      {/* The app alert already announces a failed player download. */}
      <p role={announced ? undefined : 'status'} className="empty-note">{error ?? (waited === 'quiet' ? '' : label)}</p>
      {!error && waited === 'slow' && <p className="empty-note">Still loading.</p>}
      {(error || waited === 'slow') && (
        <button type="button" className="text-button" onClick={() => window.location.reload()}>Reload</button>
      )}
    </main>
  );
}
