// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { Song, WorkerState } from '../types';

const FakeSignedOut = vi.hoisted(
  () =>
    class SignedOut extends Error {
      constructor() {
        super('Sign in again to continue.');
        this.name = 'SignedOut';
      }
    },
);

const mockApi = vi.hoisted(() => ({
  listSongs: vi.fn<() => Promise<{ songs: Song[]; worker: WorkerState }>>(),
  addSong: vi.fn<(file: File, onProgress?: (fraction: number) => void) => Promise<Song>>(),
  addLink: vi.fn<(link: string) => Promise<Song>>(),
  rename: vi.fn<(id: string, patch: { title?: string; artist?: string }) => Promise<Song>>(),
  remove: vi.fn<(id: string) => Promise<void>>(),
  retry: vi.fn<(id: string) => Promise<Song>>(),
}));

vi.mock('../api', () => ({ api: mockApi, SignedOut: FakeSignedOut }));

import { Icon } from '../Icon';
import { Library } from './Library';

function makeSong(overrides: Partial<Song> = {}): Song {
  return {
    id: 'song-1',
    title: 'Midnight Jam',
    artist: 'The Trio',
    duration: 215,
    frames: 215 * 44100,
    status: 'ready',
    progress: 100,
    error: null,
    addedAt: '2026-12-23T00:00:00Z',
    ...overrides,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function dispatchPaste(target: EventTarget, text: string): Event {
  const event = new Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clipboardData', {
    value: {
      getData: (type: string) => (type === 'text/plain' ? text : ''),
    },
  });
  target.dispatchEvent(event);
  return event;
}

const OWNER = { name: 'Alice', owner: true };
const MENU = <button type="button">Menu</button>;

function renderLibrary() {
  return render(<Library me={OWNER} menu={MENU} onOpen={vi.fn()} />);
}

