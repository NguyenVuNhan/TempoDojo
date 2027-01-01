import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Song } from '@tempodojo/core-songlab';
import { FakeEngine } from '../metronome/test-utils';
import { FakeSplitPlayer } from '../stem/test-utils';
import { fakeFactories, songRow } from './test-utils';
import type { SongLibrary } from './types';
import { YoutubePlayerScreen } from './YoutubePlayerScreen';

const fakeLibrary = (song: Song): SongLibrary => ({
  loaded: true,
  songs: [song],
  importFile: vi.fn(),
  addYoutube: vi.fn(),
  rename: vi.fn(async () => undefined),
  update: vi.fn(async () => undefined),
  remove: vi.fn(),
  touch: vi.fn(async () => undefined),
  file: vi.fn(async () => undefined),
});

interface SetupOptions {
  withSplit?: boolean;
  song?: Partial<Song>;
}

const setup = async ({ withSplit = true, song: patch }: SetupOptions = {}) => {
  const song = songRow('y', {
    title: 'Rosanna',
    kind: 'youtube',
    fileId: null,
    fileName: null,
    youtubeId: 'dQw4w9WgXcQ',
    ...patch,
  });
  const library = fakeLibrary(song);
  const f = fakeFactories();
  const engine = new FakeEngine();
  const player = new FakeSplitPlayer();
  const split = withSplit
    ? {
        open: vi.fn(() => player),
        drums: false,
        onDrums: vi.fn(),
        onNormal: vi.fn(),
        onLost: vi.fn(),
        onEnterCode: vi.fn(),
      }
    : undefined;

  const r = render(
    <YoutubePlayerScreen
      song={song}
      library={library}
      players={f.factories}
      engine={engine}
      exercises={[]}
      onBack={vi.fn()}
      onOpenExercise={vi.fn()}
      pollMs={10}
      split={split}
    />,
  );

  await act(async () => undefined);
  await waitFor(() =>
    expect(screen.getByRole('slider', { name: 'Loop end B' }).getAttribute('aria-valuemax')).toBe('240'),
  );

  return { ...f, song, library, engine, player, split, unmount: r.unmount };
};

