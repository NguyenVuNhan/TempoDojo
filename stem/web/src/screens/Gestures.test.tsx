// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Range } from '../types';
import { Gestures } from './Gestures';
import type { View } from './view';

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ left: 0, width: 1000, top: 0, height: 60 } as DOMRect);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function setup(loop: Range | null = null, view: View = { a: 100, b: 200 }, duration = 300) {
  const calls = { seek: vi.fn(), select: vi.fn(), view: vi.fn(), cancel: vi.fn(), edge: vi.fn(), extend: vi.fn() };
  const { unmount } = render(
    <Gestures label="Song" view={view} duration={duration} loop={loop} onSeek={calls.seek} onSelect={calls.select}
      onEdge={calls.edge} onExtend={calls.extend} onView={calls.view} onCancel={calls.cancel} />,
  );
  const lane = screen.getByLabelText('Song');
  const at = (type: 'pointerDown' | 'pointerMove' | 'pointerUp' | 'pointerCancel', x: number, pointerId = 1, more: PointerEventInit = {}) =>
    fireEvent[type](lane, { clientX: x, pointerId, button: 0, pointerType: 'mouse', ...more });
  return { ...calls, at, lane, unmount };
}

test('a click jumps to that time', () => {
  const { at, seek, select } = setup();
  at('pointerDown', 500);
  at('pointerMove', 503);
  at('pointerUp', 503);
  expect(seek).toHaveBeenCalledExactlyOnceWith(150);
  expect(select).not.toHaveBeenCalled();
});

test('a drag in either direction selects a range, and says when it is finished', () => {
  const { at, seek, select } = setup();
  at('pointerDown', 600);
  at('pointerMove', 200);
  expect(select).toHaveBeenLastCalledWith({ a: 120, b: 160 }, false);
  at('pointerUp', 200);
  expect(select).toHaveBeenLastCalledWith({ a: 120, b: 160 }, true);
  expect(seek).not.toHaveBeenCalled();
});

test('a drag past the edge stops at the edge of the view', () => {
  const { at, select } = setup();
  at('pointerDown', 900);
  at('pointerMove', 1500);
  at('pointerUp', 1500);
  expect(select).toHaveBeenLastCalledWith({ a: 190, b: 200 }, true);
});

test('two fingers zoom and never select or seek', () => {
  const { at, view, select, seek } = setup();
  at('pointerDown', 400, 1);
  at('pointerDown', 600, 2);
  at('pointerMove', 300, 1);
  at('pointerMove', 700, 2);
  expect(view).toHaveBeenLastCalledWith({ a: 125, b: 175 });
  at('pointerUp', 300, 1);
  at('pointerMove', 900, 2);
  at('pointerUp', 900, 2);
  expect(select).not.toHaveBeenCalled();
  expect(seek).not.toHaveBeenCalled();
});

test('a second finger or an interruption gives up on the selection', () => {
  const { at, cancel, select } = setup();
  at('pointerDown', 400, 1);
  at('pointerMove', 450, 1);
  at('pointerDown', 600, 2);
  expect(cancel).toHaveBeenCalledTimes(1);
  at('pointerUp', 600, 2);
  at('pointerUp', 450, 1);
  at('pointerDown', 400, 1);
  at('pointerMove', 450, 1);
  at('pointerCancel', 450, 1);
  expect(cancel).toHaveBeenCalledTimes(2);
  expect(select).not.toHaveBeenCalledWith(expect.anything(), true);
});

test('an interrupted touch does nothing', () => {
  const { at, seek, select } = setup();
  at('pointerDown', 500);
  at('pointerCancel', 500);
  expect(seek).not.toHaveBeenCalled();
  expect(select).not.toHaveBeenCalled();
});

test('7 px is still a click, 9 px is a drag', () => {
  const { at, seek, select } = setup();
  at('pointerDown', 200);
  at('pointerMove', 207);
  at('pointerUp', 207);
  expect(seek).toHaveBeenCalledExactlyOnceWith(120);
  at('pointerDown', 200);
  at('pointerMove', 209);
  at('pointerUp', 209);
  expect(select).toHaveBeenLastCalledWith({ a: 120, b: 120.9 }, true);
  expect(seek).toHaveBeenCalledTimes(1);
});

