import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
} from '@testing-library/react';
import type { PointerEvent } from 'react';
import { SectionDock } from './SectionDock';
import { readFileSync } from 'node:fs';
import { useFillTouch } from './useFillTouch';

const styles = readFileSync(import.meta.dirname + '/section-dock.css', 'utf8');
const row = {
  id: 'own',
  title: 'A very long section name '.repeat(4),
  start: 25,
  end: 50,
  own: true,
};
function pressName() {
  const onOpen = vi.fn();
  const onChoose = vi.fn();
  const { unmount } = render(
    <>
      <style>{styles}</style>
      <SectionDock
        rows={[row]}
        now={row}
        turned={false}
        onOpen={onOpen}
        onPick={vi.fn()}
        onChoose={onChoose}
        onList={vi.fn()}
      />
    </>,
  );
  const button = screen.getByRole('button');
  fireEvent.pointerDown(button);
  return { button, onOpen, onChoose, unmount };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});
const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

it.each(['pointerup', 'pointercancel', 'Escape', 'resize'])(
  'closes on %s between the hold timer and the first draw',
  (type) => {
    const { button, onOpen, onChoose } = pressName();
    // Keep both tasks in one batch so the layout effect cannot run before release.
    act(() => {
      vi.advanceTimersByTime(300);
      expect(onOpen).toHaveBeenCalledWith(true);
      expect(document.querySelector('.fill-dock')).toBeNull();
      if (type === 'Escape') fireEvent.keyDown(window, { key: type });
      else if (type === 'resize') fireEvent.resize(window);
      else if (type === 'pointerup') fireEvent.pointerUp(button);
      else fireEvent.pointerCancel(button);
    });
    wait(1000);
    expect(onOpen.mock.calls).toEqual([[true], [false]]);
    expect(document.querySelector('.fill-dock')).toBeNull();
    expect(onChoose).not.toHaveBeenCalled();
  },
);

it('balances the open callback on unmount before the first draw', () => {
  const { unmount, onOpen } = pressName();
  act(() => {
    vi.advanceTimersByTime(300);
    unmount();
  });
  expect(onOpen.mock.calls).toEqual([[true], [false]]);
});

it('cancels a hold on lost capture so a new hold can start', () => {
  const { button, onChoose, onOpen } = pressName();
  wait(350);
  fireEvent.lostPointerCapture(button);
  wait(1000);
  fireEvent.pointerDown(button);
  wait(350);
  expect(onOpen.mock.calls).toEqual([[true], [false], [true]]);
  expect(onChoose).not.toHaveBeenCalled();
});

it('truncates only the long name and reserves the time beside it', () => {
  pressName();
  wait(350);
  const time = screen.getByText('0:25');
  const line = time.parentElement;
  assert.isNotNull(line);
  assert.isNotNull(line.firstElementChild);
  expect(getComputedStyle(line).maxWidth).toContain('%');
  expect(getComputedStyle(line.firstElementChild).textOverflow).toBe(
    'ellipsis',
  );
  expect(getComputedStyle(time).flexShrink).toBe('0');
});

it.each([{ isPrimary: false }, { button: 2 }])(
  'ignores a secondary release %j after a tap',
  (extra) => {
    const onSkip = vi.fn();
    const { result } = renderHook(() =>
      useFillTouch({ playing: false, busy: false, turned: false, onSkip }),
    );
    const tap = {
      clientX: 80,
      currentTarget: { getBoundingClientRect: () => ({ left: 0, width: 100 }) },
    } as unknown as PointerEvent;
    act(() => {
      result.current.layer.onPointerUp(tap);
      result.current.layer.onPointerUp({ ...tap, ...extra });
    });
    expect(onSkip).not.toHaveBeenCalled();
    expect(result.current.shown).toBe(false);
  },
);
