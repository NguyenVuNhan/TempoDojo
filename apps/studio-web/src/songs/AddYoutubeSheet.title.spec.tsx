import { act, fireEvent, render, screen, within } from '@testing-library/react';
import type { Song } from '@tempodojo/core-songlab';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Splits, SplitView } from '../stem/useSplits';
import { AddYoutubeSheet } from './AddYoutubeSheet';
import { SongsScreen } from './SongsScreen';
import type { SongLibrary } from './types';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const ID_A = 'dQw4w9WgXcQ';
const ID_B = 'gset79KMmt0';
const LINK_A = `https://youtu.be/${ID_A}`;
const LINK_A_WATCH = `https://www.youtube.com/watch?v=${ID_A}`;
const LINK_B = `https://youtu.be/${ID_B}`;

describe('AddYoutubeSheet title lookup', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function setup(opts: { withStem?: boolean; fetchTitle?: (id: string, signal?: AbortSignal) => Promise<string | null> } = {}) {
    const onClose = vi.fn();
    const onAdd = vi.fn(async () => undefined);
    const fetchTitle = opts.fetchTitle ?? vi.fn(async () => null);
    const view = render(
      <AddYoutubeSheet
        open
        onClose={onClose}
        onAdd={onAdd}
        withStem={opts.withStem ?? false}
        fetchTitle={fetchTitle}
      />,
    );
    const dialog = screen.getByRole('dialog', { name: 'Add a YouTube video' });
    const link = within(dialog).getByRole('textbox', { name: 'Link' }) as HTMLInputElement;
    const title = within(dialog).getByRole('textbox', { name: 'Title' }) as HTMLInputElement;
    const add = within(dialog).getByRole('button', { name: 'Add video' });
    const cancel = within(dialog).getByRole('button', { name: 'Cancel' });
    return { ...view, dialog, link, title, add, cancel, onClose, onAdd, fetchTitle };
  }

  it('asks after 300 ms unchanged and fills the title while showing placeholder', async () => {
    const d = deferred<string | null>();
    const fetchTitle = vi.fn<(id: string, signal?: AbortSignal) => Promise<string | null>>(
      async () => await d.promise,
    );
    const { link, title } = setup({ fetchTitle });

    fireEvent.change(link, { target: { value: LINK_A } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(299);
    });
    expect(fetchTitle).not.toHaveBeenCalled();
    expect(title.placeholder).toBe('');

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(fetchTitle).toHaveBeenCalledTimes(1);
    expect(fetchTitle.mock.calls[0][0]).toBe(ID_A);
    expect(title.placeholder).toBe('Getting the title…');

    await act(async () => {
      d.resolve('Rosanna');
      await d.promise;
    });
    expect(title.value).toBe('Rosanna');
    expect(title.placeholder).toBe('');
  });

  it('resets the debounce timer when the video id changes before 300 ms', async () => {
    const fetchTitle = vi.fn(async (id: string) => (id === ID_B ? 'Snowman' : 'Rosanna'));
    const { link, title } = setup({ fetchTitle });

    fireEvent.change(link, { target: { value: LINK_A } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    fireEvent.change(link, { target: { value: LINK_B } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(299);
    });
    expect(fetchTitle).not.toHaveBeenCalled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(fetchTitle).toHaveBeenCalledTimes(1);
    expect(fetchTitle.mock.calls[0][0]).toBe(ID_B);
    expect(title.value).toBe('Snowman');
  });

  it('does not ask for an invalid link or again for the same video id', async () => {
    const fetchTitle = vi.fn(async () => 'Rosanna');
    const { link, title } = setup({ fetchTitle });

    fireEvent.change(link, { target: { value: 'https://vimeo.com/12345' } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(fetchTitle).not.toHaveBeenCalled();

    fireEvent.change(link, { target: { value: LINK_A } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });
    expect(fetchTitle).toHaveBeenCalledTimes(1);
    expect(title.value).toBe('Rosanna');

    fireEvent.change(link, { target: { value: LINK_A_WATCH } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(fetchTitle).toHaveBeenCalledTimes(1);
  });

  it('does not overwrite a title the person typed before the answer arrived', async () => {
    const d = deferred<string | null>();
    const fetchTitle = vi.fn<(id: string, signal?: AbortSignal) => Promise<string | null>>(
      async () => await d.promise,
    );
    const { link, title } = setup({ fetchTitle });

    fireEvent.change(link, { target: { value: LINK_A } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });
    expect(title.placeholder).toBe('Getting the title…');

    fireEvent.change(title, { target: { value: 'My custom title' } });

    await act(async () => {
      d.resolve('Server title');
      await d.promise;
    });
    expect(title.value).toBe('My custom title');
    expect(title.placeholder).toBe('');
  });

  it('replaces an auto-filled title when the link changes, and clears it if lookup returns null', async () => {
    const fetchTitle = vi.fn(async (id: string) => {
      if (id === ID_A) return 'Rosanna';
      return null;
    });
    const { link, title } = setup({ fetchTitle });

    fireEvent.change(link, { target: { value: LINK_A } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });
    expect(title.value).toBe('Rosanna');

    fireEvent.change(link, { target: { value: LINK_B } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });
    expect(fetchTitle).toHaveBeenCalledTimes(2);
    expect(fetchTitle.mock.calls[1][0]).toBe(ID_B);
    expect(title.value).toBe('');
  });

  it('replaces an auto-filled title with the new video title when the link changes', async () => {
    const fetchTitle = vi.fn(async (id: string) => (id === ID_A ? 'Rosanna' : 'Snowman'));
    const { link, title } = setup({ fetchTitle });

    fireEvent.change(link, { target: { value: LINK_A } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });
    expect(title.value).toBe('Rosanna');

    fireEvent.change(link, { target: { value: LINK_B } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });
    expect(title.value).toBe('Snowman');
  });

  it('drops a late answer for an earlier link and aborts the earlier request', async () => {
    const dA = deferred<string | null>();
    const dB = deferred<string | null>();
    const signals: (AbortSignal | undefined)[] = [];
    const fetchTitle = vi.fn(async (id: string, signal?: AbortSignal) => {
      signals.push(signal);
      return id === ID_A ? await dA.promise : await dB.promise;
    });
    const { link, title } = setup({ fetchTitle });

    fireEvent.change(link, { target: { value: LINK_A } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });
    expect(signals[0]?.aborted).toBe(false);

    fireEvent.change(link, { target: { value: LINK_B } });
    expect(signals[0]?.aborted).toBe(true);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });
    await act(async () => {
      dB.resolve('Snowman');
      await dB.promise;
    });
    expect(title.value).toBe('Snowman');

    await act(async () => {
      dA.resolve('Late Rosanna');
      await dA.promise;
    });
    expect(title.value).toBe('Snowman');
  });

  it('stops asking and aborts when closed', async () => {
    const d = deferred<string | null>();
    let seenSignal: AbortSignal | undefined;
    const fetchTitle = vi.fn(async (_id: string, signal?: AbortSignal) => {
      seenSignal = signal;
      return await d.promise;
    });
    const { link, cancel, rerender, onClose, onAdd } = setup({ fetchTitle });

    fireEvent.change(link, { target: { value: LINK_A } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });
    expect(seenSignal?.aborted).toBe(false);

    fireEvent.click(cancel);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(seenSignal?.aborted).toBe(true);

    rerender(
      <AddYoutubeSheet open={false} onClose={onClose} onAdd={onAdd} withStem={false} fetchTitle={fetchTitle} />,
    );
    await act(async () => {
      d.resolve('Late title');
      await d.promise;
    });
    expect(fetchTitle).toHaveBeenCalledTimes(1);
  });

  it('adds at once with the title as it stands if Add is pressed before the answer arrives', async () => {
    const d = deferred<string | null>();
    let seenSignal: AbortSignal | undefined;
    const fetchTitle = vi.fn(async (_id: string, signal?: AbortSignal) => {
      seenSignal = signal;
      return await d.promise;
    });
    const { link, add, onAdd, onClose } = setup({ fetchTitle });

    fireEvent.change(link, { target: { value: LINK_A } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });

    await act(async () => {
      fireEvent.click(add);
    });

    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(onAdd).toHaveBeenCalledWith({ url: LINK_A, title: '', bpm: null });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(seenSignal?.aborted).toBe(true);
  });

  it('shows the STEM hint under BPM when withStem is true, and the existing hint otherwise', () => {
    const without = setup({ withStem: false });
    expect(
      within(without.dialog).getByText('Only needed for a count-in before each loop.'),
    ).toBeTruthy();
    without.unmount();

    const withS = setup({ withStem: true });
    expect(
      within(withS.dialog).getByText('STEM fills this in when it has finished the song.'),
    ).toBeTruthy();
  });

  it('passes withStem to AddYoutubeSheet from SongsScreen based on splits', () => {
    const library: SongLibrary = {
      loaded: true,
      songs: [],
      importFile: vi.fn(),
      addYoutube: vi.fn(),
      update: vi.fn(),
      remove: vi.fn(),
      touch: vi.fn(),
      file: vi.fn(),
    };
    const makeSplits = (view: SplitView): Splits => ({
      view: vi.fn<(song: Song) => SplitView>(() => view),
      ask: vi.fn(async () => undefined),
      forget: vi.fn(async () => undefined),
    });

    const { rerender } = render(
      <SongsScreen library={library} onOpen={vi.fn()} splits={makeSplits({ kind: 'none' })} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Add YouTube link' }));
    expect(screen.getByText('Only needed for a count-in before each loop.')).toBeTruthy();

    rerender(
      <SongsScreen
        library={library}
        onOpen={vi.fn()}
        splits={makeSplits({ kind: 'offer', error: null })}
      />,
    );
    expect(screen.getByText('STEM fills this in when it has finished the song.')).toBeTruthy();
  });
});
