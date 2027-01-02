import { act, fireEvent, renderHook } from '@testing-library/react';
import type { PointerEvent } from 'react';
import { DOUBLE_MS, HIDE_MS, MORE_MS, SKIP_SEC, skipTarget, useFillTouch, type FillTouchOptions } from './useFillTouch';

/** A tap on a layer of 1000 x 500, or on the same one turned a quarter on an upright phone. */
const tapEvent = (x: number, turned = false) =>
  ({
    clientX: turned ? 250 : x,
    clientY: turned ? x : 250,
    currentTarget: {
      getBoundingClientRect: () =>
        turned ? { left: 0, top: 0, width: 500, height: 1000 } : { left: 0, top: 0, width: 1000, height: 500 },
    },
  }) as unknown as PointerEvent;

const LEFT = 100;
const MIDDLE = 500;
const RIGHT = 900;

function setup(patch: Partial<FillTouchOptions> = {}) {
  const onSkip = vi.fn();
  const initialProps: FillTouchOptions = { playing: true, busy: false, turned: false, onSkip, ...patch };
  const hook = renderHook((options: FillTouchOptions) => useFillTouch(options), { initialProps });
  const tap = (x: number) => act(() => hook.result.current.layer.onPointerUp(tapEvent(x, initialProps.turned)));
  const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms));
  const change = (next: Partial<FillTouchOptions>) => hook.rerender({ ...initialProps, ...next });
  return { ...hook, onSkip, tap, wait, change };
}

