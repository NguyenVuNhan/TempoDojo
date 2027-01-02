import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, fireEvent, render } from '@testing-library/react';
import { FillBar, type FillBarProps } from './FillBar';

const fillCss = readFileSync(resolve(import.meta.dirname, 'fill-screen.css'), 'utf8');

const baseProps = (patch: Partial<FillBarProps> = {}): FillBarProps => ({
  playing: false,
  onToggle: vi.fn(),
  loopOn: false,
  loopDisabled: false,
  onLoop: vi.fn(),
  drums: false,
  onDrums: vi.fn(),
  onExit: vi.fn(),
  onSettings: vi.fn(),
  ...patch,
});

describe('FillBar auto-hide', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('hides after 3 s of playing, shows on a tap of the layer over the picture, and does not call onToggle', () => {
    vi.useFakeTimers();
    const onToggle = vi.fn();
    const { container } = render(<FillBar {...baseProps({ playing: true, onToggle })} />);

    const layer = container.querySelector('.fill-touch') as HTMLElement;
    const left = container.querySelector('.fill-left') as HTMLElement;
    expect(layer).not.toBeNull();
    expect(layer.getAttribute('aria-hidden')).toBe('true');

    act(() => vi.advanceTimersByTime(2999));
    expect(left.getAttribute('data-dimmed')).toBeNull();

    act(() => vi.advanceTimersByTime(1));
    expect(left.getAttribute('data-dimmed')).toBe('true');

    act(() => {
      fireEvent.pointerDown(layer);
      fireEvent.pointerUp(layer, { isPrimary: true });
    });
    expect(left.getAttribute('data-dimmed')).toBeNull();
    expect(onToggle).not.toHaveBeenCalled();
  });

  it('shows again for a mouse that moves, not for touch, and restarts the 3 s timer', () => {
    vi.useFakeTimers();
    const { container } = render(<FillBar {...baseProps({ playing: true })} />);

    const left = container.querySelector('.fill-left') as HTMLElement;
    const move = (pointerType: string, movementX: number) => {
      const event = new Event('pointermove', { bubbles: true });
      Object.defineProperties(event, {
        pointerType: { value: pointerType },
        movementX: { value: movementX },
        movementY: { value: 0 },
      });
      act(() => {
        fireEvent(window, event);
      });
    };

    act(() => vi.advanceTimersByTime(3000));
    expect(left.getAttribute('data-dimmed')).toBe('true');

    move('touch', 5);
    expect(left.getAttribute('data-dimmed')).toBe('true');
    move('mouse', 0);
    expect(left.getAttribute('data-dimmed')).toBe('true');
    move('mouse', 5);
    expect(left.getAttribute('data-dimmed')).toBeNull();

    act(() => vi.advanceTimersByTime(2999));
    expect(left.getAttribute('data-dimmed')).toBeNull();

    act(() => vi.advanceTimersByTime(1));
    expect(left.getAttribute('data-dimmed')).toBe('true');
  });

  it('never dims when paused or while a sheet is open', () => {
    vi.useFakeTimers();
    const { container, rerender } = render(<FillBar {...baseProps({ playing: false })} />);

    const left = container.querySelector('.fill-left') as HTMLElement;

    act(() => vi.advanceTimersByTime(10_000));
    expect(left.getAttribute('data-dimmed')).toBeNull();

    rerender(<FillBar {...baseProps({ playing: true, sheetOpen: true })} />);
    act(() => vi.advanceTimersByTime(10_000));
    expect(left.getAttribute('data-dimmed')).toBeNull();
  });
});

describe('fill-screen.css auto-hide rules', () => {
  it('hides the deck while dimmed, in 160 ms, and brings it back in 220 ms', () => {
    expect(fillCss).toMatch(
      /\.hud-screen\.song-screen\[data-fill='true'\]\s*>\s*\.deck\s*\{[^}]*transition:\s*opacity\s+220ms\s+cubic-bezier\(0\.16, 1, 0\.3, 1\)/s,
    );
    expect(fillCss).toMatch(
      /\.song-screen\[data-fill='true'\]:has\(>\s*\.fill-strip\[data-dimmed='true'\]\)\s*>\s*\.deck\s*\{[^}]*opacity:\s*0;[^}]*pointer-events:\s*none;[^}]*transition:\s*opacity\s+160ms\s+ease-in/s,
    );
    expect(fillCss).toMatch(/prefers-reduced-motion:\s*reduce[^@]*\.hud-screen\.song-screen\[data-fill='true'\]\s*>\s*\.deck\s*\{[^}]*transition:\s*none/s);
  });

  // What the old :not([data-dragging]) selectors protected is now `held`: the bar in use never goes.
  it('stays, also while playing, as long as a finger holds the bar or a bracket', () => {
    vi.useFakeTimers();
    const { container, rerender } = render(<FillBar {...baseProps({ playing: true, held: true })} />);
    const left = container.querySelector('.fill-left') as HTMLElement;

    act(() => vi.advanceTimersByTime(10_000));
    expect(left.getAttribute('data-dimmed')).toBeNull();

    rerender(<FillBar {...baseProps({ playing: true, held: false })} />);
    act(() => vi.advanceTimersByTime(3000));
    expect(left.getAttribute('data-dimmed')).toBe('true');
  });

  it('lays the layer that takes taps over the whole stage', () => {
    expect(fillCss).toMatch(/\.fill-touch\s*\{[^}]*grid-area:\s*stage;[^}]*position:\s*absolute;[^}]*inset:\s*0;/s);
  });
});