test('Shift+click moves an end; without a loop it is an ordinary click', () => {
  const withLoop = setup({ a: 120, b: 140 });
  withLoop.at('pointerDown', 700, 1, { shiftKey: true });
  withLoop.at('pointerUp', 700, 1, { shiftKey: true });
  expect(withLoop.extend).toHaveBeenCalledExactlyOnceWith(170);
  expect(withLoop.seek).not.toHaveBeenCalled();
  withLoop.unmount();

  const without = setup();
  without.at('pointerDown', 700, 1, { shiftKey: true });
  without.at('pointerUp', 700, 1, { shiftKey: true });
  expect(without.seek).toHaveBeenCalledExactlyOnceWith(170);
});

test('an end keeps its distance from the pointer, and a finger may be further off than a mouse', () => {
  const { at, edge, select, seek } = setup({ a: 120, b: 140 });
  at('pointerDown', 405);
  at('pointerMove', 500);
  expect(edge).toHaveBeenLastCalledWith('b', 149.5, false);
  at('pointerUp', 500);
  expect(edge).toHaveBeenLastCalledWith('b', 149.5, true);

  edge.mockClear();
  at('pointerDown', 215);
  at('pointerMove', 300);
  at('pointerUp', 300);
  expect(edge).not.toHaveBeenCalled();
  expect(select).toHaveBeenLastCalledWith({ a: 121.5, b: 130 }, true);

  at('pointerDown', 215, 1, { pointerType: 'touch' });
  at('pointerMove', 300);
  expect(edge).toHaveBeenLastCalledWith('a', 128.5, false);
  at('pointerUp', 300);
  expect(seek).not.toHaveBeenCalled();
});

test('pressing an end without moving it is a click, so it cannot shift by accident', () => {
  const { at, edge, seek } = setup({ a: 120, b: 140 });
  at('pointerDown', 402);
  at('pointerMove', 409);
  at('pointerUp', 409);
  expect(edge).not.toHaveBeenCalled();
  expect(seek).toHaveBeenCalledExactlyOnceWith(140.2);
});

test('when both ends are within reach, the nearer one moves', () => {
  const { at, edge } = setup({ a: 150, b: 150.4 });
  at('pointerDown', 499);
  at('pointerMove', 480);
  at('pointerUp', 480);
  expect(edge).toHaveBeenLastCalledWith('a', expect.any(Number), true);
  at('pointerDown', 505);
  at('pointerMove', 520);
  at('pointerUp', 520);
  expect(edge).toHaveBeenLastCalledWith('b', expect.any(Number), true);
});

test('a second finger or a lost pointer lets go of an end without moving it', () => {
  const { at, edge, cancel, view } = setup({ a: 120, b: 140 });
  at('pointerDown', 400, 1);
  at('pointerMove', 450, 1);
  at('pointerDown', 700, 2);
  expect(cancel).toHaveBeenCalledTimes(1);
  // A pinch may start on an end.
  at('pointerMove', 900, 2);
  expect(view).toHaveBeenCalled();
  at('pointerUp', 900, 2);
  at('pointerUp', 450, 1);

  at('pointerDown', 400);
  at('pointerMove', 450);
  at('pointerCancel', 450);
  expect(cancel).toHaveBeenCalledTimes(2);
  expect(edge).not.toHaveBeenCalledWith(expect.anything(), expect.anything(), true);
});

test('two fingers moving together move the view', () => {
  const { at, view } = setup();
  at('pointerDown', 400, 1);
  at('pointerDown', 600, 2);
  at('pointerMove', 300, 1);
  at('pointerMove', 500, 2);
  const last = view.mock.lastCall![0] as View;
  expect(last.a).toBeCloseTo(110);
  expect(last.b).toBeCloseTo(210);
});

