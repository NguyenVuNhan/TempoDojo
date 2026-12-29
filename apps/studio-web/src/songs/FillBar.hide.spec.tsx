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

  it('dims .fill-wake after 3 s of playing, wakes on pointerdown on it, and does not call onToggle', () => {
    vi.useFakeTimers();
    const onToggle = vi.fn();
    const { container } = render(<FillBar {...baseProps({ playing: true, onToggle })} />);

    const wake = container.querySelector('.fill-wake') as HTMLElement;
    expect(wake).not.toBeNull();
    expect(wake.getAttribute('aria-hidden')).toBe('true');
    expect(wake.getAttribute('data-dimmed')).toBeNull();

    act(() => vi.advanceTimersByTime(2999));
    expect(wake.getAttribute('data-dimmed')).toBeNull();

    act(() => vi.advanceTimersByTime(1));
    expect(wake.getAttribute('data-dimmed')).toBe('true');

    act(() => {
      fireEvent.pointerDown(wake);
    });
    expect(wake.getAttribute('data-dimmed')).toBeNull();
    expect(onToggle).not.toHaveBeenCalled();
  });

  it('wakes on pointermove on window and restarts the 3 s timer', () => {
    vi.useFakeTimers();
    const { container } = render(<FillBar {...baseProps({ playing: true })} />);

    const left = container.querySelector('.fill-left') as HTMLElement;
    const wake = container.querySelector('.fill-wake') as HTMLElement;

    act(() => vi.advanceTimersByTime(3000));
    expect(left.getAttribute('data-dimmed')).toBe('true');
    expect(wake.getAttribute('data-dimmed')).toBe('true');

    act(() => {
      fireEvent.pointerMove(window);
    });
    expect(left.getAttribute('data-dimmed')).toBeNull();
    expect(wake.getAttribute('data-dimmed')).toBeNull();

    act(() => vi.advanceTimersByTime(2999));
    expect(left.getAttribute('data-dimmed')).toBeNull();
    expect(wake.getAttribute('data-dimmed')).toBeNull();

    act(() => vi.advanceTimersByTime(1));
    expect(left.getAttribute('data-dimmed')).toBe('true');
    expect(wake.getAttribute('data-dimmed')).toBe('true');
  });

  it('never dims when paused or while a sheet is open', () => {
    vi.useFakeTimers();
    const { container, rerender } = render(<FillBar {...baseProps({ playing: false })} />);

    const left = container.querySelector('.fill-left') as HTMLElement;
    const wake = container.querySelector('.fill-wake') as HTMLElement;

    act(() => vi.advanceTimersByTime(10_000));
    expect(left.getAttribute('data-dimmed')).toBeNull();
    expect(wake.getAttribute('data-dimmed')).toBeNull();

    rerender(<FillBar {...baseProps({ playing: true, sheetOpen: true })} />);
    act(() => vi.advanceTimersByTime(10_000));
    expect(left.getAttribute('data-dimmed')).toBeNull();
    expect(wake.getAttribute('data-dimmed')).toBeNull();
  });
});

describe('fill-screen.css auto-hide rules', () => {
  it('hides the deck while dimmed unless active, focused, dragging or moving, and removes dim track overrides', () => {
    expect(fillCss).toMatch(
      /\.hud-screen\.song-screen\[data-fill='true'\]\s*>\s*\.deck\s*\{[^}]*transition:\s*opacity\s+300ms/s,
    );
    expect(fillCss).toMatch(
      /\.song-screen\[data-fill='true'\]:has\(>\s*\.fill-strip\[data-dimmed='true'\]\)\s*>\s*\.deck:not\(:active\):not\(:has\(:focus-visible\)\):not\(:has\(\[data-dragging='true'\]\)\):not\(:has\(\[data-scrubbing='true'\]\)\):not\(:has\(\[data-moving='true'\]\)\)\s*\{[^}]*opacity:\s*0;[^}]*pointer-events:\s*none;/s,
    );
    expect(fillCss).not.toMatch(/--fill-track-on:\s*var\(--fill-on-dim\)/);
    expect(fillCss).not.toMatch(/--fill-track-icon:\s*var\(--fill-icon-dim\)/);
    expect(fillCss).not.toMatch(/--fill-track-word:\s*var\(--fill-word-dim\)/);
    expect(fillCss).toMatch(/prefers-reduced-motion:\s*reduce[^}]*\.hud-screen\.song-screen\[data-fill='true'\]\s*>\s*\.deck[^}]*transition:\s*none/s);
  });

  it('keeps .fill-wake in grid area stage with a 500 ms visibility delay on wake and no delay when dimming', () => {
    expect(fillCss).toMatch(
      /\.fill-wake\s*\{[^}]*grid-area:\s*stage;[^}]*visibility:\s*hidden;[^}]*transition:\s*visibility\s+0s\s+linear\s+500ms;/s,
    );
    expect(fillCss).toMatch(
      /\.fill-wake\[data-dimmed='true'\]\s*\{[^}]*visibility:\s*visible;[^}]*transition:\s*none;/s,
    );
    expect(fillCss).not.toMatch(/prefers-reduced-motion:\s*reduce[^}]*\.fill-wake/s);
  });
});
