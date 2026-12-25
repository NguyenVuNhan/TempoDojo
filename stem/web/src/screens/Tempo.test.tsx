// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { Profiler } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Beat } from '../types';

const mockTempoAt = vi.hoisted(() => vi.fn<(beats: Beat[], t: number) => number | null>());
vi.mock('../beats', () => ({ tempoAt: mockTempoAt }));

import { Tempo } from './Tempo';

const BEATS: Beat[] = [
  { t: 0, down: true },
  { t: 0.5, down: false },
];

beforeEach(() => {
  vi.useFakeTimers();
  mockTempoAt.mockReset();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

test('shows the rounded tempo and Tempo now title at full speed', () => {
  mockTempoAt.mockReturnValue(120.4);
  const { container } = render(<Tempo beats={BEATS} speed={100} position={() => 1} />);

  const el = container.querySelector('span.tempo');
  expect(el).not.toBeNull();
  expect(el?.textContent).toBe('120 BPM');
  expect(el?.getAttribute('title')).toBe('Tempo now');
  expect(el?.hasAttribute('aria-live')).toBe(false);
});

test('scales raw tempo by speed and puts the rounded full-speed tempo in the title', () => {
  mockTempoAt.mockReturnValue(193.6);
  const { container } = render(<Tempo beats={BEATS} speed={75} position={() => 2} />);

  const el = container.querySelector('span.tempo');
  // 193.6 * 0.75 = 145.2 -> 145 (differs from 194 * 0.75 = 145.5 -> 146)
  expect(el?.textContent).toBe('145 BPM');
  expect(el?.getAttribute('title')).toBe('Song tempo 194 BPM at full speed');
});

test('shows an en dash and steady-beat message when tempoAt returns null', () => {
  mockTempoAt.mockReturnValue(null);
  const { container } = render(<Tempo beats={BEATS} speed={70} position={() => 5} />);

  const el = container.querySelector('span.tempo');
  expect(el?.textContent).toBe('\u2013 BPM');
  expect(el?.getAttribute('title')).toBe('No steady beat here');
  expect(el?.hasAttribute('aria-live')).toBe(false);
});

test('polls every 100 ms and updates when tempo changes or becomes null', () => {
  let time = 1;
  mockTempoAt.mockImplementation((_, t) => {
    if (t < 2) return 120;
    if (t < 3) return 150;
    return null;
  });

  const position = vi.fn(() => time);
  const { container } = render(<Tempo beats={BEATS} speed={100} position={position} />);
  const el = container.querySelector('span.tempo')!;
  expect(el.textContent).toBe('120 BPM');
  expect(position).toHaveBeenCalledTimes(1);

  time = 2.5;
  act(() => {
    vi.advanceTimersByTime(99);
  });
  expect(position).toHaveBeenCalledTimes(1);
  expect(el.textContent).toBe('120 BPM');

  act(() => {
    vi.advanceTimersByTime(1);
  });
  expect(position).toHaveBeenCalledTimes(2);
  expect(el.textContent).toBe('150 BPM');

  time = 3.5;
  act(() => {
    vi.advanceTimersByTime(100);
  });
  expect(el.textContent).toBe('\u2013 BPM');
  expect(el.getAttribute('title')).toBe('No steady beat here');
});

test('re-renders only when the rounded unslowed tempo changes', () => {
  let bpm = 120.1;
  mockTempoAt.mockImplementation(() => bpm);
  const onRender = vi.fn();

  const { container } = render(
    <Profiler id="tempo" onRender={onRender}>
      <Tempo beats={BEATS} speed={100} position={() => 1} />
    </Profiler>,
  );
  const el = container.querySelector('span.tempo')!;
  expect(el.textContent).toBe('120 BPM');
  expect(onRender).toHaveBeenCalledTimes(1);

  bpm = 120.4;
  act(() => {
    vi.advanceTimersByTime(100);
  });
  expect(onRender).toHaveBeenCalledTimes(1);

  bpm = 120.6;
  act(() => {
    vi.advanceTimersByTime(100);
  });
  expect(el.textContent).toBe('121 BPM');
  expect(onRender).toHaveBeenCalledTimes(2);
});

test('keeps one interval when position changes identity and calls the latest function', () => {
  const setIntervalSpy = vi.spyOn(globalThis, 'setInterval');
  const clearIntervalSpy = vi.spyOn(globalThis, 'clearInterval');
  mockTempoAt.mockImplementation((_, t) => (t >= 10 ? 180 : 100));

  const firstPos = vi.fn(() => 1);
  const secondPos = vi.fn(() => 12);

  const { container, rerender } = render(<Tempo beats={BEATS} speed={100} position={firstPos} />);
  expect(setIntervalSpy).toHaveBeenCalledTimes(1);
  expect(container.querySelector('span.tempo')?.textContent).toBe('100 BPM');

  rerender(<Tempo beats={BEATS} speed={100} position={secondPos} />);
  expect(setIntervalSpy).toHaveBeenCalledTimes(1);
  expect(clearIntervalSpy).not.toHaveBeenCalled();

  act(() => {
    vi.advanceTimersByTime(100);
  });
  expect(firstPos).toHaveBeenCalledTimes(1);
  expect(secondPos).toHaveBeenCalledTimes(1);
  expect(container.querySelector('span.tempo')?.textContent).toBe('180 BPM');
});

test('reflects new speed and beats props immediately', () => {
  const otherBeats: Beat[] = [
    { t: 0, down: true },
    { t: 0.4, down: false },
  ];
  mockTempoAt.mockImplementation((beats) => (beats === otherBeats ? 150 : 120));

  const { container, rerender } = render(<Tempo beats={BEATS} speed={100} position={() => 1} />);
  const el = container.querySelector('span.tempo')!;
  expect(el.textContent).toBe('120 BPM');

  rerender(<Tempo beats={BEATS} speed={50} position={() => 1} />);
  expect(el.textContent).toBe('60 BPM');
  expect(el.getAttribute('title')).toBe('Song tempo 120 BPM at full speed');

  rerender(<Tempo beats={otherBeats} speed={50} position={() => 1} />);
  expect(el.textContent).toBe('75 BPM');
  expect(el.getAttribute('title')).toBe('Song tempo 150 BPM at full speed');
});

test('clears the interval on unmount', () => {
  const clearIntervalSpy = vi.spyOn(globalThis, 'clearInterval');
  mockTempoAt.mockReturnValue(120);
  const position = vi.fn(() => 1);

  const { unmount } = render(<Tempo beats={BEATS} speed={100} position={position} />);
  unmount();

  expect(clearIntervalSpy).toHaveBeenCalledTimes(1);
  act(() => {
    vi.advanceTimersByTime(500);
  });
  expect(position).toHaveBeenCalledTimes(1);
});
