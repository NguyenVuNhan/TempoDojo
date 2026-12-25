// @vitest-environment jsdom
import { cleanup, fireEvent, isInaccessible, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { Song, WorkerState } from '../types';

const FakeSignedOut = vi.hoisted(() => class SignedOut extends Error {});

const mockApi = vi.hoisted(() => ({
  listSongs: vi.fn<() => Promise<{ songs: Song[]; worker: WorkerState }>>(),
  rename: vi.fn<(id: string, patch: { title?: string; artist?: string }) => Promise<Song>>(),
  remove: vi.fn<(id: string) => Promise<void>>(),
}));

vi.mock('../api', () => ({ api: mockApi, SignedOut: FakeSignedOut }));

import { Library } from './Library';

const SONG: Song = {
  id: 'song-1',
  title: 'Bohemian Rhapsody',
  artist: 'Queen',
  duration: 355,
  frames: 355 * 44100,
  status: 'ready',
  progress: 100,
  error: null,
  addedAt: '2026-12-23T00:00:00Z',
};

function renderLibrary({ phone = true, owner = true } = {}) {
  return render(
    <Library
      me={{ name: 'Alice', owner }}
      menu={<button type="button">Menu</button>}
      onOpen={vi.fn()}
      phone={phone}
    />,
  );
}

describe('Library on phones', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockApi.listSongs.mockResolvedValue({ songs: [SONG], worker: 'ok' });
  });

  afterEach(cleanup);

  test('puts artist and duration together with a dot only when both exist', async () => {
    mockApi.listSongs.mockResolvedValue({
      songs: [
        SONG,
        { ...SONG, id: 'song-2', title: 'Length Only', artist: '' },
        { ...SONG, id: 'song-3', title: 'Artist Only', duration: 0 },
        { ...SONG, id: 'song-4', title: 'Title Only', artist: '', duration: 0 },
      ],
      worker: 'ok',
    });
    const { container } = renderLibrary();
    const both = await screen.findByRole('button', { name: 'Bohemian Rhapsody Queen · 5:55' });
    expect(within(both).getByText('Queen · 5:55')).toBeTruthy();

    const lengthOnly = screen.getByRole('button', { name: 'Length Only 5:55' });
    expect(within(lengthOnly).getByText('5:55')).toBeTruthy();
    const artistOnly = screen.getByRole('button', { name: 'Artist Only Queen' });
    expect(within(artistOnly).getByText('Queen')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Title Only' }).textContent?.trim()).toBe('Title Only');
    expect(container.querySelector('.song-duration')).toBeNull();
  });

  test('renames a song and deletes it from More', async () => {
    const user = userEvent.setup();
    const updated = { ...SONG, title: 'Rehearsal' };
    mockApi.rename.mockResolvedValue(updated);
    mockApi.remove.mockResolvedValue(undefined);
    renderLibrary();

    await user.click(await screen.findByRole('button', { name: 'More for Bohemian Rhapsody' }));
    expect(screen.getByRole('button', { name: 'Delete Bohemian Rhapsody' }).textContent).toBe('Delete');
    await user.click(screen.getByRole('button', { name: 'Rename Bohemian Rhapsody' }));
    expect(screen.queryByRole('button', { name: 'Delete Bohemian Rhapsody' })).toBeNull();
    const title = screen.getByRole('textbox', { name: 'Title' });
    expect(screen.getByRole('textbox', { name: 'Artist' })).toBeTruthy();
    await user.clear(title);
    await user.type(title, updated.title);
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(mockApi.rename).toHaveBeenCalledWith(SONG.id, { title: updated.title, artist: SONG.artist });

    const more = await screen.findByRole('button', { name: 'More for Rehearsal' });
    await user.click(more);
    await user.click(screen.getByRole('button', { name: 'Delete Rehearsal' }));
    expect(more.getAttribute('aria-expanded')).toBe('false');
    expect(mockApi.remove).not.toHaveBeenCalled();
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }));
    expect(mockApi.remove).toHaveBeenCalledWith(SONG.id);
    expect(await screen.findByText('Add a song to get started.')).toBeTruthy();
  });

  test('closes More on Escape and returns focus to its button', async () => {
    const user = userEvent.setup();
    renderLibrary();
    const more = await screen.findByRole('button', { name: 'More for Bohemian Rhapsody' });

    await user.click(more);
    expect(more.getAttribute('aria-expanded')).toBe('true');
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Rename Bohemian Rhapsody' }));
    await user.keyboard('{Escape}');
    expect(more.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('button', { name: 'Rename Bohemian Rhapsody' })).toBeNull();
    expect(document.activeElement).toBe(more);
  });

  test('closes More on an outside press or when focus leaves', async () => {
    const user = userEvent.setup();
    renderLibrary();
    const more = await screen.findByRole('button', { name: 'More for Bohemian Rhapsody' });

    await user.click(more);
    fireEvent.pointerDown(screen.getByRole('heading', { name: 'Library' }));
    expect(more.getAttribute('aria-expanded')).toBe('false');

    await user.click(more);
    await user.tab({ shift: true });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Bohemian Rhapsody Queen · 5:55' }));
    expect(more.getAttribute('aria-expanded')).toBe('false');
  });

  test('uses More on phones and keeps the pencil and bin on PC', async () => {
    const phone = renderLibrary();
    expect(await screen.findByRole('button', { name: 'More for Bohemian Rhapsody' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Rename Bohemian Rhapsody' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Delete Bohemian Rhapsody' })).toBeNull();
    phone.unmount();

    renderLibrary({ phone: false });
    expect(await screen.findByRole('button', { name: 'Rename Bohemian Rhapsody' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Delete Bohemian Rhapsody' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'More for Bohemian Rhapsody' })).toBeNull();
  });

  test('members have no More button and Ready remains accessible', async () => {
    renderLibrary({ owner: false });
    const ready = await screen.findByText('Ready');
    expect(ready.classList.contains('sr-only')).toBe(true);
    expect(isInaccessible(ready)).toBe(false);
    expect(screen.queryByRole('button', { name: 'More for Bohemian Rhapsody' })).toBeNull();
  });
});
