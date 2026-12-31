import { useState } from 'react';
import type { Song, SongKind } from '@tempodojo/core-songlab';
import type { Splits, SplitView } from '../stem/useSplits';
import { AddSongSheet } from './AddSongSheet';
import { type SongLibrary } from './types';
import './songs.css';

const KIND_LABEL: Record<SongKind, string> = {
  gp: 'Guitar Pro',
  youtube: 'YouTube',
  pdf: 'PDF',
  audio: 'Audio',
};

function formatMeta(song: Song, split?: SplitView): string {
  const parts = [KIND_LABEL[song.kind]];
  if (split?.kind === 'ready') {
    parts.push('Without drums');
  }
  if (song.sections.length > 0) {
    parts.push(song.sections.length === 1 ? '1 section' : `${song.sections.length} sections`);
  }
  if (song.kind === 'gp' || song.kind === 'youtube') {
    parts.push(`Last ${song.lastPercent} %`);
  }
  return parts.join(' · ');
}

function renderSplit(song: Song, view: SplitView, splits: Splits) {
  if (view.kind === 'none' || view.kind === 'ready') return null;

  let text = '';
  let action: { text: string; label: string } | null = null;

  switch (view.kind) {
    case 'offer':
      text = view.error ?? '';
      action = {
        text: 'Take out the drums',
        label: `Take out the drums of ${song.title}`,
      };
      break;
    case 'checking':
      text = 'Checking…';
      break;
    case 'waiting':
      text = view.forPc ? 'Waiting for the PC' : 'Waiting';
      break;
    case 'downloading':
      text = 'Downloading';
      break;
    case 'splitting':
      text = `Splitting ${view.percent} %`;
      break;
    case 'failed':
      text = `Failed: ${view.error}`;
      action = {
        text: 'Try again',
        label: `Try again to take out the drums of ${song.title}`,
      };
      break;
    case 'away':
      text = "STEM can't be reached right now. Trying again.";
      break;
  }

  return (
    <div className="song-split">
      <p role="status">{text}</p>
      {action && (
        <button
          type="button"
          className="text-button"
          aria-label={action.label}
          onClick={() => {
            void splits.ask(song);
          }}
        >
          {action.text}
        </button>
      )}
    </div>
  );
}

export interface SongsScreenProps {
  library: SongLibrary;
  onOpen: (s: Song) => void;
  confirm?: (m: string) => boolean;
  splits?: Splits;
}

/** Library screen for listing, importing, and removing practice songs. */
export function SongsScreen({ library, onOpen, confirm = window.confirm, splits }: SongsScreenProps) {
  const [addOpen, setAddOpen] = useState(false);

  const count = library.songs.length;
  const countText = count === 1 ? '1 song' : `${count} songs`;

  const handleRemove = (song: Song) => {
    if (!confirm(`Remove ${song.title} and its file from this device?`)) return;
    void library.remove(song.id).then(() => {
      if (splits) void splits.forget(song);
    });
  };

  return (
    <main className="songs">
      <header className="songs-head">
        <h1>Songs</h1>
        <span>{countText}</span>
        <button type="button" className="songs-add-btn" onClick={() => setAddOpen(true)}>
          Add song
        </button>
      </header>

      {count === 0 ? (
        <p className="empty-note">
          Add a Guitar Pro file, a PDF or a YouTube link to practise along with a song.
        </p>
      ) : (
        <ul className="song-list" aria-label="Songs">
          {library.songs.map((song) => {
            const splitView = splits?.view(song);
            return (
              <li key={song.id}>
                <button type="button" className="song-row" onClick={() => onOpen(song)}>
                  <span className="song-title" title={song.title}>{song.title}</span>
                  <span className="song-meta">{formatMeta(song, splitView)}</span>
                </button>
                <button
                  type="button"
                  className="text-button songs-remove"
                  aria-label={`Remove ${song.title}`}
                  onClick={() => handleRemove(song)}
                >
                  Remove
                </button>
                {splits && splitView && renderSplit(song, splitView, splits)}
              </li>
            );
          })}
        </ul>
      )}

      <AddSongSheet
        open={addOpen}
        onClose={() => setAddOpen(false)}
        importFile={library.importFile}
        onAdd={async (input) => {
          const song = await library.addYoutube(input);
          if (splits && splits.view(song).kind !== 'none') {
            void splits.ask(song);
          }
        }}
      />
    </main>
  );
}
