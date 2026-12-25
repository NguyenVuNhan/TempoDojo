// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { useVideoSync } from './useVideoSync';

class FakeEngine extends EventTarget {
  playing = false;
  buffering = false;
  at = 0;
  position = () => this.at;

  setPlaying(playing: boolean, at = this.at) {
    this.playing = playing;
    this.at = at;
    this.dispatchEvent(new Event('change'));
  }

  setBuffering(buffering: boolean, at = this.at) {
    this.buffering = buffering;
    this.at = at;
    this.dispatchEvent(new Event('change'));
  }

  seek(at: number) {
    this.at = at;
    this.dispatchEvent(new Event('seek'));
  }

  wrap(at: number) {
    this.at = at;
    this.dispatchEvent(new Event('wrapped'));
  }
}

function makeVideo(readyState = 4) {
  const video = document.createElement('video');
  let currentTime = 0;
  let paused = true;
  let seeking = false;
  let ended = false;
  let duration = NaN;

  Object.defineProperty(video, 'readyState', {
    configurable: true,
    get: () => readyState,
  });
  Object.defineProperty(video, 'paused', {
    configurable: true,
    get: () => paused,
  });
  Object.defineProperty(video, 'seeking', {
    configurable: true,
    get: () => seeking,
  });
  Object.defineProperty(video, 'ended', {
    configurable: true,
    get: () => ended,
  });
  Object.defineProperty(video, 'duration', {
    configurable: true,
    get: () => duration,
  });
  Object.defineProperty(video, 'currentTime', {
    configurable: true,
    get: () => currentTime,
    set: (v: number) => {
      currentTime = v;
    },
  });

  const play = vi.fn(() => {
    paused = false;
    return Promise.resolve();
  });
  const pause = vi.fn(() => {
    paused = true;
  });

  video.play = play;
  video.pause = pause;

  return {
    video,
    play,
    pause,
    setReadyState(next: number) {
      readyState = next;
    },
    setPaused(next: boolean) {
      paused = next;
    },
    setSeeking(next: boolean) {
      seeking = next;
    },
    setEnded(next: boolean) {
      ended = next;
    },
    setDuration(next: number) {
      duration = next;
    },
  };
}

