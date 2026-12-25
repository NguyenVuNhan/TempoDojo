// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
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
  rename: vi.fn<(id: string, patch: { title?: string; artist?: string }) => Promise<Song>>(),
  remove: vi.fn<(id: string) => Promise<void>>(),
  retry: vi.fn<(id: string) => Promise<Song>>(),
}));

vi.mock('../api', () => ({ api: mockApi, SignedOut: FakeSignedOut }));

import { Icon, IconButton, type IconName } from '../Icon';
import { Library } from './Library';

const ALL_ICONS: IconName[] = [
  'back',
  'add',
  'zoomIn',
  'zoomOut',
  'loop',
  'click',
  'rewind',
  'play',
  'pause',
  'mute',
  'solo',
  'undo',
  'delete',
  'edit',
  'link',
  'video',
  'expand',
  'controls',
  'close',
];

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

describe('Icon and IconButton', () => {
  afterEach(() => {
    cleanup();
  });

  test('renders an accessible svg for every icon name and sets tooltip and aria-label on IconButton', () => {
    const { container } = render(
      <div>
        {ALL_ICONS.map((name) => (
          <Icon key={name} name={name} />
        ))}
        <IconButton icon="delete" label="Delete song" />
      </div>,
    );

    expect(container.querySelectorAll('svg[aria-hidden="true"]')).toHaveLength(ALL_ICONS.length + 1);
    const button = screen.getByRole('button', { name: 'Delete song' });
    expect(button.getAttribute('title')).toBe('Delete song');
    expect(button.getAttribute('aria-label')).toBe('Delete song');
  });
});

const OWNER = { name: 'Alice', owner: true };
const MEMBER = { name: 'Bob', owner: false };
const MENU = <button type="button">Menu</button>;

function renderLibrary(
  props: Partial<{
    me: { name: string; owner: boolean };
    menu: import('react').ReactNode;
    onOpen: (id: string) => void;
  }> = {},
) {
  return render(
    <Library
      me={props.me ?? OWNER}
      menu={props.menu ?? MENU}
      onOpen={props.onOpen ?? vi.fn()}
    />,
  );
}

