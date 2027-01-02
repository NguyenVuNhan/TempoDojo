import { act, fireEvent, render, screen } from '@testing-library/react';
import { LoopTrack } from './LoopTrack';

const verse = { title: 'Verse', start: 20.2, end: 44.3, own: false };

function setup(borders = [verse], turned = false, length = 60) {
  const change = vi.fn(),
    mark = vi.fn(),
    seek = vi.fn();
  render(
    <LoopTrack
      length={length}
      a={10}
      b={50}
      position={20}
      loopOn
      borders={borders}
      step={0.5}
      minGap={1}
      marks={[]}
      turned={turned}
      describe={(_, v) => String(v)}
      onChange={change}
      onSeek={seek}
      onMark={mark}
    />,
  );
  const [a, b, head] = screen.getAllByRole('slider');
  const rail = head.parentElement!;
  vi.spyOn(rail, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 600, 600));
  function drag(target: HTMLElement, from: number) {
    const point = (x: number, up = 0, shiftKey = false) => ({
      pointerId: 1,
      clientX: turned ? 100 + up : x,
      clientY: turned ? x : 100 - up,
      shiftKey,
    });
    fireEvent.pointerDown(target, point(from));
    return {
      move: (x: number, up?: number, shift?: boolean) => fireEvent.pointerMove(target, point(x, up, shift)),
      release: (x: number) => fireEvent.pointerUp(target, point(x)),
    };
  }
  return { a, b, rail, drag, change, mark, seek };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it.each([60, 1200])('uses screen pixels for entry and release at %i seconds', (length) => {
  const { a, drag } = setup([{ ...verse, start: 30 }], false, length);
  const scale = 600 / length;
  const { move } = drag(a, 10 * scale + 5);
  for (const [distance, caught] of [
    [13, false],
    [12, true],
    [16, true],
    [17, false],
  ] as const) {
    move(30 * scale + 5 + distance);
    expect(screen.queryByText(/Verse starts/) !== null).toBe(caught);
  }
});

it('prefers the nearest valid start, found on ties, and keeps the border time', () => {
  vi.useFakeTimers();
  const vibrate = vi.fn();
  vi.stubGlobal('navigator', { vibrate });
  const { a, drag, change } = setup([
    { ...verse, start: 20, own: true, title: 'Own' },
    verse,
    { ...verse, start: 49.5 },
  ]);
  const { move, release } = drag(a, 100);
  move(495);
  expect(a.getAttribute('aria-valuenow')).toBe('49');
  move(443);
  expect(screen.queryByText(/Verse starts/)).toBeNull();
  move(200);
  expect(screen.getByText(/Own starts/)).toBeTruthy();
  move(170);
  move(201);
  move(202);
  expect(screen.getByText(/Verse starts/)).toBeTruthy();
  expect(vibrate).toHaveBeenCalledTimes(2);
  expect(vibrate).toHaveBeenCalledWith(8);
  act(() => vi.advanceTimersByTime(900));
  expect(screen.getByText(/Pull up for exact/)).toBeTruthy();
  release(202);
  expect(change).toHaveBeenCalledWith(20.2, 50);
});

it.each([false, true])('pulls up for quarter speed until below 44px, turned %s', (turned) => {
  const { a, drag } = setup([verse], turned);
  const { move } = drag(a, 100);
  move(200);
  move(200, 60);
  move(216, 44);
  expect(screen.getByText(/0:20.6 exact/)).toBeTruthy();
  move(216, 43);
  expect(screen.getByText(/Verse starts/)).toBeTruthy();
});

it('supports Shift and keeps half-second steps without sections', () => {
  const { a, drag } = setup([]);
  const { move } = drag(a, 100);
  move(199);
  expect(a.getAttribute('aria-valuenow')).toBe('20');
  move(199, 0, true);
  move(211, 0, true);
  expect(a.getAttribute('aria-valuenow')).toBe('20.3');
});

it.each([
  [1.2, 41.8, 210, 1.2, 41.2],
  [19.2, 58.1, 390, 19.2, 59.2],
  [15.8, 55.3, 350, 15.3, 55.3],
])('carries by the closer edge at %s', (start, end, x, left, right) => {
  vi.useFakeTimers();
  const { rail, drag, change } = setup([{ ...verse, start, end }]);
  const { move, release } = drag(rail, 300);
  act(() => vi.advanceTimersByTime(300));
  move(x);
  release(x);
  const [a, b] = change.mock.calls[0];
  expect(b - a).toBeCloseTo(right - left, 10);
  if (right === end) expect(b).toBe(end);
  else expect(a).toBe(start);
});

it('leaves marking and scrubbing free and jumps to starts or ends with Page keys', () => {
  const { a, b, rail, drag, mark, seek, change } = setup();
  drag(a, 100).release(100);
  expect(mark).toHaveBeenCalledWith('a');
  const { move, release } = drag(rail, 100);
  move(200);
  release(200);
  expect(seek).toHaveBeenCalledWith(20);
  expect(change).not.toHaveBeenCalled();
  fireEvent.keyDown(a, { key: 'PageUp' });
  fireEvent.keyDown(b, { key: 'PageDown' });
  expect(change.mock.calls).toEqual([
    [20.2, 50],
    [10, 44.3],
  ]);
});