describe('useFillTouch', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance', 'Date'] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('has the numbers of the design', () => {
    expect([HIDE_MS, DOUBLE_MS, MORE_MS, SKIP_SEC]).toEqual([3000, 300, 650, 10]);
  });

  it('hides on a tap and shows on the next one, both at once', () => {
    const { result, tap, wait, onSkip } = setup();
    expect(result.current.shown).toBe(true);
    tap(MIDDLE);
    expect(result.current.shown).toBe(false);
    wait(1000);
    tap(MIDDLE);
    expect(result.current.shown).toBe(true);
    expect(onSkip).not.toHaveBeenCalled();
  });

  it('toggle and show do the same from outside', () => {
    const { result } = setup();
    act(() => result.current.toggle());
    expect(result.current.shown).toBe(false);
    act(() => result.current.show());
    expect(result.current.shown).toBe(true);
    act(() => result.current.show());
    expect(result.current.shown).toBe(true);
  });

  it('hides 3 s after the last touch while playing', () => {
    const { result, wait } = setup();
    wait(2000);
    act(() => void fireEvent.pointerDown(window));
    wait(2999);
    expect(result.current.shown).toBe(true);
    wait(1);
    expect(result.current.shown).toBe(false);
  });

  it('does not go by itself while paused or busy, and goes 3 s after that ends', () => {
    for (const patch of [{ playing: false }, { busy: true }]) {
      const { result, wait, change, unmount } = setup(patch);
      wait(10_000);
      expect(result.current.shown).toBe(true);
      change({ playing: true, busy: false });
      wait(2999);
      expect(result.current.shown).toBe(true);
      wait(1);
      expect(result.current.shown).toBe(false);
      unmount();
    }
  });

  it('hides on a tap while paused', () => {
    const { result, tap } = setup({ playing: false });
    tap(MIDDLE);
    expect(result.current.shown).toBe(false);
  });

  it('shows again when playing starts or stops', () => {
    const { result, tap, change } = setup();
    tap(MIDDLE);
    change({ playing: false });
    expect(result.current.shown).toBe(true);
    tap(MIDDLE);
    change({ playing: true });
    expect(result.current.shown).toBe(true);
  });

  it('shows on a moving mouse and on keyboard focus, not on a moving finger', () => {
    const { result, tap } = setup();
    const move = (pointerType: string, movementX: number) => {
      const event = new Event('pointermove');
      Object.defineProperties(event, { pointerType: { value: pointerType }, movementX: { value: movementX }, movementY: { value: 0 } });
      act(() => void window.dispatchEvent(event));
    };
    tap(MIDDLE);
    move('touch', 5);
    move('mouse', 0);
    expect(result.current.shown).toBe(false);
    move('mouse', 5);
    expect(result.current.shown).toBe(true);

    const button = document.body.appendChild(document.createElement('button'));
    const matches = vi.spyOn(button, 'matches').mockReturnValue(false);
    tap(RIGHT);
    act(() => button.focus());
    expect(result.current.shown).toBe(false);
    act(() => button.blur());
    matches.mockImplementation((selector) => selector === ':focus-visible');
    act(() => button.focus());
    expect(result.current.shown).toBe(true);
    button.remove();
  });

  it.each([
    ['left', LEFT, -1],
    ['right', RIGHT, 1],
  ] as const)('gives 10 s for two taps on the %s and leaves the controls as before the first', (_, x, side) => {
    for (const startShown of [true, false]) {
      const { result, tap, wait, onSkip, unmount } = setup({ playing: false });
      if (!startShown) tap(MIDDLE);
      wait(1000);
      tap(x);
      wait(299);
      tap(x);
      expect(onSkip).toHaveBeenCalledTimes(1);
      expect(onSkip).toHaveBeenCalledWith(side * 10);
      expect(result.current.skipped).toMatchObject({ side, seconds: 10 });
      expect(result.current.shown).toBe(startShown);
      unmount();
    }
  });

  it('adds 10 s for each further tap within 650 ms', () => {
    const { result, tap, wait, onSkip } = setup();
    tap(RIGHT);
    wait(100);
    tap(RIGHT);
    const first = result.current.skipped?.n;
    wait(649);
    tap(RIGHT);
    expect(result.current.skipped).toMatchObject({ side: 1, seconds: 20 });
    expect(result.current.skipped?.n).not.toBe(first);
    wait(649);
    tap(RIGHT);
    expect(result.current.skipped).toMatchObject({ side: 1, seconds: 30 });
    expect(onSkip.mock.calls).toEqual([[10], [10], [10]]);
    expect(result.current.shown).toBe(true);

    wait(650);
    tap(RIGHT);
    expect(onSkip).toHaveBeenCalledTimes(3);
    expect(result.current.shown).toBe(false);
  });

  it('takes two taps 300 ms apart as two taps', () => {
    const { result, tap, wait, onSkip } = setup();
    tap(RIGHT);
    wait(300);
    tap(RIGHT);
    expect(onSkip).not.toHaveBeenCalled();
    expect(result.current.shown).toBe(true);
  });

  it('takes left then right as no double tap', () => {
    const { result, tap, wait, onSkip } = setup();
    tap(LEFT);
    wait(100);
    tap(RIGHT);
    expect(onSkip).not.toHaveBeenCalled();
    expect(result.current.shown).toBe(true);
    expect(result.current.skipped).toBeNull();
  });

  it('never skips in the middle, which is between 35 % and 65 %', () => {
    const { tap, wait, onSkip } = setup();
    for (const x of [350, MIDDLE, 650]) {
      tap(x);
      wait(100);
      tap(x);
      wait(1000);
    }
    expect(onSkip).not.toHaveBeenCalled();
    for (const x of [349, 651]) {
      tap(x);
      wait(100);
      tap(x);
      wait(1000);
    }
    expect(onSkip.mock.calls).toEqual([[-10], [10]]);
  });

  it('takes the sides along the picture when it is turned', () => {
    const { tap, wait, onSkip } = setup({ turned: true });
    tap(LEFT);
    wait(100);
    tap(LEFT);
    wait(1000);
    tap(RIGHT);
    wait(100);
    tap(RIGHT);
    expect(onSkip.mock.calls).toEqual([[-10], [10]]);
  });
});

describe('skipTarget', () => {
  const loop = { a: 40, b: 60 };

  it('stays within the song', () => {
    expect(skipTarget(4, -10, 200, null)).toBe(0);
    expect(skipTarget(195, 10, 200, null)).toBe(200);
    expect(skipTarget(50, 10, 200, null)).toBe(60);
  });

  it('keeps inside the loop, and lands on A when the skip would leave it', () => {
    expect(skipTarget(45, 10, 200, loop)).toBe(55);
    expect(skipTarget(55, 10, 200, loop)).toBe(40);
    expect(skipTarget(50, 10, 200, loop)).toBe(40);
    expect(skipTarget(45, -10, 200, loop)).toBe(40);
    expect(skipTarget(70, -10, 200, loop)).toBe(40);
    expect(skipTarget(5, 10, 200, loop)).toBe(40);
    expect(skipTarget(195, 10, 200, { a: 180, b: 200 })).toBe(180);
  });
});