describe('Library YouTube link', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockApi.listSongs.mockResolvedValue({ songs: [], worker: 'ok' });
  });

  afterEach(() => {
    cleanup();
  });

  test('renders accessible svg for link icon', () => {
    const { container } = render(<Icon name="link" />);
    expect(container.querySelectorAll('svg[aria-hidden="true"]')).toHaveLength(1);
  });

  test('toggles AddLink from header button right after Add song and closes on Escape', async () => {
    const user = userEvent.setup();
    const { container } = renderLibrary();
    await screen.findByText('Add a song to get started.');

    const addSongBtn = screen.getByRole('button', { name: 'Add song' });
    const linkBtn = screen.getByRole('button', { name: 'Add from YouTube' });
    expect(addSongBtn.nextElementSibling).toBe(linkBtn);
    expect(linkBtn.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByLabelText('YouTube link')).toBeNull();

    await user.click(linkBtn);
    expect(linkBtn.getAttribute('aria-expanded')).toBe('true');

    const input = screen.getByLabelText('YouTube link') as HTMLInputElement;
    expect(input.getAttribute('placeholder')).toBe('Paste a YouTube link');
    expect(input.getAttribute('inputmode')).toBe('url');
    expect(input.getAttribute('autocomplete')).toBe('off');
    expect(input.getAttribute('autocapitalize')).toBe('none');
    expect(input.getAttribute('spellcheck')).toBe('false');
    expect(document.activeElement).toBe(input);
    expect(container.querySelector('.library-link')).toBeTruthy();

    await user.keyboard('{Escape}');
    expect(linkBtn.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByLabelText('YouTube link')).toBeNull();
  });

  test('disables submit when empty or in flight, adds song to top, and closes form on success', async () => {
    const user = userEvent.setup();
    const pending = deferred<Song>();
    mockApi.listSongs.mockResolvedValue({
      songs: [makeSong({ id: 's-old', title: 'Older' })],
      worker: 'ok',
    });
    mockApi.addLink.mockReturnValueOnce(pending.promise);

    const { container } = renderLibrary();
    await screen.findByText('Older');

    await user.click(screen.getByRole('button', { name: 'Add from YouTube' }));
    const submitBtn = screen.getByRole('button', { name: 'Add this song' }) as HTMLButtonElement;
    const input = screen.getByLabelText('YouTube link');

    expect(submitBtn.disabled).toBe(true);
    await user.type(input, '   ');
    expect(submitBtn.disabled).toBe(true);

    await user.clear(input);
    await user.type(input, '  https://youtu.be/abc123  ');
    expect(submitBtn.disabled).toBe(false);

    await user.click(submitBtn);
    expect(mockApi.addLink).toHaveBeenCalledWith('https://youtu.be/abc123');
    expect(submitBtn.disabled).toBe(true);

    await act(async () => {
      pending.resolve(
        makeSong({ id: 's-new', title: 'YouTube Track', status: 'waiting', progress: 0 }),
      );
      await Promise.resolve();
    });

    expect(screen.queryByLabelText('YouTube link')).toBeNull();
    expect([...container.querySelectorAll('.song-title')].map((el) => el.textContent)).toEqual([
      'YouTube Track',
      'Older',
    ]);
  });

  test('keeps form and text on error, uses fallback message, and ignores SignedOut', async () => {
    const user = userEvent.setup();
    mockApi.addLink
      .mockRejectedValueOnce(new Error('Video is private.'))
      .mockRejectedValueOnce(new Error(''))
      .mockRejectedValueOnce(new FakeSignedOut());

    renderLibrary();
    await screen.findByText('Add a song to get started.');

    await user.click(screen.getByRole('button', { name: 'Add from YouTube' }));
    const input = screen.getByLabelText('YouTube link') as HTMLInputElement;
    await user.type(input, 'https://youtu.be/private');
    await user.click(screen.getByRole('button', { name: 'Add this song' }));

    expect((await screen.findByRole('alert')).textContent).toBe('Video is private.');
    expect(screen.getByLabelText('YouTube link')).toBeTruthy();
    expect(input.value).toBe('https://youtu.be/private');

    await user.click(screen.getByRole('button', { name: 'Add this song' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Could not add this link.');
    expect(input.value).toBe('https://youtu.be/private');

    await user.click(screen.getByRole('button', { name: 'Add this song' }));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByLabelText('YouTube link')).toBeTruthy();
  });

  test('says why a song that came from TempoDojo has no picture', async () => {
    const user = userEvent.setup();
    const song = makeSong({ id: 's-1', title: 'Blue Train', status: 'ready', soundOnly: true });
    mockApi.listSongs.mockResolvedValue({ songs: [song], worker: 'ok' });
    mockApi.addLink.mockResolvedValueOnce(song);
    renderLibrary();
    await screen.findByText('Blue Train');
    await user.click(screen.getByRole('button', { name: 'Add from YouTube' }));
    await user.type(screen.getByLabelText('YouTube link'), 'https://youtu.be/ready1');
    await user.click(screen.getByRole('button', { name: 'Add this song' }));
    expect((await screen.findByRole('status')).textContent).toBe(
      '"Blue Train" is already in your library, without the picture, because it was added in TempoDojo.',
    );
  });

  test('says when a song is already there, but not when a failed one is tried again', async () => {
    const user = userEvent.setup();
    const existingReady = makeSong({ id: 's-1', title: 'Blue Train', status: 'ready' });
    const existingFailed = makeSong({ id: 's-2', title: 'Failed Song', status: 'failed', error: 'No.' });
    mockApi.listSongs.mockResolvedValue({
      songs: [existingReady, existingFailed],
      worker: 'ok',
    });

    renderLibrary();
    await screen.findByText('Blue Train');

    // A song that is there is named, and not listed twice
    mockApi.addLink.mockResolvedValueOnce(existingReady);
    await user.click(screen.getByRole('button', { name: 'Add from YouTube' }));
    await user.type(screen.getByLabelText('YouTube link'), 'https://youtu.be/ready1');
    await user.click(screen.getByRole('button', { name: 'Add this song' }));

    const notice = await screen.findByRole('status');
    expect(notice.className).toBe('library-notice');
    expect(notice.textContent).toBe('"Blue Train" is already in your library.');
    expect(screen.getAllByText('Blue Train')).toHaveLength(1);

    // The next link clears the notice, and a failed song just waits again
    mockApi.addLink.mockResolvedValueOnce({ ...existingFailed, status: 'waiting', error: null });
    await user.click(screen.getByRole('button', { name: 'Add from YouTube' }));
    await user.type(screen.getByLabelText('YouTube link'), 'https://youtu.be/wait2');
    await user.click(screen.getByRole('button', { name: 'Add this song' }));

    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.queryByText('No.')).toBeNull();
  });

  test('a file that is already there is named, and a known copy can be split anyway', async () => {
    const user = userEvent.setup();
    const there = makeSong({ id: 's-1', title: 'Blue Train' });
    const copy = makeSong({
      id: 's-2',
      title: 'Copy',
      status: 'failed',
      error: 'This is the same recording as “Blue Train”.',
      sameAs: 's-1',
    });
    mockApi.listSongs.mockResolvedValue({ songs: [there, copy], worker: 'ok' });
    mockApi.addSong.mockResolvedValue(there);
    mockApi.retry.mockResolvedValue({ ...copy, status: 'waiting', error: null, sameAs: null });
    const { container } = renderLibrary();
    await screen.findByText('This is the same recording as “Blue Train”.');

    await user.upload(container.querySelector('input[type=file]') as HTMLInputElement, new File(['x'], 'a.mp3', { type: 'audio/mpeg' }));
    expect((await screen.findByRole('status')).textContent).toBe('"Blue Train" is already in your library.');
    expect(screen.getAllByText('Blue Train')).toHaveLength(1);

    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Split anyway' }));
    expect(mockApi.retry).toHaveBeenCalledWith('s-2');
  });

  test('handles window paste for YouTube links and ignores non-links, editable targets, and open delete dialog', async () => {
    const user = userEvent.setup();
    const existing = makeSong({ id: 's-1', title: 'Blue Train' });
    mockApi.listSongs.mockResolvedValue({ songs: [existing], worker: 'ok' });
    mockApi.addLink.mockResolvedValue(
      makeSong({ id: 's-pasted', title: 'Pasted Song', status: 'waiting', progress: 0 }),
    );

    const { container } = renderLibrary();
    await screen.findByText('Blue Train');

    // Non-YouTube text is ignored
    const nonLinkEvent = dispatchPaste(window, 'hello world');
    expect(nonLinkEvent.defaultPrevented).toBe(false);
    expect(mockApi.addLink).not.toHaveBeenCalled();

    // Input target is ignored
    await user.click(screen.getByRole('button', { name: 'Add from YouTube' }));
    const linkInput = screen.getByLabelText('YouTube link');
    const inputEvent = dispatchPaste(linkInput, 'https://youtu.be/abc');
    expect(inputEvent.defaultPrevented).toBe(false);
    expect(mockApi.addLink).not.toHaveBeenCalled();
    await user.keyboard('{Escape}');

    // Textarea and contenteditable targets are ignored
    const textarea = document.createElement('textarea');
    const editable = document.createElement('div');
    editable.setAttribute('contenteditable', 'true');
    container.appendChild(textarea);
    container.appendChild(editable);

    expect(dispatchPaste(textarea, 'https://youtu.be/abc').defaultPrevented).toBe(false);
    expect(dispatchPaste(editable, 'https://youtu.be/abc').defaultPrevented).toBe(false);
    expect(mockApi.addLink).not.toHaveBeenCalled();

    // Delete dialog open ignores paste
    await user.click(screen.getByRole('button', { name: 'Delete Blue Train' }));
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(dispatchPaste(window, 'https://youtu.be/abc').defaultPrevented).toBe(false);
    expect(mockApi.addLink).not.toHaveBeenCalled();
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }));

    // Valid paste on window prevents default and adds song
    let pasteEvent!: Event;
    await act(async () => {
      pasteEvent = dispatchPaste(window, 'https://music.youtube.com/watch?v=xyz');
      await Promise.resolve();
    });
    expect(pasteEvent.defaultPrevented).toBe(true);
    expect(mockApi.addLink).toHaveBeenCalledTimes(1);
    expect(mockApi.addLink).toHaveBeenCalledWith('https://music.youtube.com/watch?v=xyz');
    expect(await screen.findByText('Pasted Song')).toBeTruthy();
  });

  test('shows how far a download is, and a split', async () => {
    mockApi.listSongs.mockResolvedValue({
      songs: [
        makeSong({
          id: 's-dl',
          title: 'Incoming Track',
          status: 'downloading',
          progress: 25,
        }),
        makeSong({
          id: 's-sp',
          title: 'Splitting Track',
          status: 'splitting',
          progress: 40,
        }),
      ],
      worker: 'ok',
    });

    renderLibrary();

    expect(await screen.findByText('Downloading, 25%')).toBeTruthy();
    const dlProgress = screen.getByLabelText('Downloading progress for Incoming Track');
    expect(dlProgress.getAttribute('value')).toBe('25');

    expect(screen.getByText('Splitting, 40%')).toBeTruthy();
    const splitProgress = screen.getByLabelText('Splitting progress for Splitting Track');
    expect(splitProgress.getAttribute('value')).toBe('40');
  });
});
