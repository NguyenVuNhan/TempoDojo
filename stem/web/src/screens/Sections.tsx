import { useEffect, useState } from 'react';
import { accounts, type SectionModelScore, type SectionScores } from '../accounts';
import { IconButton } from '../Icon';
import { songsOf } from '../words';

const MODEL_NAMES: Record<string, string> = {
  songformer: 'SongFormer',
  allinone: 'All-in-one',
};

const messageOf = (err: unknown, fallback: string) => (err instanceof Error && err.message ? err.message : fallback);

function modelName(model: string): string {
  return MODEL_NAMES[model] ?? model;
}

function scoreLine(item: SectionModelScore): string {
  return (
    `Starts found ${Math.round(item.found)} of ${Math.round(item.starts)}` +
    ` · ${Math.round(item.extra)} too many` +
    ` · right name ${Math.round(item.named * 100)} % of the time` +
    ` · ${item.fixes.toFixed(1)} fixes per song`
  );
}

export function Sections({ onBack }: { onBack: () => void }) {
  const [scores, setScores] = useState<SectionScores | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let gone = false;
    accounts.sections().then(
      (loaded) => !gone && setScores(loaded),
      (err: unknown) => !gone && setError(messageOf(err, 'Could not load sections.')),
    );
    return () => {
      gone = true;
    };
  }, []);

  return (
    <main className="people">
      <header className="people-header">
        <IconButton icon="back" label="Back to people" onClick={onBack} />
        <h1>Sections</h1>
      </header>

      {error && <div role="alert">{error}</div>}

      {scores && (
        <>
          <p className="person-about">
            {`${scores.songs.checked} checked · ${scores.songs.started} started · ${scores.songs.untouched} untouched · ${scores.songs.waiting} waiting`}
          </p>

          {scores.models.map((item) => (
            <article key={`${item.model}:${item.version}`} className="link-panel">
              <p>
                <span className="person-name">{modelName(item.model)}</span>
                {` · ${item.version} · ${songsOf(item.songs)}`}
              </p>
              <p className="person-about">{scoreLine(item)}</p>
            </article>
          ))}

          <p>{scores.verdict}</p>
          <p className="person-about">People correct what SongFormer shows them, so it has a small advantage.</p>
          <p className="person-about">
            SongFormer uses MuQ, whose weights may not be used commercially. See LICENCES.md.
          </p>
        </>
      )}
    </main>
  );
}
