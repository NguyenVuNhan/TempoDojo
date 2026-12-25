import { describe, expect, test } from 'vitest';
import { UNREADABLE, type Song } from '../types';
import { songHint } from './songHint';

function makeSong(id: string, overrides: Partial<Song> = {}): Song {
  return {
    id,
    title: id,
    artist: '',
    duration: 0,
    frames: 0,
    status: 'waiting',
    progress: 0,
    error: null,
    addedAt: '2026-12-23T00:00:00Z',
    ...overrides,
  };
}

describe('songHint', () => {
  test('waiting with worker ok says next in line when nothing is ahead', () => {
    const song = makeSong('s1', { addedAt: '2026-12-23T10:00:00Z' });
    const newer = makeSong('s2', { addedAt: '2026-12-23T10:05:00Z' });
    const ready = makeSong('s3', { status: 'ready', addedAt: '2026-12-23T09:00:00Z' });
    const failed = makeSong('s4', { status: 'failed', addedAt: '2026-12-23T09:00:00Z' });
    expect(songHint({ song, songs: [song, newer, ready, failed], worker: 'ok', owner: true })).toBe(
      'Next in line. Usually takes a few minutes.',
    );
  });

  test('waiting with worker ok counts splitting and older waiting songs ahead', () => {
    const older = makeSong('older', { addedAt: '2026-12-23T09:00:00Z' });
    const splitting = makeSong('splitting', { status: 'splitting', addedAt: '2026-12-23T11:00:00Z' });
    const target = makeSong('target', { addedAt: '2026-12-23T10:00:00Z' });
    const sameTime = makeSong('same', { addedAt: '2026-12-23T10:00:00Z' });
    const newer = makeSong('newer', { addedAt: '2026-12-23T10:30:00Z' });

    expect(songHint({ song: target, songs: [splitting, target], worker: 'ok', owner: false })).toBe(
      '1 song ahead of it.',
    );
    const downloading = makeSong('downloading', { status: 'downloading' });
    expect(songHint({ song: target, songs: [downloading, target], worker: 'ok', owner: false })).toBe(
      songHint({ song: target, songs: [splitting, target], worker: 'ok', owner: false }),
    );
    expect(songHint({ song: target, songs: [older, splitting, target, sameTime, newer], worker: 'ok', owner: true })).toBe(
      '2 songs ahead of it.',
    );
  });

  test('waiting with worker away', () => {
    const song = makeSong('s1');
    expect(songHint({ song, songs: [song], worker: 'away', owner: true })).toBe(
      'Starts by itself when the PC is on.',
    );
    expect(songHint({ song, songs: [song], worker: 'away', owner: false })).toBe(
      'Starts by itself when the PC is on.',
    );
  });

  test('waiting with worker outdated differs for owner and member', () => {
    const song = makeSong('s1');
    expect(songHint({ song, songs: [song], worker: 'outdated', owner: true })).toBe(
      'Update the app on the PC to continue.',
    );
    expect(songHint({ song, songs: [song], worker: 'outdated', owner: false })).toBe(
      'The owner needs to update the PC.',
    );
  });

  test('failed hints for owner and member', () => {
    const generic = makeSong('g', { status: 'failed', error: 'Boom.' });
    const unreadable = makeSong('u', { status: 'failed', error: UNREADABLE });
    const copy = makeSong('c', { status: 'failed', error: 'Duplicate.', sameAs: 'orig' });

    expect(songHint({ song: generic, songs: [generic], worker: 'ok', owner: true })).toBeNull();
    expect(songHint({ song: copy, songs: [copy], worker: 'ok', owner: true })).toBeNull();
    expect(songHint({ song: unreadable, songs: [unreadable], worker: 'ok', owner: true })).toBe(
      'Delete it and add another file.',
    );

    expect(songHint({ song: copy, songs: [copy], worker: 'ok', owner: false })).toBe(
      'The owner can split it anyway.',
    );
    expect(songHint({ song: unreadable, songs: [unreadable], worker: 'ok', owner: false })).toBe(
      'Add it again as an MP3, WAV, FLAC, M4A, OGG or MP4 file.',
    );
    expect(songHint({ song: generic, songs: [generic], worker: 'ok', owner: false })).toBe(
      'Ask the owner to try again.',
    );
  });

  test('ready and splitting songs have no hint', () => {
    const ready = makeSong('r', { status: 'ready' });
    const splitting = makeSong('sp', { status: 'splitting' });
    expect(songHint({ song: ready, songs: [ready], worker: 'ok', owner: true })).toBeNull();
    expect(songHint({ song: splitting, songs: [splitting], worker: 'away', owner: false })).toBeNull();
  });
});
