// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { VideoOverlay, type VideoOverlayProps } from './VideoOverlay';

class FakeEngine extends EventTarget {
  playing = false;
  at = 0;
  position = () => this.at;
}

function makeProps(overrides: Partial<VideoOverlayProps> = {}): VideoOverlayProps {
  return {
    src: '/api/songs/song-1/video',
    engine: new FakeEngine(),
    playing: false,
    speed: 100,
    loopOn: false,
    hasLoop: true,
    click: false,
    drumsMuted: false,
    onTogglePlay: vi.fn(),
    onBack: vi.fn(),
    onToggleDrumsMute: vi.fn(),
    onToggleLoop: vi.fn(),
    onToggleClick: vi.fn(),
    onSpeed: vi.fn(),
    onClose: vi.fn(),
    ...overrides,
  };
}

describe('VideoOverlay', () => {
  beforeEach(() => {
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => Promise.resolve());
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    Object.defineProperty(navigator, 'wakeLock', {
      configurable: true,
      value: undefined,
    });
  });

  test('renders muted playsinline video with only Show controls button visible initially', () => {
    const props = makeProps();
    const { container } = render(<VideoOverlay {...props} />);

    const video = container.querySelector('video');
    expect(video).not.toBeNull();
    expect(video!.muted).toBe(true);
    expect(video!.hasAttribute('playsinline')).toBe(true);
    expect(video!.getAttribute('src')).toBe('/api/songs/song-1/video');

    const toggle = screen.getByRole('button', { name: 'Show controls' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('button', { name: 'Play or pause' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Exit fullscreen' })).toBeNull();
  });

  test('Show controls reveals all overlay controls and Hide controls hides them again', async () => {
    const user = userEvent.setup();
    const props = makeProps({ hasLoop: false, drumsMuted: true, speed: 80 });
    render(<VideoOverlay {...props} />);

    await user.click(screen.getByRole('button', { name: 'Show controls' }));

    const hideBtn = screen.getByRole('button', { name: 'Hide controls' });
    expect(hideBtn.getAttribute('aria-expanded')).toBe('true');

    expect(screen.getByRole('button', { name: 'Play or pause' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Back 5 seconds' })).toBeTruthy();

    const muteDrums = screen.getByRole('button', { name: 'Mute drums' });
    expect(muteDrums.getAttribute('aria-pressed')).toBe('true');

    const loopBtn = screen.getByRole('button', { name: 'Loop' });
    expect((loopBtn as HTMLButtonElement).disabled).toBe(true);

    expect(screen.getByRole('button', { name: 'Metronome click' })).toBeTruthy();

    const speedSlider = screen.getByRole('slider', { name: 'Speed' }) as HTMLInputElement;
    expect(speedSlider.min).toBe('50');
    expect(speedSlider.max).toBe('100');
    expect(speedSlider.step).toBe('5');
    expect(speedSlider.value).toBe('80');

    expect(screen.getByRole('button', { name: 'Exit fullscreen' })).toBeTruthy();

    await user.click(hideBtn);
    expect(screen.getByRole('button', { name: 'Show controls' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Play or pause' })).toBeNull();
  });

  test('Mute drums calls onToggleDrumsMute, Escape calls onClose, Space calls onTogglePlay and stops parent propagation', async () => {
    const user = userEvent.setup();
    const props = makeProps();
    const parentSpaceHandler = vi.fn();
    window.addEventListener('keydown', parentSpaceHandler);

    try {
      render(<VideoOverlay {...props} />);

      await user.click(screen.getByRole('button', { name: 'Show controls' }));
      await user.click(screen.getByRole('button', { name: 'Mute drums' }));
      expect(props.onToggleDrumsMute).toHaveBeenCalledTimes(1);

      fireEvent.keyDown(window, { key: ' ', code: 'Space' });
      expect(props.onTogglePlay).toHaveBeenCalledTimes(1);
      expect(parentSpaceHandler).not.toHaveBeenCalled();

      fireEvent.keyDown(window, { key: 'Escape', code: 'Escape' });
      expect(props.onClose).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener('keydown', parentSpaceHandler);
    }
  });

  test('requests wake lock while playing and releases it when paused or unmounted', async () => {
    const release = vi.fn(() => Promise.resolve());
    const request = vi.fn(() => Promise.resolve({ release } as unknown as WakeLockSentinel));
    Object.defineProperty(navigator, 'wakeLock', {
      configurable: true,
      value: { request },
    });

    const props = makeProps({ playing: false });
    const { rerender, unmount } = render(<VideoOverlay {...props} />);
    expect(request).not.toHaveBeenCalled();

    rerender(<VideoOverlay {...props} playing={true} />);
    await Promise.resolve();
    expect(request).toHaveBeenCalledWith('screen');
    expect(release).not.toHaveBeenCalled();

    rerender(<VideoOverlay {...props} playing={false} />);
    expect(release).toHaveBeenCalledTimes(1);

    rerender(<VideoOverlay {...props} playing={true} />);
    await Promise.resolve();
    expect(request).toHaveBeenCalledTimes(2);

    unmount();
    expect(release).toHaveBeenCalledTimes(2);
  });

  test('Play button and Space call video.play() when paused and do NOT call video.play() when already playing', async () => {
    const user = userEvent.setup();
    const playSpy = vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => Promise.resolve());
    const engine = new FakeEngine();
    const props = makeProps({ engine, playing: false });

    const { rerender } = render(<VideoOverlay {...props} />);
    await user.click(screen.getByRole('button', { name: 'Show controls' }));

    playSpy.mockClear();
    await user.click(screen.getByRole('button', { name: 'Play or pause' }));
    expect(playSpy).toHaveBeenCalledTimes(1);
    expect(props.onTogglePlay).toHaveBeenCalledTimes(1);

    playSpy.mockClear();
    fireEvent.keyDown(window, { key: ' ', code: 'Space' });
    expect(playSpy).toHaveBeenCalledTimes(1);
    expect(props.onTogglePlay).toHaveBeenCalledTimes(2);

    // When already playing, neither Play/Pause button nor Space calls video.play()
    engine.playing = true;
    rerender(<VideoOverlay {...props} engine={engine} playing={true} />);
    playSpy.mockClear();

    await user.click(screen.getByRole('button', { name: 'Play or pause' }));
    expect(playSpy).not.toHaveBeenCalled();
    expect(props.onTogglePlay).toHaveBeenCalledTimes(3);

    fireEvent.keyDown(window, { key: ' ', code: 'Space' });
    expect(playSpy).not.toHaveBeenCalled();
    expect(props.onTogglePlay).toHaveBeenCalledTimes(4);
  });
});
