// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { Overview, Ruler } from './Waveform';
import type { View } from './view';

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ left: 0, width: 1000, top: 0, height: 60 } as DOMRect);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

test('dragging the overview moves the view', () => {
  const onView = vi.fn();
  render(<Overview peaks={[1]} view={{ a: 0, b: 40 }} duration={300} loop={null} onView={onView} />);
  fireEvent.pointerDown(screen.getByLabelText('Position in the song'), { clientX: 500, pointerId: 1 });
  expect(onView).toHaveBeenLastCalledWith({ a: 130, b: 170 });
});

test('the ruler moves the playhead, and an interrupted drag ends where it last was', () => {
  const onScrub = vi.fn();
  const { container } = render(<Ruler view={{ a: 0, b: 100 }} duration={100} position={() => 0} onScrub={onScrub} onView={vi.fn()} />);
  const ruler = container.querySelector('.ruler')!;
  fireEvent.pointerDown(ruler, { clientX: 300, pointerId: 1, button: 0 });
  fireEvent.pointerMove(ruler, { clientX: 450, pointerId: 1 });
  fireEvent.pointerUp(ruler, { clientX: 450, pointerId: 1 });
  expect(onScrub.mock.calls).toEqual([[30, false], [45, false], [45, true]]);

  onScrub.mockClear();
  fireEvent.pointerDown(ruler, { clientX: 600, pointerId: 2, button: 0 });
  fireEvent.pointerCancel(ruler, { clientX: 0, pointerId: 2 });
  fireEvent.lostPointerCapture(ruler, { clientX: 0, pointerId: 2 });
  expect(onScrub.mock.calls).toEqual([[60, false], [60, true]]);
});

test('Overview edges zoom with a 2 s minimum and middle drags move the window', () => {
  const onView = vi.fn();
  render(<Overview peaks={[1]} view={{ a: 20, b: 40 }} duration={100} loop={null} onView={onView} />);
  const overview = screen.getByLabelText('Position in the song');

  fireEvent.pointerDown(overview, { clientX: 400, pointerId: 1 });
  fireEvent.pointerMove(overview, { clientX: 600, pointerId: 1 });
  expect(onView).toHaveBeenLastCalledWith({ a: 20, b: 60 });

  fireEvent.pointerMove(overview, { clientX: 100, pointerId: 1 });
  expect(onView).toHaveBeenLastCalledWith({ a: 20, b: 22 });
  fireEvent.pointerUp(overview, { clientX: 100, pointerId: 1 });

  onView.mockClear();
  fireEvent.pointerDown(overview, { clientX: 300, pointerId: 1 });
  fireEvent.pointerMove(overview, { clientX: 500, pointerId: 1 });
  const moved = onView.mock.calls.at(-1)?.[0] as View;
  expect(moved.b - moved.a).toBeCloseTo(20);
  expect(moved).toEqual({ a: 40, b: 60 });
});

test('a narrow window in the overview can still be moved by its middle', () => {
  const onView = vi.fn();
  render(<Overview peaks={[1]} view={{ a: 20, b: 22 }} duration={100} loop={null} onView={onView} />);
  const overview = screen.getByLabelText('Position in the song');
  fireEvent.pointerDown(overview, { clientX: 210, pointerId: 1 });
  fireEvent.pointerMove(overview, { clientX: 510, pointerId: 1 });
  expect(onView).toHaveBeenLastCalledWith({ a: 50, b: 52 });
});

test('a finger can take hold of the strip at its very side', () => {
  const onView = vi.fn();
  render(<Overview peaks={[1]} view={{ a: 0, b: 100 }} duration={100} loop={null} onView={onView} />);
  const strip = screen.getByLabelText('Position in the song');
  fireEvent.pointerDown(strip, { clientX: 960, pointerId: 1, pointerType: 'touch' });
  fireEvent.pointerMove(strip, { clientX: 500, pointerId: 1 });
  expect(onView).toHaveBeenLastCalledWith({ a: 0, b: 50 });
});

test('the wheel over the overview zooms around the time it points at', () => {
  const onView = vi.fn();
  render(<Overview peaks={[1]} view={{ a: 20, b: 40 }} duration={100} loop={null} onView={onView} />);
  const strip = screen.getByLabelText('Position in the song');
  fireEvent.wheel(strip, { deltaY: -100, clientX: 250 });
  const near = onView.mock.lastCall![0] as View;
  expect(near.b - near.a).toBeCloseTo(16);
  expect((25 - near.a) / 16).toBeCloseTo(0.25);
  fireEvent.wheel(strip, { deltaY: -100, clientX: 800 });
  const far = onView.mock.lastCall![0] as View;
  expect((far.a + far.b) / 2).toBeCloseTo(80);
});