describe('YoutubePlayerScreen fill screen', () => {
  it("shows the Fill screen button also without split, with YouTube's own button there", async () => {
    await setup({ withSplit: false });
    expect(screen.queryByRole('button', { name: 'Exit fill screen' })).toBeNull();
    expect(screen.getByRole('main').getAttribute('data-fill')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Fill screen' }));
    expect(screen.getByRole('main').getAttribute('data-fill')).toBe('true');
    expect(screen.getByRole('main').getAttribute('data-touch')).toBe('youtube');
  });

  it('places the Fill screen button before the BPM in the head with the corner icon', async () => {
    await setup({ song: { bpm: 132 } });
    const button = screen.getByRole('button', { name: 'Fill screen' });
    const head = document.querySelector('.song-head');
    const bpm = document.querySelector('.song-bpm');
    const svg = button.querySelector('svg');
    const path = svg?.querySelector('path');

    expect(button.className).toBe('song-fill');
    expect(head?.contains(button)).toBe(true);
    expect(bpm).not.toBeNull();
    expect(button.compareDocumentPosition(bpm!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(svg?.getAttribute('viewBox')).toBe('0 0 20 20');
    expect(path?.getAttribute('d')).toBe('M3 7V3H7M13 3H17V7M17 13V17H13M7 17H3V13');
    expect(screen.getByRole('main').getAttribute('data-fill')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Exit fill screen' })).toBeNull();
  });

  it('sets data-fill, exits on Exit, keeps the same video slot node, and does not reopen the player', async () => {
    const { split } = await setup();
    const main = screen.getByRole('main');
    const slot = document.querySelector('.yt-video-slot');
    expect(slot).not.toBeNull();
    expect(split?.open).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Fill screen' }));
    expect(main.getAttribute('data-fill')).toBe('true');
    const exit = screen.getByRole('button', { name: 'Exit fill screen' });
    expect(exit.closest('.yt-stage')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Song options' })).toBeNull();
    expect(document.querySelector('.yt-video-slot')).toBe(slot);
    expect(split?.open).toHaveBeenCalledTimes(1);

    fireEvent.click(exit);
    expect(main.getAttribute('data-fill')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Exit fill screen' })).toBeNull();
    expect(document.querySelector('.yt-video-slot')).toBe(slot);
    expect(split?.open).toHaveBeenCalledTimes(1);
  });

  it('shows elapsed time and duration on the track once the video is ready', async () => {
    const { video } = await setup({ withSplit: false });
    video.length = 0;
    await waitFor(() => expect(document.querySelector('.loop-end')).toBeNull());
    video.t = 32;
    video.length = 314;
    const now = await screen.findByText('0:32');
    const total = screen.getByText('5:14');
    expect(now.getAttribute('aria-hidden')).toBe('true');
    expect(total.getAttribute('aria-hidden')).toBe('true');
    expect(now.parentElement).toBe(document.querySelector('.loop-track'));
    expect(total.parentElement).toBe(document.querySelector('.loop-track'));
  });

  it('keeps the bar under the video in fullscreen and sets the loop by dragging B', async () => {
    vi.stubGlobal('innerWidth', 320);
    vi.stubGlobal('innerHeight', 568);
    try {
      const { library } = await setup({ song: { loop: { kind: 'time', startSec: 29, endSec: 40 } } });
      fireEvent.click(screen.getByRole('button', { name: 'Fill screen' }));

      const main = screen.getByRole('main');
      expect(main.getAttribute('data-turned')).toBe('true');
      const b = screen.getByRole('slider', { name: 'Loop end B' });
      const deck = b.closest('.deck');
      expect(deck?.previousElementSibling).toBe(main.querySelector('.yt-stage'));
      vi.spyOn(b.parentElement!, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 100, 30, 240));
      // No times at the ends in fullscreen.
      expect(screen.queryByText('0:00')).toBeNull();
      expect(screen.queryByText('4:00')).toBeNull();

      fireEvent.pointerDown(b, { pointerId: 1, clientX: 20, clientY: 140 });
      fireEvent.pointerMove(b, { pointerId: 1, clientX: 20, clientY: 148 });
      expect(screen.getByText('B 0:48').closest('.deck')).toBe(deck);
      fireEvent.pointerUp(b, { pointerId: 1, clientX: 20, clientY: 148 });

      expect(screen.queryByText('B 0:48')).toBeNull();
      expect(b.getAttribute('aria-valuetext')).toBe('0:48');
      expect(screen.getByRole('button', { name: 'Loop' }).getAttribute('aria-pressed')).toBe('true');
      expect(library.update).toHaveBeenLastCalledWith(
        expect.objectContaining({ loop: { kind: 'time', startSec: 29, endSec: 48 } }),
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('exits fill screen on Escape while keeping the same video slot node', async () => {
    const { split } = await setup();
    const main = screen.getByRole('main');
    const slot = document.querySelector('.yt-video-slot');

    fireEvent.click(screen.getByRole('button', { name: 'Fill screen' }));
    expect(main.getAttribute('data-fill')).toBe('true');

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(main.getAttribute('data-fill')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Exit fill screen' })).toBeNull();
    expect(document.querySelector('.yt-video-slot')).toBe(slot);
    expect(split?.open).toHaveBeenCalledTimes(1);
  });

  it('Escape in an open sheet only closes the sheet', async () => {
    await setup();
    const main = screen.getByRole('main');

    fireEvent.click(screen.getByRole('button', { name: 'Fill screen' }));
    expect(main.getAttribute('data-fill')).toBe('true');

    fireEvent.click(screen.getByRole('button', { name: 'All settings' }));
    fireEvent.click(screen.getByRole('button', { name: 'Song options' }));
    const dialog = screen.getByRole('dialog', { name: 'Song options' });
    fireEvent.keyDown(dialog, { key: 'Escape' });

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(main.getAttribute('data-fill')).toBe('true');
    expect(screen.getByRole('button', { name: 'Exit fill screen' })).toBeTruthy();

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(main.getAttribute('data-fill')).toBeNull();
  });
});
