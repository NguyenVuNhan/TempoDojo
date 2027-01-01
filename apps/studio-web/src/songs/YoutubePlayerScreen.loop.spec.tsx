import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { Song } from '@tempodojo/core-songlab';
import { FakeEngine } from '../metronome/test-utils';
import { FakeSplitPlayer } from '../stem/test-utils';
import { fakeFactories, songRow, type FakeVideoPlayer } from './test-utils';
import type { SongLibrary } from './types';
import { YoutubePlayerScreen } from './YoutubePlayerScreen';

const css = readFileSync(resolve(import.meta.dirname, 'song-player.css'), 'utf8');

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
  song?: Partial<Song>;
  withSplit?: boolean;
}

const setup = async ({ song: patch = {}, withSplit = false }: SetupOptions = {}) => {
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
  const splitPlayer = new FakeSplitPlayer();
  const split = withSplit
    ? {
        open: vi.fn(() => splitPlayer),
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
  return { ...f, song, library, engine, splitPlayer, split, unmount: r.unmount };
};

const mark = async (edge: 'A' | 'B') => {
  await looks();
  const bracket = screen.getByRole('slider', { name: edge === 'A' ? 'Loop start A' : 'Loop end B' });
  fireEvent.pointerDown(bracket, { pointerId: 1, clientX: 40 });
  fireEvent.pointerUp(bracket, { pointerId: 1, clientX: 40 });
};

const looks = () => act(() => new Promise<void>((r) => setTimeout(r, 40)));

const playTo = async (video: Pick<FakeVideoPlayer, 't'>, to: number) => {
  while (video.t < to) {
    video.t = Math.min(to, video.t + 1);
    await looks();
  }
};

describe('YoutubePlayerScreen remove loop ✕', () => {
  it('hides the remove-loop button when A is not set', async () => {
    await setup();
    expect(screen.queryAllByRole('button', { name: 'Remove loop' })).toHaveLength(0);
  });

  it('shows ✕ after B in the readout and in the head line when only A is set, clears it, and focuses Play', async () => {
    const { video, library } = await setup();
    video.t = 12;
    await mark('A');

    const readout = document.querySelector('.yt-readout') as HTMLElement;
    const head = document.querySelector('.song-head') as HTMLElement;
    const readoutBtn = within(readout).getByRole('button', { name: 'Remove loop' });
    const headBtn = within(head).getByRole('button', { name: 'Remove loop' });

    expect(headBtn.classList.contains('in-readout')).toBe(true);
    for (const btn of [readoutBtn, headBtn]) {
      const svg = btn.querySelector('svg');
      expect(svg?.getAttribute('viewBox')).toBe('0 0 24 24');
      expect(svg?.getAttribute('aria-hidden')).toBe('true');
    }

    const bSpan = [...readout.querySelectorAll('span')].find((el) => el.querySelector('small')?.textContent === 'B');
    if (!bSpan) throw new Error('expected B readout span');
    expect(bSpan.compareDocumentPosition(readoutBtn) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    fireEvent.click(readoutBtn);
    expect(library.update).toHaveBeenLastCalledWith(expect.objectContaining({ loop: null }));
    expect(screen.queryAllByRole('button', { name: 'Remove loop' })).toHaveLength(0);
    expect(screen.getByText('Tap or drag A to loop')).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Play' }));
  });

  it('clears a set-but-off loop from the head-line ✕ and focuses Play, while Clear loop stays in Song options', async () => {
    const { library } = await setup({ song: { loop: { kind: 'time', startSec: 12, endSec: 45 } } });
    expect(screen.getByRole('checkbox', { name: 'Loop' })).toHaveProperty('checked', false);

    // Clear loop is still present in Song options.
    fireEvent.click(screen.getByRole('button', { name: 'Song options' }));
    expect(screen.getByRole('button', { name: 'Clear loop' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));

    const head = document.querySelector('.song-head') as HTMLElement;
    fireEvent.click(within(head).getByRole('button', { name: 'Remove loop' }));

    expect(library.update).toHaveBeenLastCalledWith(expect.objectContaining({ loop: null }));
    expect(screen.getByRole('checkbox', { name: 'Loop' })).toHaveProperty('disabled', true);
    expect(screen.queryAllByRole('button', { name: 'Remove loop' })).toHaveLength(0);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Play' }));
  });

  it('stops a running loop and lets the music go on past B without pausing or seeking', async () => {
    const { video, library } = await setup({ song: { loop: { kind: 'time', startSec: 10, endSec: 14 } } });
    video.t = 10;
    fireEvent.click(screen.getByRole('checkbox', { name: 'Loop' }));
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    await looks();

    video.pause.mockClear();
    video.seek.mockClear();

    const readout = document.querySelector('.yt-readout') as HTMLElement;
    fireEvent.click(within(readout).getByRole('button', { name: 'Remove loop' }));

    expect(library.update).toHaveBeenLastCalledWith(expect.objectContaining({ loop: null }));
    expect(screen.getByRole('checkbox', { name: 'Loop' })).toHaveProperty('checked', false);
    expect(screen.getByRole('checkbox', { name: 'Loop' })).toHaveProperty('disabled', true);
    expect(video.pause).not.toHaveBeenCalled();
    expect(video.seek).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Stop' }));

    // Playing past the old B does not jump back to A.
    await playTo(video, 16);
    expect(video.seek).not.toHaveBeenCalled();
    expect(video.t).toBe(16);
  });

  it('stops a running split loop and lets the split player keep playing', async () => {
    const { splitPlayer, library } = await setup({
      withSplit: true,
      song: { loop: { kind: 'time', startSec: 10, endSec: 14 } },
    });
    splitPlayer.t = 10;
    fireEvent.click(screen.getByRole('checkbox', { name: 'Loop' }));
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    await looks();

    splitPlayer.pause.mockClear();
    splitPlayer.seek.mockClear();

    const readout = document.querySelector('.yt-readout') as HTMLElement;
    fireEvent.click(within(readout).getByRole('button', { name: 'Remove loop' }));

    expect(splitPlayer.setLoop).toHaveBeenLastCalledWith(null);
    expect(library.update).toHaveBeenLastCalledWith(expect.objectContaining({ loop: null }));
    expect(splitPlayer.pause).not.toHaveBeenCalled();
    expect(splitPlayer.seek).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Stop' }));

    await playTo(splitPlayer, 16);
    expect(splitPlayer.seek).not.toHaveBeenCalled();
    expect(splitPlayer.t).toBe(16);
  });
});

describe('YoutubePlayerScreen count placement', () => {
  it('shows the count in the readout place and beside the head line, never inside or over .yt-video-box', async () => {
    const { video, engine } = await setup({ song: { loop: { kind: 'time', startSec: 20, endSec: 23 }, bpm: 120 } });
    fireEvent.click(screen.getByRole('button', { name: 'Song options' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Count-in' }));
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Loop' }));

    video.t = 20;
    act(() => video.emitPlaying(true));
    await looks();
    await playTo(video, 23);
    await looks();

    act(() => engine.emit({ bar: 0, pulse: 1, sub: 0 }));

    const videoBox = document.querySelector('.yt-video-box') as HTMLElement;
    const readout = document.querySelector('.yt-readout') as HTMLElement;
    const head = document.querySelector('.song-head') as HTMLElement;
    const readoutCount = readout.querySelector('.stage-count');
    const headCount = head.querySelector('.yt-head-count');

    expect(readoutCount?.textContent).toBe('2');
    expect(headCount?.textContent).toBe('2');
    expect(headCount?.classList.contains('in-readout')).toBe(true);
    // While counting, the count stands in the readout's place instead of A/B.
    expect(readout.querySelector('button[aria-label="Remove loop"]')).toBeNull();
    // Nothing besides the video slot lies inside .yt-video-box, and neither count is inside it.
    expect(videoBox.contains(readoutCount)).toBe(false);
    expect(videoBox.contains(headCount)).toBe(false);
    expect(videoBox.children).toHaveLength(1);
    expect(videoBox.firstElementChild?.className).toBe('yt-video-slot');

    act(() => engine.emit({ bar: 1, pulse: 0, sub: 0 }));
    expect(document.querySelector('.stage-count')).toBeNull();
    expect(document.querySelector('.yt-head-count')).toBeNull();
    expect(within(readout).getByRole('button', { name: 'Remove loop' })).toBeTruthy();
  });

  it('never overlays .stage-count on .yt-stage in CSS and styles ✕ as a 48px circle', () => {
    expect(css).toMatch(/\.stage:not\(\.yt-stage\)\s+\.stage-count\b[^}]*position:\s*absolute/s);
    expect(css).not.toMatch(/\.yt-stage\s+\.stage-count\b[^}]*position:\s*absolute/s);
    expect(css).toMatch(/\.yt-clear-loop\b[^}]*width:\s*48px[^}]*height:\s*48px[^}]*border-radius:\s*50%/s);
    expect(css).toMatch(/\.song-head\s+\.in-readout\b[^}]*display:\s*none/s);
  });
});
