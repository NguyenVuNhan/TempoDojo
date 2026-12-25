// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { ACCEPT_AUDIO, SONG_LIMIT_TEXT, TOO_BIG, WRONG_TYPE } from '../songFiles';
import { UNREADABLE, type Song, type WorkerState } from '../types';

type SongList = { songs: Song[]; worker: WorkerState };
const FakeSignedOut = vi.hoisted(() => class SignedOut extends Error {});
const mockApi = vi.hoisted(() => ({
  listSongs: vi.fn<(signal?: AbortSignal) => Promise<SongList>>(),
  addSong: vi.fn<(file: File, progress: (fraction: number) => void, signal: AbortSignal) => Promise<Song>>(),
  rename: vi.fn<(id: string, patch: { title: string; artist: string }) => Promise<Song>>(),
  remove: vi.fn<(id: string) => Promise<void>>(),
  retry: vi.fn<(id: string) => Promise<Song>>(),
}));
vi.mock('../api', () => ({ api: mockApi, SignedOut: FakeSignedOut }));

import { createUploads } from '../uploads';
import { Library } from './Library';

function makeSong(id: string, overrides: Partial<Song> = {}): Song {
  return {
    id,
    title: id,
    artist: '',
    duration: 120,
    frames: 120 * 44100,
    status: 'waiting',
    progress: 0,
    error: null,
    addedAt: '2026-12-23T00:00:00Z',
    ...overrides,
  };
}

function renderLibrary(owner = true, uploads = createUploads()) {
  return render(
    <Library
      me={{ name: owner ? 'Alice' : 'Bob', owner }}
      menu={<button type="button">Menu</button>}
      onOpen={vi.fn()}
      uploads={uploads}
    />,
  );
}

describe('Library hints and file checks', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockApi.listSongs.mockResolvedValue({ songs: [], worker: 'ok' });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  test('shows file limits in the drop box, file input accept, and Add song title', async () => {
    const { container } = renderLibrary(true);
    await screen.findByText('Add a song to get started.');
    expect(screen.getByText('Drop audio or MP4 video files here to add them')).toBeTruthy();
    expect(container.querySelector('.library-drop-limits')?.textContent).toBe(SONG_LIMIT_TEXT);
    expect(screen.getByRole('button', { name: 'Add song' }).getAttribute('title')).toBe(SONG_LIMIT_TEXT);
    expect(container.querySelector('input[type="file"]')?.getAttribute('accept')).toBe(ACCEPT_AUDIO);
  });

  test('refuses an invalid file without calling addSong or showing Try again, and handles server refusals the same way', async () => {
    const user = userEvent.setup();
    const uploads = createUploads();
    mockApi.addSong.mockRejectedValueOnce(new Error(TOO_BIG));
    renderLibrary(true, uploads);
    await screen.findByText('Add a song to get started.');

    fireEvent.drop(document.body, {
      dataTransfer: { files: [new File(['x'], 'notes.txt', { type: 'text/plain' })] },
    });
    const refusedRow = (await screen.findByText('notes.txt')).closest('li')!;
    expect(within(refusedRow).getByRole('alert').textContent).toBe(WRONG_TYPE);
    expect(within(refusedRow).queryByRole('button', { name: 'Try notes.txt again' })).toBeNull();
    expect(mockApi.addSong).not.toHaveBeenCalled();
    expect(uploads.getSnapshot()[0].canRetry).toBe(false);

    await user.click(within(refusedRow).getByRole('button', { name: 'Dismiss notes.txt' }));
    expect(screen.queryByText('notes.txt')).toBeNull();

    fireEvent.drop(document.body, {
      dataTransfer: { files: [new File(['x'], 'big.mp3', { type: 'audio/mpeg' })] },
    });
    await act(async () => {
      await Promise.resolve();
    });
    const bigRow = (await screen.findByText('big.mp3')).closest('li')!;
    expect(within(bigRow).getByRole('alert').textContent).toBe(TOO_BIG);
    expect(within(bigRow).queryByRole('button', { name: 'Try big.mp3 again' })).toBeNull();
    expect(uploads.getSnapshot()[0].canRetry).toBe(false);
  });

  test('shows hints in their own element next to unchanged status text for owner and member', async () => {
    const songs = [
      makeSong('waiting-song', { status: 'waiting' }),
      makeSong('failed-unreadable', { status: 'failed', error: UNREADABLE }),
      makeSong('failed-other', { status: 'failed', error: 'Boom.' }),
    ];
    mockApi.listSongs.mockResolvedValue({ songs, worker: 'outdated' });

    const ownerView = renderLibrary(true);
    const waitingOwner = (await screen.findByText('waiting-song')).closest('li')!;
    expect(within(waitingOwner).getByText('The PC needs updating')).toBeTruthy();
    expect(waitingOwner.querySelector('.song-hint')?.textContent).toBe(
      'Update the app on the PC to continue.',
    );
    const unreadableOwner = screen.getByText('failed-unreadable').closest('li')!;
    expect(within(unreadableOwner).getByText(UNREADABLE)).toBeTruthy();
    expect(unreadableOwner.querySelector('.song-hint')?.textContent).toBe(
      'Delete it and add another file.',
    );
    expect(screen.getByText('failed-other').closest('li')!.querySelector('.song-hint')).toBeNull();
    ownerView.unmount();

    renderLibrary(false);
    const waitingMember = (await screen.findByText('waiting-song')).closest('li')!;
    expect(within(waitingMember).getByText('The PC needs updating')).toBeTruthy();
    expect(waitingMember.querySelector('.song-hint')?.textContent).toBe(
      'The owner needs to update the PC.',
    );
    const unreadableMember = screen.getByText('failed-unreadable').closest('li')!;
    expect(unreadableMember.querySelector('.song-hint')?.textContent).toBe(
      'Add it again as an MP3, WAV, FLAC, M4A, OGG or MP4 file.',
    );
    const otherMember = screen.getByText('failed-other').closest('li')!;
    expect(otherMember.querySelector('.song-hint')?.textContent).toBe(
      'Ask the owner to try again.',
    );
  });
});