test('dragging past the side scrolls until the song ends, and stops when let go', () => {
  const queue = new Map<number, FrameRequestCallback>();
  let id = 0;
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((run) => (queue.set(++id, run), id));
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((n) => void queue.delete(n));
  const step = () => {
    const now = [...queue.values()];
    queue.clear();
    now.forEach((run) => run(0));
  };

  const { at, view, edge, select } = setup({ a: 25, b: 35 }, { a: 20, b: 40 }, 100);
  // The layer may end where the screen does, so 990 of 1000 px has to be enough.
  at('pointerDown', 750);
  at('pointerMove', 990);
  for (let i = 0; i < 3; i++) step();
  const moves = view.mock.calls.length;
  expect(moves).toBe(3);
  const last = view.mock.lastCall![0] as View;
  expect(last.a).toBeGreaterThan(20);
  expect(last.b - last.a).toBeCloseTo(20);
  expect(edge.mock.lastCall![1]).toBeCloseTo(last.a + 0.99 * 20);
  at('pointerUp', 990);
  step();
  expect(view).toHaveBeenCalledTimes(moves);

  at('pointerDown', 500);
  at('pointerMove', 1050);
  for (let i = 0; i < 500 && queue.size > 0; i++) step();
  expect(view.mock.lastCall![0].a).toBeCloseTo(80);
  expect(view.mock.lastCall![0].b).toBeCloseTo(100);
  expect(select.mock.lastCall![0].b).toBe(100);
  expect(queue.size).toBe(0);
});

test('a drag that begins beside the side does not scroll until it moves towards it', () => {
  const frames = vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(1);
  const { at } = setup(null, { a: 20, b: 40 }, 100);
  at('pointerDown', 990);
  at('pointerMove', 978);
  expect(frames).not.toHaveBeenCalled();
});

test('at the side of the view, a finger has 44 px to take hold of an end', () => {
  const { at, edge } = setup({ a: 120, b: 200 });
  at('pointerDown', 960, 1, { pointerType: 'touch' });
  at('pointerMove', 860, 1);
  expect(edge).toHaveBeenLastCalledWith('b', 190, false);
});

test('a second finger elsewhere on the page ends the drag and does nothing itself', () => {
  const { at, cancel, select } = setup();
  const other = vi.fn();
  const button = document.body.appendChild(document.createElement('button'));
  button.addEventListener('pointerdown', other);
  at('pointerDown', 400, 1, { isPrimary: true, pointerType: 'touch' });
  at('pointerMove', 500, 1);
  fireEvent.pointerDown(button, { pointerId: 2, isPrimary: false, pointerType: 'touch' });
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(other).not.toHaveBeenCalled();
  at('pointerUp', 500, 1);
  expect(select).not.toHaveBeenCalledWith(expect.anything(), true);
  button.remove();
});

test('a finger that vanished does not turn the next touch into a pinch', () => {
  const { at, seek, view, cancel } = setup();
  at('pointerDown', 400, 1, { isPrimary: true });
  at('pointerMove', 500, 1);
  at('pointerDown', 600, 2, { isPrimary: true });
  expect(cancel).toHaveBeenCalledTimes(1);
  at('pointerUp', 600, 2);
  expect(seek).toHaveBeenCalledExactlyOnceWith(160);
  expect(view).not.toHaveBeenCalled();
});

test('losing the pointer cancels a drag, but follows a normal release without harm', () => {
  const { at, lane, cancel, select } = setup();
  at('pointerDown', 400);
  at('pointerMove', 500);
  fireEvent.lostPointerCapture(lane, { pointerId: 1 });
  expect(cancel).toHaveBeenCalledTimes(1);
  at('pointerDown', 400);
  at('pointerMove', 500);
  at('pointerUp', 500);
  fireEvent.lostPointerCapture(lane, { pointerId: 1 });
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(select).toHaveBeenLastCalledWith({ a: 140, b: 150 }, true);
});

test('an end handing its pointer to the layer does not drop the drag', () => {
  const { at, lane, cancel, edge } = setup({ a: 120, b: 140 });
  at('pointerDown', 400);
  at('pointerMove', 450);
  fireEvent.lostPointerCapture(lane.querySelector('.edge-zone')!, { pointerId: 1 });
  expect(cancel).not.toHaveBeenCalled();
  at('pointerUp', 450);
  expect(edge).toHaveBeenLastCalledWith('b', 145, true);
});