describe('useVideoSync', () => {
  let rafQueue: Array<{ id: number; cb: FrameRequestCallback }>;
  let nextRafId: number;

  beforeEach(() => {
    rafQueue = [];
    nextRafId = 1;
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb: FrameRequestCallback) => {
      const id = nextRafId++;
      rafQueue.push({ id, cb });
      return id;
    });
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id: number) => {
      rafQueue = rafQueue.filter((item) => item.id !== id);
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function flushRaf(time = 16) {
    const batch = rafQueue.splice(0);
    for (const item of batch) {
      item.cb(time);
    }
  }

  test('sets video.muted = true and video.playbackRate = speed / 100', () => {
    const engine = new FakeEngine();
    const { video } = makeVideo();
    video.muted = false;
    const videoRef = { current: video };

    const { rerender } = renderHook(
      ({ speed }) => useVideoSync(videoRef, engine, speed),
      { initialProps: { speed: 75 } },
    );

    expect(video.muted).toBe(true);
    expect(video.playbackRate).toBe(0.75);

    rerender({ speed: 50 });
    expect(video.playbackRate).toBe(0.5);
  });

  test('plays/pauses video on engine change events and snaps currentTime on wrapped events', () => {
    const engine = new FakeEngine();
    const { video, play, pause } = makeVideo(4);
    const videoRef = { current: video };

    renderHook(() => useVideoSync(videoRef, engine, 100));

    act(() => {
      engine.setPlaying(true, 12.5);
    });
    expect(play).toHaveBeenCalled();
    expect(video.currentTime).toBe(12.5);

    act(() => {
      engine.wrap(4.0);
    });
    expect(video.currentTime).toBe(4.0);

    act(() => {
      engine.setPlaying(false, 6.2);
    });
    expect(pause).toHaveBeenCalled();
    expect(video.currentTime).toBe(6.2);
  });

  test('corrects drift > 0.15s on animation frame when readyState >= 2 and ignores drift <= 0.15s', () => {
    const engine = new FakeEngine();
    const { video } = makeVideo(4);
    const videoRef = { current: video };

    renderHook(() => useVideoSync(videoRef, engine, 100));

    act(() => {
      engine.setPlaying(true, 10.0);
    });
    expect(video.currentTime).toBe(10.0);

    // Within threshold (0.10s drift): should not overwrite currentTime
    engine.at = 10.5;
    video.currentTime = 10.4;
    act(() => {
      flushRaf(16);
    });
    expect(video.currentTime).toBe(10.4);

    // Exceeds threshold (0.20s drift): should snap to engine.position()
    engine.at = 11.0;
    video.currentTime = 10.8;
    act(() => {
      flushRaf(32);
    });
    expect(video.currentTime).toBe(11.0);
  });

  test('does not throw or stall when readyState === 0 or video.play() rejects', async () => {
    const engine = new FakeEngine();
    const { video, play, setReadyState } = makeVideo(0);
    play.mockImplementation(() => Promise.reject(new Error('Autoplay blocked')));
    const videoRef = { current: video };

    renderHook(() => useVideoSync(videoRef, engine, 100));

    expect(() => {
      act(() => {
        engine.setPlaying(true, 5.0);
        flushRaf(16);
      });
    }).not.toThrow();

    // readyState 0 should not have attempted to set currentTime
    expect(video.currentTime).toBe(0);

    // Once media becomes ready, canplay syncs position and attempts play without throwing
    setReadyState(4);
    expect(() => {
      act(() => {
        video.dispatchEvent(new Event('canplay'));
      });
    }).not.toThrow();
    expect(video.currentTime).toBe(5.0);

    await Promise.resolve();
  });

  test('paused seek event immediately updates video.currentTime without playing', () => {
    const engine = new FakeEngine();
    const { video, play } = makeVideo(4);
    const videoRef = { current: video };

    renderHook(() => useVideoSync(videoRef, engine, 100));

    act(() => {
      engine.seek(24.5);
    });
    expect(video.currentTime).toBe(24.5);
    expect(play).not.toHaveBeenCalled();
  });

  test('skips drift correction while video.seeking is true', () => {
    const engine = new FakeEngine();
    const { video, setSeeking } = makeVideo(4);
    const videoRef = { current: video };

    renderHook(() => useVideoSync(videoRef, engine, 100));

    act(() => {
      engine.setPlaying(true, 10.0);
    });

    setSeeking(true);
    engine.at = 15.0;
    video.currentTime = 10.0;
    act(() => {
      flushRaf(16);
    });
    expect(video.currentTime).toBe(10.0);

    setSeeking(false);
    act(() => {
      flushRaf(32);
    });
    expect(video.currentTime).toBe(15.0);
  });

  test('clamps seek target to video.duration and skips play() when ended or past duration', () => {
    const engine = new FakeEngine();
    const { video, play, setDuration, setEnded, setPaused } = makeVideo(4);
    setDuration(60);
    const videoRef = { current: video };

    renderHook(() => useVideoSync(videoRef, engine, 100));

    // Seeking past duration clamps to duration and does not call play()
    act(() => {
      engine.setPlaying(true, 62.5);
    });
    expect(video.currentTime).toBe(60);
    expect(play).not.toHaveBeenCalled();

    // During rAF tick while past duration, does not call play() or exceed duration
    engine.at = 63.0;
    act(() => {
      flushRaf(16);
    });
    expect(video.currentTime).toBe(60);
    expect(play).not.toHaveBeenCalled();

    // When video.ended is true even with t < duration, skips play()
    setEnded(true);
    setPaused(true);
    engine.at = 59.5;
    act(() => {
      flushRaf(32);
    });
    expect(play).not.toHaveBeenCalled();
  });

  test('throttles play() retries after rejection until change, canplay, or unlock()', async () => {
    const engine = new FakeEngine();
    const { video, play, setPaused } = makeVideo(4);
    play.mockImplementation(() => {
      setPaused(true);
      return Promise.reject(new Error('Autoplay blocked'));
    });
    const videoRef = { current: video };

    const { result } = renderHook(() => useVideoSync(videoRef, engine, 100));

    await act(async () => {
      engine.setPlaying(true, 2.0);
      await Promise.resolve();
    });
    expect(play).toHaveBeenCalledTimes(1);

    // Subsequent rAF ticks must NOT spam video.play()
    act(() => {
      flushRaf(16);
      flushRaf(32);
      flushRaf(48);
    });
    expect(play).toHaveBeenCalledTimes(1);

    // canplay clears playBlocked and retries once
    await act(async () => {
      video.dispatchEvent(new Event('canplay'));
      await Promise.resolve();
    });
    expect(play).toHaveBeenCalledTimes(2);

    // Still blocked after second rejection
    act(() => {
      flushRaf(64);
    });
    expect(play).toHaveBeenCalledTimes(2);

    // change clears playBlocked and retries once
    await act(async () => {
      engine.setPlaying(true, 3.0);
      await Promise.resolve();
    });
    expect(play).toHaveBeenCalledTimes(3);

    // unlock() clears playBlocked and retries
    play.mockImplementation(() => {
      setPaused(false);
      return Promise.resolve();
    });
    await act(async () => {
      result.current.unlock();
      await Promise.resolve();
    });
    expect(play).toHaveBeenCalledTimes(4);
  });

  test('pauses video while engine.buffering is true and resumes when buffering clears', () => {
    const engine = new FakeEngine();
    const { video, play, pause } = makeVideo(4);
    const videoRef = { current: video };

    renderHook(() => useVideoSync(videoRef, engine, 100));

    act(() => {
      engine.setPlaying(true, 8.0);
    });
    expect(play).toHaveBeenCalledTimes(1);
    expect(video.paused).toBe(false);

    act(() => {
      engine.setBuffering(true, 8.5);
    });
    expect(pause).toHaveBeenCalledTimes(1);
    expect(video.paused).toBe(true);

    act(() => {
      engine.setBuffering(false, 8.5);
    });
    expect(play).toHaveBeenCalledTimes(2);
    expect(video.paused).toBe(false);
  });

  test('unlock() sets muted, clears playBlocked, calls video.play(), and does not pause immediately', async () => {
    const engine = new FakeEngine();
    const { video, play, pause } = makeVideo(4);
    video.muted = false;
    const videoRef = { current: video };

    const { result } = renderHook(() => useVideoSync(videoRef, engine, 100));

    await act(async () => {
      result.current.unlock();
      await Promise.resolve();
    });

    expect(video.muted).toBe(true);
    expect(play).toHaveBeenCalledTimes(1);
    expect(pause).not.toHaveBeenCalled();
  });
});
