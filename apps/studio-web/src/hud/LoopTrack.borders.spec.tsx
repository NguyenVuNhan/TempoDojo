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
  expect(screen.getByText(/0:20.6 exact/).getAttribute('data-exact')).toBe('true');
  move(216, 43);
  expect(screen.getByText(/Verse starts/).getAttribute('data-exact')).toBe('false');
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

it('leaves marking and scrubbing free, lets plain Page keys reach the pedal, and steps borders with Shift+Page keys', () => {
  const { a, b, rail, drag, mark, seek, change } = setup();
  drag(a, 100).release(100);
  expect(mark).toHaveBeenCalledWith('a');
  const { move, release } = drag(rail, 100);
  move(200);
  release(200);
  expect(seek).toHaveBeenCalledWith(20);
  expect(change).not.toHaveBeenCalled();

  const windowKeys: string[] = [];
  const onWinKey = (e: KeyboardEvent) => windowKeys.push(`${e.shiftKey ? 'Shift+' : ''}${e.key}`);
  window.addEventListener('keydown', onWinKey);
  try {
    // B2: Plain PageUp / PageDown belong to the pedal everywhere and do nothing on a bracket.
    fireEvent.keyDown(a, { key: 'PageUp' });
    fireEvent.keyDown(b, { key: 'PageDown' });
    expect(change).not.toHaveBeenCalled();
    expect(windowKeys).toEqual(['PageUp', 'PageDown']);

    // B2: Shift+PageUp / Shift+PageDown step between valid borders without reaching the pedal.
    windowKeys.length = 0;
    fireEvent.keyDown(a, { key: 'PageUp', shiftKey: true });
    fireEvent.keyDown(b, { key: 'PageDown', shiftKey: true });
    expect(change.mock.calls).toEqual([
      [20.2, 50],
      [10, 44.3],
    ]);
    expect(windowKeys).toEqual([]);
  } finally {
    window.removeEventListener('keydown', onWinKey);
  }
});

it('B2: Shift+PageUp/PageDown does nothing and never reaches the pedal when there are no borders', () => {
  const { a, change } = setup([]);
  const windowKeys: string[] = [];
  const onWinKey = (e: KeyboardEvent) => windowKeys.push(e.key);
  window.addEventListener('keydown', onWinKey);
  try {
    fireEvent.keyDown(a, { key: 'PageUp', shiftKey: true });
    fireEvent.keyDown(a, { key: 'PageDown', shiftKey: true });
    expect(change).not.toHaveBeenCalled();
    expect(windowKeys).toEqual([]);
  } finally {
    window.removeEventListener('keydown', onWinKey);
  }
});

it('B1: close borders (< 16 px apart) each catch in turn without getting stuck or skipping a middle border', () => {
  // On a 600 px rail for 60 s (10 px/s), 0.8 s apart = 8 px apart (< 16 px hold threshold).
  const { a, drag, change } = setup([
    { title: 'First', start: 20.0, end: 20.8, own: false },
    { title: 'Middle', start: 20.8, end: 21.6, own: false },
    { title: 'Third', start: 21.6, end: 30.0, own: false },
  ]);
  const { move, release } = drag(a, 100);
  move(200);
  expect(screen.getByText(/First starts/)).toBeTruthy();
  expect(a.getAttribute('aria-valuenow')).toBe('20');

  // Drag directly onto Middle (8 px away from First, 0 px from Middle): must catch Middle, not stay stuck on First.
  move(208);
  expect(screen.getByText(/Middle starts/)).toBeTruthy();
  expect(a.getAttribute('aria-valuenow')).toBe('20.8');

  // Drag onto Third (8 px away from Middle, 0 px from Third): must catch Third.
  move(216);
  expect(screen.getByText(/Third starts/)).toBeTruthy();
  release(216);
  expect(change).toHaveBeenCalledWith(21.6, 50);
});

it('B3 & B5: dragging bracket A/B past song start (0) or end (length) keeps catching start/end borders and updates aria-valuetext', () => {
  const { a, b, drag, change } = setup([
    { title: 'Intro', start: 0, end: 20, own: false },
    verse,
    { title: 'Outro', start: 44.3, end: 60, own: false },
  ]);

  // Off a border initially (a=10, b=50): aria-valuetext uses describe().
  expect(a.getAttribute('aria-valuetext')).toBe('10');
  expect(b.getAttribute('aria-valuetext')).toBe('50');

  // Drag A to 0:00 and pull 30 px past the left edge of the rail: must stay caught on Intro starts.
  const dragA = drag(a, 100);
  dragA.move(0);
  expect(screen.getByText(/Intro starts 0:00/)).toBeTruthy();
  expect(a.getAttribute('aria-valuetext')).toBe('Intro starts 0:00');
  dragA.move(-30);
  expect(a.getAttribute('data-caught')).toBe('true');
  expect(screen.getByText(/Intro starts 0:00/)).toBeTruthy();
  dragA.release(-30);
  expect(change).toHaveBeenLastCalledWith(0, 50);

  // Drag B onto Verse ends (44.3) and then past the right edge onto Outro ends (60).
  const dragB = drag(b, 500);
  dragB.move(443);
  expect(screen.getByText(/Verse ends 0:44/)).toBeTruthy();
  expect(b.getAttribute('aria-valuetext')).toBe('Verse ends 0:44');
  dragB.move(630);
  expect(b.getAttribute('data-caught')).toBe('true');
  expect(screen.getByText(/Outro ends 1:00/)).toBeTruthy();
  dragB.release(630);
  expect(change).toHaveBeenLastCalledWith(10, 60);
});

it('B4: holding inside the loop to carry on a timed track does not flash legacy inline .loop-drag-label tags', () => {
  vi.useFakeTimers();
  const { container } = render(
    <LoopTrack
      length={60}
      a={10}
      b={50}
      position={20}
      loopOn
      borders={[verse]}
      ends={{ now: '0:20', total: '1:00' }}
      step={0.5}
      minGap={1}
      marks={[]}
      describe={(_, v) => String(v)}
      onChange={vi.fn()}
      onSeek={vi.fn()}
      onMark={vi.fn()}
    />,
  );
  const rail = screen.getByRole('slider', { name: 'Position' }).parentElement!;
  vi.spyOn(rail, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 600, 32));
  fireEvent.pointerDown(rail, { pointerId: 1, clientX: 300, clientY: 16 });
  act(() => vi.advanceTimersByTime(350));
  expect(container.querySelectorAll('.loop-drag-label')).toHaveLength(0);
  fireEvent.pointerUp(rail, { pointerId: 1, clientX: 300, clientY: 16 });
});
