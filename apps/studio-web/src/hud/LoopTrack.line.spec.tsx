import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { LoopTrack, type LoopTrackProps } from './LoopTrack';

const loopCss = readFileSync(resolve(import.meta.dirname, 'loop-track.css'), 'utf8');
const fillCss = readFileSync(resolve(import.meta.dirname, '../songs/fill-screen.css'), 'utf8');

const fmt = (sec: number) => {
  const s = Math.max(0, Math.floor(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

const setup = (patch: Partial<LoopTrackProps> = {}, rect = new DOMRect(44, 100, 300, 32)) => {
  const onChange = vi.fn();
  const onSeek = vi.fn();
  const onPreview = vi.fn();
  const onMark = vi.fn();
  const onDraft = vi.fn();
  const utils = render(
    <LoopTrack
      length={100}
      a={20}
      b={60}
      loopOn={false}
      position={35}
      ends={{ now: '0:35', total: '1:40' }}
      step={1}
      minGap={1}
      marks={[60]}
      levels={[0.2, 0.8, 0.5]}
      describe={(_, v) => fmt(v)}
      onChange={onChange}
      onSeek={onSeek}
      onPreview={onPreview}
      onMark={onMark}
      onDraft={onDraft}
      {...patch}
    />,
  );
  const track = utils.container.querySelector('.loop-track') as HTMLElement;
  const rail = utils.container.querySelector('.loop-rail') as HTMLElement;
  vi.spyOn(rail, 'getBoundingClientRect').mockReturnValue(rect);
  return { ...utils, track, rail, onChange, onSeek, onPreview, onMark, onDraft };
};

describe('LoopTrack thin line', () => {
  it('renders the thin line without wave or marks when no loop is set', () => {
    const { container, track } = setup({ a: null, b: null, loopOn: false });
    expect(track.getAttribute('data-line')).toBe('true');
    expect(track.getAttribute('data-loop')).toBe('false');
    expect(container.querySelector('.loop-wave')).toBeNull();
    expect(container.querySelector('.loop-mark')).toBeNull();
    expect(container.querySelector('.loop-line')).not.toBeNull();

    const played = container.querySelector('.loop-line-played') as HTMLElement;
    expect(played.style.width).toBe('35%');
    expect(container.querySelector('.loop-line-range')).toBeNull();

    const handleA = screen.getByRole('slider', { name: 'Loop start A' });
    const handleB = screen.getByRole('slider', { name: 'Loop end B' });
    expect(handleA.getAttribute('data-set')).toBe('false');
    expect(handleB.getAttribute('data-set')).toBe('false');
    expect(handleA.getAttribute('aria-valuetext')).toBe('Not set');
    expect(handleB.getAttribute('aria-valuetext')).toBe('Not set');
    expect(handleA.children).toHaveLength(0);
    expect(handleB.children).toHaveLength(0);

    const playhead = screen.getByRole('slider', { name: 'Position' });
    expect(playhead.style.left).toBe('35%');
    expect(container.querySelector('.loop-end-now')?.textContent).toBe('0:35');
    expect(container.querySelector('.loop-end-total')?.textContent).toBe('1:40');
    expect(container.querySelector('.loop-end-now')?.getAttribute('aria-hidden')).toBe('true');
    expect(container.querySelector('.loop-end-total')?.getAttribute('aria-hidden')).toBe('true');
  });

  it('shows only the lime loop range when loop is on', () => {
    const { container, track } = setup({ loopOn: true });
    expect(track.getAttribute('data-loop')).toBe('true');
    expect(container.querySelector('.loop-line-played')).toBeNull();
    const range = container.querySelector('.loop-line-range') as HTMLElement;
    expect(range.style.left).toBe('20%');
    expect(range.style.width).toBe('40%');
    expect(screen.getByRole('slider', { name: 'Loop start A' }).getAttribute('data-set')).toBe('true');
    expect(screen.getByRole('slider', { name: 'Loop end B' }).getAttribute('data-set')).toBe('true');
  });

  it('shows both the played part and the dimmed loop range when A and B are set with loop off', () => {
    const { container, track } = setup({ loopOn: false, a: 20, b: 60, position: 35 });
    expect(track.getAttribute('data-loop')).toBe('false');
    const played = container.querySelector('.loop-line-played') as HTMLElement;
    const range = container.querySelector('.loop-line-range') as HTMLElement;
    expect(played.style.width).toBe('35%');
    expect(range.style.left).toBe('20%');
    expect(range.style.width).toBe('40%');
    expect(loopCss).toMatch(/\.loop-track\[data-loop='false'\]\s+\.loop-line-range\s*\{[^}]*opacity:\s*0\.55;/s);
  });

  it('renders an empty disabled line with no end times when length is unknown', () => {
    const { container, track } = setup({ length: 0, a: null, b: null, ends: { now: '', total: '' } });
    expect(track.getAttribute('data-line')).toBe('true');
    expect(container.querySelector('.loop-end')).toBeNull();
    expect(screen.getByRole('slider', { name: 'Loop start A' }).getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByRole('slider', { name: 'Loop end B' }).getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByRole('slider', { name: 'Position' }).getAttribute('aria-disabled')).toBe('true');
  });

  it('shows a handle label only after moving past slop and clears it on release or cancel', () => {
    const { container, onChange, onMark } = setup();
    const a = screen.getByRole('slider', { name: 'Loop start A' });

    fireEvent.pointerDown(a, { pointerId: 1, clientX: 104, clientY: 110 });
    expect(container.querySelector('.loop-drag-label')).toBeNull();

    // Within TAP_SLOP (6 px).
    fireEvent.pointerMove(a, { pointerId: 1, clientX: 107, clientY: 110 });
    expect(container.querySelector('.loop-drag-label')).toBeNull();

    // Past TAP_SLOP: +30 px on 300 px rail = +10 -> A 0:30.
    fireEvent.pointerMove(a, { pointerId: 1, clientX: 134, clientY: 110 });
    const label = container.querySelector('.loop-drag-label') as HTMLElement;
    expect(label.textContent).toBe('A 0:30');
    expect(label.getAttribute('data-edge')).toBe('a');
    expect(label.getAttribute('aria-hidden')).toBe('true');

    fireEvent.pointerUp(a, { pointerId: 1, clientX: 134, clientY: 110 });
    expect(container.querySelector('.loop-drag-label')).toBeNull();
    expect(onChange).toHaveBeenCalledWith(30, 60);
    expect(onMark).not.toHaveBeenCalled();

    // Cancel clears the label too.
    fireEvent.pointerDown(a, { pointerId: 2, clientX: 104, clientY: 110 });
    fireEvent.pointerMove(a, { pointerId: 2, clientX: 134, clientY: 110 });
    expect(container.querySelector('.loop-drag-label')?.textContent).toBe('A 0:30');
    fireEvent.pointerCancel(a, { pointerId: 2, clientX: 134, clientY: 110 });
    expect(container.querySelector('.loop-drag-label')).toBeNull();
  });

  it('clamps drag labels inside the ends of the screen', () => {
    const { container } = setup({
      a: 0,
      b: 100,
      describe: (_, v) => `Long-${v}`,
    });
    const a = screen.getByRole('slider', { name: 'Loop start A' });
    fireEvent.pointerDown(a, { pointerId: 1, clientX: 54, clientY: 110 });
    fireEvent.pointerMove(a, { pointerId: 1, clientX: 44, clientY: 110 });
    const labelA = container.querySelector('.loop-drag-label[data-edge="a"]') as HTMLElement;
    const leftA = Number.parseFloat(labelA.style.left);
    expect(leftA).toBeGreaterThanOrEqual(-42);
    fireEvent.pointerUp(a, { pointerId: 1, clientX: 44, clientY: 110 });

    const b = screen.getByRole('slider', { name: 'Loop end B' });
    fireEvent.pointerDown(b, { pointerId: 2, clientX: 334, clientY: 110 });
    fireEvent.pointerMove(b, { pointerId: 2, clientX: 344, clientY: 110 });
    const labelB = container.querySelector('.loop-drag-label[data-edge="b"]') as HTMLElement;
    const leftB = Number.parseFloat(labelB.style.left);
    const estWidthB = labelB.textContent!.length * 7 + 8;
    expect(leftB + estWidthB).toBeLessThanOrEqual(300 + 42);
    fireEvent.pointerUp(b, { pointerId: 2, clientX: 344, clientY: 110 });
  });

  it('shows both labels while carrying and keeps tight labels beside each other without overlapping', () => {
    vi.useFakeTimers();
    try {
      const { container, rail, onChange, onSeek } = setup({ a: 50, b: 51 });
      fireEvent.pointerDown(rail, { pointerId: 1, clientX: 195.5, clientY: 110 });
      expect(container.querySelectorAll('.loop-drag-label')).toHaveLength(0);

      act(() => vi.advanceTimersByTime(300));
      const labelA = container.querySelector('.loop-drag-label[data-edge="a"]') as HTMLElement;
      const labelB = container.querySelector('.loop-drag-label[data-edge="b"]') as HTMLElement;
      expect(labelA.textContent).toBe('A 0:50');
      expect(labelB.textContent).toBe('B 0:51');

      const leftA = Number.parseFloat(labelA.style.left);
      const leftB = Number.parseFloat(labelB.style.left);
      const widthA = labelA.textContent!.length * 7 + 8;
      expect(leftA + widthA).toBeLessThanOrEqual(leftB);

      fireEvent.pointerMove(rail, { pointerId: 1, clientX: 225.5, clientY: 110 });
      expect(labelA.textContent).toBe('A 1:00');
      expect(labelB.textContent).toBe('B 1:01');

      fireEvent.pointerUp(rail, { pointerId: 1, clientX: 225.5, clientY: 110 });
      expect(container.querySelectorAll('.loop-drag-label')).toHaveLength(0);
      expect(onChange).toHaveBeenCalledWith(60, 61);
      expect(onSeek).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows the time under the finger on the left while scrubbing', () => {
    const { container, rail, onPreview, onSeek } = setup();
    const now = container.querySelector('.loop-end-now') as HTMLElement;
    const total = container.querySelector('.loop-end-total') as HTMLElement;
    expect(now.textContent).toBe('0:35');

    fireEvent.pointerDown(rail, { pointerId: 1, clientX: 100, clientY: 110 });
    fireEvent.pointerMove(rail, { pointerId: 1, clientX: 103, clientY: 110 });
    expect(now.textContent).toBe('0:35');
    expect(onPreview).not.toHaveBeenCalled();

    // 44 + 240 = 284 -> 80% of 100 = 80s -> 1:20
    fireEvent.pointerMove(rail, { pointerId: 1, clientX: 284, clientY: 110 });
    expect(now.textContent).toBe('1:20');
    expect(total.textContent).toBe('1:40');
    expect(onPreview).toHaveBeenLastCalledWith(80);

    fireEvent.pointerUp(rail, { pointerId: 1, clientX: 284, clientY: 110 });
    expect(now.textContent).toBe('0:35');
    expect(onPreview).toHaveBeenLastCalledWith(null);
    expect(onSeek).toHaveBeenCalledWith(80);
  });

  it('keeps wave, marks and drag labels on the Guitar Pro variant without ends', () => {
    vi.useFakeTimers();
    try {
      const { container, track, rail } = setup({
        ends: undefined,
        describe: (edge, v) => `Bar ${edge === 'a' ? v + 1 : v}`,
      });
      expect(track.getAttribute('data-line')).toBe('false');
      expect(container.querySelector('.loop-wave')).not.toBeNull();
      expect(container.querySelector('.loop-mark')).not.toBeNull();
      expect(container.querySelector('.loop-line')).toBeNull();
      expect(container.querySelector('.loop-end')).toBeNull();

      const a = screen.getByRole('slider', { name: 'Loop start A' });
      expect(a.children).toHaveLength(0);
      fireEvent.pointerDown(a, { pointerId: 1, clientX: 104, clientY: 110 });
      fireEvent.pointerMove(a, { pointerId: 1, clientX: 134, clientY: 110 });
      expect(container.querySelector('.loop-drag-label')?.textContent).toBe('A Bar 31');
      fireEvent.pointerUp(a, { pointerId: 1, clientX: 134, clientY: 110 });
      expect(container.querySelector('.loop-drag-label')).toBeNull();

      fireEvent.pointerDown(rail, { pointerId: 2, clientX: 164, clientY: 110 });
      act(() => vi.advanceTimersByTime(300));
      expect(container.querySelector('.loop-drag-label[data-edge="a"]')?.textContent).toBe('A Bar 21');
      expect(container.querySelector('.loop-drag-label[data-edge="b"]')?.textContent).toBe('B Bar 60');
      fireEvent.pointerUp(rail, { pointerId: 2, clientX: 164, clientY: 110 });
    } finally {
      vi.useRealTimers();
    }
  });

  it('supports tap to seek, tap to mark, keyboard navigation, and frozen rail during drag', () => {
    const { rail, onSeek, onMark, onChange } = setup();

    // Tap to seek: 44 + 90 = 134 -> 30
    fireEvent.pointerDown(rail, { pointerId: 1, clientX: 134, clientY: 110 });
    fireEvent.pointerUp(rail, { pointerId: 1, clientX: 134, clientY: 110 });
    expect(onSeek).toHaveBeenCalledWith(30);

    // Tap handle A to mark
    const a = screen.getByRole('slider', { name: 'Loop start A' });
    fireEvent.pointerDown(a, { pointerId: 2, clientX: 104, clientY: 110 });
    fireEvent.pointerUp(a, { pointerId: 2, clientX: 104, clientY: 110 });
    expect(onMark).toHaveBeenCalledWith('a');

    // Keyboard on handle A: ArrowRight, Shift+ArrowRight, Ctrl+ArrowRight, Home, Enter
    fireEvent.keyDown(a, { key: 'ArrowRight' });
    expect(onChange).toHaveBeenLastCalledWith(21, 60);
    fireEvent.keyDown(a, { key: 'ArrowRight', shiftKey: true });
    expect(onChange).toHaveBeenLastCalledWith(24, 60);
    fireEvent.keyDown(a, { key: 'ArrowRight', ctrlKey: true });
    expect(onChange).toHaveBeenLastCalledWith(21, 61);
    fireEvent.keyDown(a, { key: 'Home' });
    expect(onChange).toHaveBeenLastCalledWith(0, 60);
    fireEvent.keyDown(a, { key: 'Enter' });
    expect(onMark).toHaveBeenCalledTimes(2);

    // Keyboard on playhead
    const playhead = screen.getByRole('slider', { name: 'Position' });
    fireEvent.keyDown(playhead, { key: 'ArrowRight' });
    expect(onSeek).toHaveBeenLastCalledWith(40);
    fireEvent.keyDown(playhead, { key: 'ArrowLeft', shiftKey: true });
    expect(onSeek).toHaveBeenLastCalledWith(15);
    fireEvent.keyDown(playhead, { key: 'End' });
    expect(onSeek).toHaveBeenLastCalledWith(100);

    // Frozen rail during drag
    const b = screen.getByRole('slider', { name: 'Loop end B' });
    fireEvent.pointerDown(b, { pointerId: 3, clientX: 224, clientY: 110 });
    vi.mocked(rail.getBoundingClientRect).mockReturnValue(new DOMRect(144, 100, 150, 32));
    fireEvent.pointerMove(b, { pointerId: 3, clientX: 254, clientY: 110 });
    fireEvent.pointerUp(b, { pointerId: 3, clientX: 254, clientY: 110 });
    expect(onChange).toHaveBeenLastCalledWith(20, 70);
  });

  it('supports all gestures and drag labels when turned', () => {
    vi.useFakeTimers();
    try {
      const { container, rail, onSeek, onPreview, onChange, onMark } = setup(
        { turned: true },
        new DOMRect(160, 40, 30, 200),
      );

      // Tap to seek along Y: 40 + 20 = 60 -> 10
      fireEvent.pointerDown(rail, { pointerId: 1, clientX: 175, clientY: 60 });
      fireEvent.pointerUp(rail, { pointerId: 1, clientX: 175, clientY: 60 });
      expect(onSeek).toHaveBeenCalledWith(10);

      // Scrub along Y updates left end time
      fireEvent.pointerDown(rail, { pointerId: 2, clientX: 175, clientY: 60 });
      fireEvent.pointerMove(rail, { pointerId: 2, clientX: 190, clientY: 63 });
      expect(onPreview).not.toHaveBeenCalled();
      fireEvent.pointerMove(rail, { pointerId: 2, clientX: 175, clientY: 90 });
      expect(onPreview).toHaveBeenLastCalledWith(25);
      expect(container.querySelector('.loop-end-now')?.textContent).toBe('0:25');
      fireEvent.pointerUp(rail, { pointerId: 2, clientX: 175, clientY: 100 });
      expect(onPreview).toHaveBeenLastCalledWith(null);
      expect(onSeek).toHaveBeenLastCalledWith(30);

      // Drag A along Y shows label and preserves grab offset
      const a = screen.getByRole('slider', { name: 'Loop start A' });
      fireEvent.pointerDown(a, { pointerId: 3, clientX: 175, clientY: 70 });
      fireEvent.pointerMove(a, { pointerId: 3, clientX: 175, clientY: 90 });
      expect(container.querySelector('.loop-drag-label')?.textContent).toBe('A 0:30');
      fireEvent.pointerUp(a, { pointerId: 3, clientX: 175, clientY: 90 });
      expect(onChange).toHaveBeenLastCalledWith(30, 60);
      expect(onMark).not.toHaveBeenCalled();

      // Hold to carry along Y shows both labels
      fireEvent.pointerDown(rail, { pointerId: 4, clientX: 175, clientY: 120 });
      act(() => vi.advanceTimersByTime(300));
      expect(container.querySelectorAll('.loop-drag-label')).toHaveLength(2);
      fireEvent.pointerMove(rail, { pointerId: 4, clientX: 175, clientY: 140 });
      fireEvent.pointerUp(rail, { pointerId: 4, clientX: 175, clientY: 140 });
      expect(onChange).toHaveBeenLastCalledWith(30, 70);
    } finally {
      vi.useRealTimers();
    }
  });

  it('defines matching CSS sizes, --loop-side, upward 48 px touch areas, and fullscreen stacking', () => {
    expect(loopCss).toMatch(/\.loop-track\s*\{[^}]*--loop-side:\s*38px;/s);
    expect(loopCss).toMatch(/\.loop-track\[data-line='true'\]\s*\{[^}]*--loop-side:\s*44px;/s);
    expect(loopCss).toMatch(/\.deck:has\(\.loop-track\[data-line='true'\]\)\s*\{[^}]*--loop-side:\s*44px;/s);
    expect(loopCss).toMatch(/\.loop-track\[data-line='true'\]\s+\.loop-rail\s*\{[^}]*height:\s*32px;/s);
    expect(loopCss).toMatch(/top:\s*calc\(100%\s*-\s*48px\);/);
    expect(loopCss).toMatch(/\.loop-track\[data-slim='true'\]\s+\.loop-rail\s*\{[^}]*height:\s*44px;/s);
    expect(fillCss).toMatch(/\.hud-screen\.song-screen\[data-fill='true'\]\s*>\s*\.deck\s*\{[^}]*position:\s*absolute;[^}]*z-index:\s*2;/s);
    expect(fillCss).not.toMatch(/\.loop-wave-in/);
    expect(fillCss).not.toMatch(/\.loop-bracket::before/);
  });
});

describe('LoopTrack in fullscreen', () => {
  it('has no times, keeps the played part while looping, and cuts a gap where a section starts', () => {
    const { container, track } = setup({ slim: true, loopOn: true, marks: [60] });
    expect(track.getAttribute('data-slim')).toBe('true');
    expect(container.querySelector('.loop-end')).toBeNull();
    expect((container.querySelector('.loop-line-played') as HTMLElement).style.width).toBe('35%');
    expect(container.querySelector('.loop-line-notch')).toBeNull();
    const cut = container.querySelector('.loop-segments') as HTMLElement;
    expect(cut.getAttribute('style')).toContain('transparent calc(60% - 2px)');
    expect(cut.querySelector('.loop-line')).not.toBeNull();
    expect(cut.querySelector('.loop-line-range')).not.toBeNull();
    expect(screen.getByRole('slider', { name: 'Loop start A' })).toBeTruthy();
  });

  it('shows the time above the finger while scrubbing, and only then', () => {
    const { container, rail } = setup({ slim: true });
    const label = () => container.querySelector('.loop-drag-label') as HTMLElement | null;
    fireEvent.pointerDown(rail, { pointerId: 1, clientX: 100, clientY: 110 });
    expect(label()).toBeNull();
    fireEvent.pointerMove(rail, { pointerId: 1, clientX: 284, clientY: 110 });
    expect(label()?.textContent).toBe('1:20');
    expect(label()?.style.left).toBe('80%');
    fireEvent.pointerUp(rail, { pointerId: 1, clientX: 284, clientY: 110 });
    expect(label()).toBeNull();
  });

  it('keeps the normal page as it was', () => {
    const { container, track } = setup({ loopOn: true });
    expect(track.getAttribute('data-slim')).toBeNull();
    expect(container.querySelector('.loop-segments')).toBeNull();
    expect(container.querySelector('.loop-end')).not.toBeNull();
    expect(container.querySelector('.loop-line-notch')).not.toBeNull();
  });

  it('draws a 2 px line, a 12 px lime dot and 14 px brackets, paler until set', () => {
    expect(loopCss).toMatch(/\[data-slim='true'\]\s+:is\(\.loop-line, \.loop-line-played, \.loop-line-range\)\s*\{[^}]*height:\s*2px;/s);
    expect(loopCss).toMatch(/\[data-slim='true'\]\s+\.loop-playhead\s*\{[^}]*background:\s*var\(--lime\);/s);
    expect(loopCss).toMatch(/\.loop-playhead\s*\{[^}]*width: 12px;[^}]*height: 12px;/s);
    expect(loopCss).toMatch(/\[data-slim='true'\]\s+\.loop-bracket::before\s*\{[^}]*height:\s*14px;/s);
    expect(loopCss).toMatch(/\[data-slim='true'\]\s+\.loop-bracket\[data-set='false'\]\s*\{[^}]*color:\s*rgb\(200 255 0 \/ 0\.7\);/s);
  });
});