describe('Library', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockApi.listSongs.mockResolvedValue({ songs: [], worker: 'ok' });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  test('renders menu at the end of the header', async () => {
    const { container } = renderLibrary({ menu: <div data-testid="header-menu">Alice</div> });
    await screen.findByText('Add a song to get started.');
    const header = container.querySelector('header.library-header')!;
    expect(header.lastElementChild?.getAttribute('data-testid')).toBe('header-menu');
  });

  test('shows each status text and retries a failed song', async () => {
    const user = userEvent.setup();
    const waiting = makeSong({ id: 's-wait', title: 'Waiting Track', status: 'waiting', progress: 0 });
    const splitting = makeSong({
      id: 's-split',
      title: 'Splitting Track',
      status: 'splitting',
      progress: 40,
    });
    const ready = makeSong({ id: 's-ready', title: 'Ready Track', status: 'ready', progress: 100 });
    const failed = makeSong({
      id: 's-fail',
      title: 'Broken Track',
      status: 'failed',
      progress: 0,
      error: 'Could not read audio file.',
    });

    mockApi.listSongs.mockResolvedValue({ songs: [waiting, splitting, ready, failed], worker: 'ok' });
    mockApi.retry.mockResolvedValue({ ...failed, status: 'waiting', error: null });

    renderLibrary();

    expect(await screen.findByText('Waiting')).toBeTruthy();
    expect(screen.getByText('Splitting, 40%')).toBeTruthy();
    expect(screen.getByText('Ready')).toBeTruthy();
    expect(screen.getByText('Could not read audio file.')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(mockApi.retry).toHaveBeenCalledWith('s-fail');
    expect(await screen.findAllByText('Waiting')).toHaveLength(2);
  });

  test('shows worker state text on waiting songs', async () => {
    const waiting = makeSong({ id: 's-wait', title: 'Waiting Track', status: 'waiting', progress: 0 });

    mockApi.listSongs.mockResolvedValueOnce({ songs: [waiting], worker: 'away' });
    const first = renderLibrary();
    expect(await screen.findByText('Waiting for the PC')).toBeTruthy();
    first.unmount();

    mockApi.listSongs.mockResolvedValueOnce({ songs: [waiting], worker: 'outdated' });
    renderLibrary();
    expect(await screen.findByText('The PC needs updating')).toBeTruthy();
  });

  test('hides rename, delete and Try again from members', async () => {
    mockApi.listSongs.mockResolvedValue({
      songs: [
        makeSong({ id: 's-ready', title: 'Ready Song', status: 'ready' }),
        makeSong({ id: 's-fail', title: 'Failed Song', status: 'failed', error: 'Bad file.' }),
      ],
      worker: 'ok',
    });

    renderLibrary({ me: MEMBER });
    await screen.findByText('Ready Song');

    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Rename / })).toBeNull();
    expect(screen.queryByRole('button', { name: /Delete / })).toBeNull();
    expect(screen.getByRole('button', { name: 'Add song' })).toBeTruthy();
  });

  test('only opens ready songs', async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    mockApi.listSongs.mockResolvedValue({
      songs: [
        makeSong({ id: 's-wait', title: 'Waiting Song', status: 'waiting', progress: 0 }),
        makeSong({ id: 's-split', title: 'Splitting Song', status: 'splitting', progress: 40 }),
        makeSong({ id: 's-fail', title: 'Failed Song', status: 'failed', error: 'Bad file.' }),
        makeSong({ id: 's-ready', title: 'Ready Song', status: 'ready' }),
      ],
      worker: 'ok',
    });

    renderLibrary({ onOpen });
    await screen.findByText('Ready Song');

    await user.click(screen.getByRole('button', { name: /^Waiting Song/ }));
    await user.click(screen.getByRole('button', { name: /^Splitting Song/ }));
    await user.click(screen.getByRole('button', { name: /^Failed Song/ }));
    expect(onOpen).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: /^Ready Song/ }));
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenCalledWith('s-ready');
  });

  test('uploads both dropped files and shows upload progress', async () => {
    const first = new File(['aaa'], 'alpha.mp3', { type: 'audio/mpeg' });
    const second = new File(['bbb'], 'beta.flac', { type: 'audio/flac' });
    const firstUpload = deferred<Song>();
    const secondUpload = deferred<Song>();
    let reportFirstProgress: ((fraction: number) => void) | undefined;

    mockApi.addSong.mockImplementation((file, onProgress) => {
      if (file === first) {
        reportFirstProgress = onProgress;
        return firstUpload.promise;
      }
      return secondUpload.promise;
    });

    const { container } = renderLibrary();
    await screen.findByText('Add a song to get started.');

    fireEvent.drop(container.firstElementChild!, {
      dataTransfer: { files: [first, second] },
    });

    expect(mockApi.addSong).toHaveBeenCalledTimes(2);
    expect(mockApi.addSong).toHaveBeenNthCalledWith(1, first, expect.any(Function), expect.any(AbortSignal));
    expect(mockApi.addSong).toHaveBeenNthCalledWith(2, second, expect.any(Function), expect.any(AbortSignal));

    act(() => {
      reportFirstProgress?.(0.4);
    });
    expect(screen.getByText('Uploading, 40%')).toBeTruthy();

    await act(async () => {
      firstUpload.resolve(makeSong({ id: 'u-1', title: 'Alpha', status: 'waiting', progress: 0 }));
      secondUpload.resolve(makeSong({ id: 'u-2', title: 'Beta', status: 'waiting', progress: 0 }));
      await Promise.resolve();
    });

    expect(await screen.findByText('Alpha')).toBeTruthy();
    expect(screen.getByText('Beta')).toBeTruthy();
  });

  test('confirms deletion in an in-page dialog before removing a song', async () => {
    const user = userEvent.setup();
    mockApi.listSongs.mockResolvedValue({ songs: [makeSong({ id: 's-del', title: 'Blue Train' })], worker: 'ok' });
    mockApi.remove.mockResolvedValue(undefined);

    renderLibrary();
    await screen.findByText('Blue Train');

    await user.click(screen.getByRole('button', { name: 'Delete Blue Train' }));
    const dialog = screen.getByRole('dialog');
    expect(
      within(dialog).getByText(
        `Delete "Blue Train"? This removes the song and everyone's settings for it.`,
      ),
    ).toBeTruthy();

    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(mockApi.remove).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Delete Blue Train' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }));
    expect(mockApi.remove).toHaveBeenCalledWith('s-del');
    expect(await screen.findByText('Add a song to get started.')).toBeTruthy();
  });

  test('says who still has the song before it is deleted', async () => {
    const user = userEvent.setup();
    const songs = [
      makeSong({ id: 'a', title: 'One', people: ['Max'] }),
      makeSong({ id: 'b', title: 'Two', people: ['Ana', 'Kim', 'Max'] }),
    ];
    mockApi.listSongs.mockResolvedValue({ songs, worker: 'ok' });
    renderLibrary();
    for (const [title, words] of [
      ['One', 'Max still has this song on their list.'],
      ['Two', 'Ana, Kim and Max still have this song on their list.'],
    ]) {
      await user.click(await screen.findByRole('button', { name: `Delete ${title}` }));
      const dialog = screen.getByRole('dialog');
      expect(within(dialog).getByText(new RegExp(`${words}$`))).toBeTruthy();
      await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    }
  });

  test('a delete that fails keeps the dialog open and shows why in it', async () => {
    const user = userEvent.setup();
    mockApi.listSongs.mockResolvedValue({ songs: [makeSong({ id: 's-del', title: 'Blue Train' })], worker: 'ok' });
    mockApi.remove.mockRejectedValue(new Error('This song is in use. Close it on your other device and try again.'));

    renderLibrary();
    await user.click(await screen.findByRole('button', { name: 'Delete Blue Train' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }));

    const dialog = screen.getByRole('dialog');
    expect((await within(dialog).findByRole('alert')).textContent).toContain('This song is in use.');
    expect(screen.getByText('Blue Train')).toBeTruthy();
  });

  test('does not show SignedOut errors from loading, uploading, renaming, retrying or deleting', async () => {
    const user = userEvent.setup();

    // Load
    mockApi.listSongs.mockRejectedValueOnce(new FakeSignedOut());
    const first = renderLibrary();
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.queryByRole('alert')).toBeNull();
    first.unmount();

    // Upload, rename, retry, delete
    mockApi.listSongs.mockResolvedValue({
      songs: [
        makeSong({ id: 's-ok', title: 'Blue Train' }),
        makeSong({ id: 's-fail', title: 'Broken', status: 'failed', error: 'Bad file.' }),
      ],
      worker: 'ok',
    });
    mockApi.addSong.mockRejectedValueOnce(new FakeSignedOut());
    mockApi.rename.mockRejectedValueOnce(new FakeSignedOut());
    mockApi.retry.mockRejectedValueOnce(new FakeSignedOut());
    mockApi.remove.mockRejectedValueOnce(new FakeSignedOut());

    const { container } = renderLibrary();
    await screen.findByText('Blue Train');

    fireEvent.drop(container.firstElementChild!, { dataTransfer: { files: [new File(['a'], 'n.mp3')] } });
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.queryByRole('alert')).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Rename Blue Train' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.queryByRole('alert')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(screen.queryByRole('alert')).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Delete Blue Train' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  test('a newly added song goes to the top', async () => {
    mockApi.listSongs.mockResolvedValue({ songs: [makeSong({ id: 's-old', title: 'Older' })], worker: 'ok' });
    mockApi.addSong.mockResolvedValue(makeSong({ id: 's-new', title: 'Newer', status: 'waiting' }));
    const { container } = renderLibrary();
    await screen.findByText('Older');
    fireEvent.drop(container.firstElementChild!, { dataTransfer: { files: [new File(['a'], 'n.mp3')] } });
    await screen.findByText('Newer');
    expect([...container.querySelectorAll('.song-title')].map((e) => e.textContent)).toEqual(['Newer', 'Older']);
  });

  test('saves rename on Enter and cancels on Escape', async () => {
    const user = userEvent.setup();
    const song = makeSong({ id: 's-ren', title: 'Old Title', artist: 'Old Artist' });
    mockApi.listSongs.mockResolvedValue({ songs: [song], worker: 'ok' });
    mockApi.rename.mockResolvedValue({ ...song, title: 'New Title' });

    renderLibrary();
    await screen.findByText('Old Title');

    await user.click(screen.getByRole('button', { name: 'Rename Old Title' }));
    const titleInput = screen.getByLabelText('Title');
    await user.clear(titleInput);
    await user.type(titleInput, 'Ignored Title{Escape}');
    expect(mockApi.rename).not.toHaveBeenCalled();
    expect(screen.getByText('Old Title')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Rename Old Title' }));
    const retryInput = screen.getByLabelText('Title');
    await user.clear(retryInput);
    await user.type(retryInput, 'New Title{Enter}');

    expect(mockApi.rename).toHaveBeenCalledWith('s-ren', {
      title: 'New Title',
      artist: 'Old Artist',
    });
    expect(await screen.findByText('New Title')).toBeTruthy();
  });

  test('shows an empty message when there are no songs', async () => {
    renderLibrary();
    expect(await screen.findByText('Add a song to get started.')).toBeTruthy();
  });

  test('refreshes every 2 s only while a song is waiting or splitting', async () => {
    vi.useFakeTimers();

    mockApi.listSongs.mockResolvedValueOnce({ songs: [makeSong({ id: 's-1', status: 'ready' })], worker: 'ok' });
    const firstRender = renderLibrary();
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(mockApi.listSongs).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000);
    });
    expect(mockApi.listSongs).toHaveBeenCalledTimes(1);
    firstRender.unmount();

    mockApi.listSongs.mockReset();
    mockApi.listSongs
      .mockResolvedValueOnce({ songs: [makeSong({ id: 's-2', status: 'splitting', progress: 40 })], worker: 'ok' })
      .mockResolvedValueOnce({ songs: [makeSong({ id: 's-2', status: 'ready', progress: 100 })], worker: 'ok' });

    renderLibrary();
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(mockApi.listSongs).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1999);
    });
    expect(mockApi.listSongs).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(mockApi.listSongs).toHaveBeenCalledTimes(2);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000);
    });
    expect(mockApi.listSongs).toHaveBeenCalledTimes(2);
  });

  test('displays downloading progress bar and keeps polling active while downloading', async () => {
    vi.useFakeTimers();

    mockApi.listSongs
      .mockResolvedValueOnce({
        songs: [
          makeSong({
            id: 'yt-dl',
            title: 'Video Jam',
            status: 'downloading',
            progress: 42,
            hasVideo: true,
          }),
        ],
        worker: 'ok',
      })
      .mockResolvedValueOnce({
        songs: [
          makeSong({
            id: 'yt-dl',
            title: 'Video Jam',
            status: 'ready',
            progress: 100,
            hasVideo: true,
          }),
        ],
        worker: 'ok',
      });

    renderLibrary();
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.getByText('Downloading, 42%')).toBeTruthy();
    const progress = screen.getByRole('progressbar', {
      name: 'Downloading progress for Video Jam',
    }) as HTMLProgressElement;
    expect(progress.value).toBe(42);
    expect(mockApi.listSongs).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(mockApi.listSongs).toHaveBeenCalledTimes(2);
  });
});
