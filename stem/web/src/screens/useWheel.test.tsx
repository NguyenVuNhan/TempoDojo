// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { useRef } from 'react';
import { useWheel } from './useWheel';
import type { View } from './view';

beforeEach(() => {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ left: 0, width: 1000, top: 0, height: 60 } as DOMRect);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function WheelBox({ view, duration, onView }: { view: View; duration: number; onView: (v: View) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useWheel(ref, view, duration, onView);
  return <div ref={ref} data-testid="wheel-box" />;
}

test('wheel zooms around pointer, Shift+wheel and sideways scroll, Ctrl+wheel zooms, and page never scrolls', () => {
  const onView = vi.fn();
  const { rerender } = render(<WheelBox view={{ a: 0, b: 100 }} duration={100} onView={onView} />);
  const box = screen.getByTestId('wheel-box');

  const zoomUp = new WheelEvent('wheel', { deltaY: -100, clientX: 250, cancelable: true });
  box.dispatchEvent(zoomUp);
  expect(zoomUp.defaultPrevented).toBe(true);
  const zoomed = onView.mock.calls[0][0] as View;
  expect(zoomed.b - zoomed.a).toBeLessThan(100);
  expect((25 - zoomed.a) / (zoomed.b - zoomed.a)).toBeCloseTo(0.25);

  rerender(<WheelBox view={{ a: 20, b: 40 }} duration={100} onView={onView} />);
  onView.mockClear();
  const shiftWheel = new WheelEvent('wheel', { deltaY: 100, shiftKey: true, clientX: 250, cancelable: true });
  box.dispatchEvent(shiftWheel);
  expect(shiftWheel.defaultPrevented).toBe(true);
  const shifted = onView.mock.calls[0][0] as View;
  expect(shifted.a).toBeCloseTo(22);
  expect(shifted.b).toBeCloseTo(42);

  onView.mockClear();
  const sideways = new WheelEvent('wheel', { deltaX: 80, deltaY: 10, clientX: 250, cancelable: true });
  box.dispatchEvent(sideways);
  expect(sideways.defaultPrevented).toBe(true);
  const panned = onView.mock.calls[0][0] as View;
  expect(panned.a).toBeCloseTo(21.6);
  expect(panned.b).toBeCloseTo(41.6);

  onView.mockClear();
  const pinch = new WheelEvent('wheel', { deltaY: -20, ctrlKey: true, clientX: 250, cancelable: true });
  box.dispatchEvent(pinch);
  expect(pinch.defaultPrevented).toBe(true);
  const pinched = onView.mock.calls[0][0] as View;
  expect(pinched.b - pinched.a).toBeLessThan(20);
});
