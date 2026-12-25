import { UNREADABLE, type Song, type WorkerState } from '../types';

function addedTime(song: Song): number {
  const time = Date.parse(song.addedAt);
  return Number.isFinite(time) ? time : Infinity;
}

export function songHint({
  song,
  songs,
  worker,
  owner,
}: {
  song: Song;
  songs: readonly Song[];
  worker: WorkerState;
  owner: boolean;
}): string | null {
  if (song.status === 'waiting') {
    if (worker === 'away') return 'Starts by itself when the PC is on.';
    if (worker === 'outdated') {
      return owner
        ? 'Update the app on the PC to continue.'
        : 'The owner needs to update the PC.';
    }
    const mine = addedTime(song);
    let ahead = 0;
    for (const other of songs) {
      if (other.id === song.id) continue;
      if (other.status === 'splitting' || other.status === 'downloading') ahead += 1;
      else if (other.status === 'waiting' && addedTime(other) < mine) ahead += 1;
    }
    if (ahead === 0) return 'Next in line. Usually takes a few minutes.';
    return ahead === 1 ? '1 song ahead of it.' : `${ahead} songs ahead of it.`;
  }

  if (song.status === 'failed') {
    const unreadable = song.error === UNREADABLE;
    if (owner) return unreadable ? 'Delete it and add another file.' : null;
    if (song.sameAs) return 'The owner can split it anyway.';
    if (unreadable) return 'Add it again as an MP3, WAV, FLAC, M4A, OGG or MP4 file.';
    return 'Ask the owner to try again.';
  }

  return null;
}
