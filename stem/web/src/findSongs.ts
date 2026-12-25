import type { Song } from './types';

function fold(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/đ/g, 'd');
}

export function matches(song: Pick<Song, 'title' | 'artist'>, query: string): boolean {
  const words = fold(query).trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const text = `${fold(song.title)} ${fold(song.artist)}`;
  return words.every((word) => text.includes(word));
}
