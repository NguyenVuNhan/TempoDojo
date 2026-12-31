import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';

import { SpeedTrack, type SpeedTrackProps } from './SpeedTrack';

// The rail is 100 px wide from 0, so the finger at x stands on 50 + x percent.
beforeEach(() => {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
    left: 0,
    width: 100,
  } as DOMRect);
});
afterEach(() => vi.restoreAllMocks());

const x = (percent: number) => percent - 50;

function setup(props: Partial<SpeedTrackProps> = {}) {
  const onSlide = vi.fn();
  const onDone = vi.fn();
  const onCancel = vi.fn();
  function Held() {
    const [now, setNow] = useState(props.now ?? 100);
    const [range, setRange] = useState(props.range ?? null);
    const slide = (which: 'speed' | 'start' | 'target', p: number) => {
      onSlide(which, p);
      if (which === 'speed') setNow(p);
      else setRange((r) => r && { ...r, [which]: p });
    };
    return (
      <SpeedTrack
        steps="fine"
        bpm={120}
        {...props}
        now={now}
        range={range}
        onSlide={slide}
        onDone={onDone}
        onCancel={onCancel}
      />
    );
  }
  const view = render(<Held />);
  const track = view.container.querySelector('.speed-track') as HTMLElement;
  return { ...view, track, onSlide, onDone, onCancel };
}

type Finger = { id?: number; y?: number; type?: string };

/** jsdom has no PointerEvent, so a mouse event carries the pointer's fields. */
function point(
  el: Element,
  type: 'down' | 'move' | 'up' | 'cancel',
  clientX: number,
  { id = 1, y = 0, type: kind = 'touch' }: Finger = {},
) {
  const event = new MouseEvent(`pointer${type}`, {
    bubbles: true,
    cancelable: true,
    clientX,
    clientY: y,
    button: 0,
  });
  Object.defineProperties(event, {
    pointerId: { value: id },
    pointerType: { value: kind },
  });
  fireEvent(el, event);
}

const slider = (name = 'Speed') => screen.getByRole('slider', { name });

describe('SpeedTrack', () => {
  it('is a slider that speaks percent and BPM', () => {
    setup({ now: 85 });
    expect(slider().getAttribute('aria-valuemin')).toBe('50');
    expect(slider().getAttribute('aria-valuemax')).toBe('150');
    expect(slider().getAttribute('aria-valuenow')).toBe('85');
    expect(slider().getAttribute('aria-valuetext')).toBe('85 %, 102 BPM');
  });

  it.each([
    [25, '0%'],
    [200, '100%'],
  ])('shows %i %% as it is, with the handle at the end', (now, left) => {
    setup({ now, bpm: null });
    expect(slider().getAttribute('aria-valuetext')).toBe(`${now} %`);
    expect(slider().style.left).toBe(left);
  });

  it('slides in steps of 5 and is done on letting go', () => {
    const t = setup({ now: 80 });
    point(t.track, 'down', x(80));
    point(t.track, 'move', x(92));
    expect(t.onSlide).toHaveBeenLastCalledWith('speed', 90);
    expect(t.onDone).not.toHaveBeenCalled();
    point(t.track, 'up', x(92));
    expect(t.onDone.mock.calls).toEqual([['speed', 90]]);
  });

  it('keeps its distance from the finger', () => {
    const t = setup({ now: 80 });
    point(t.track, 'down', x(80) + 20);
    point(t.track, 'move', x(90) + 20);
    point(t.track, 'up', x(90) + 20);
    expect(t.onDone.mock.calls).toEqual([['speed', 90]]);
  });

  it('takes a tap on the line or a number', () => {
    const t = setup({ now: 80 });
    point(t.track, 'down', x(125));
    expect(t.onDone).not.toHaveBeenCalled();
    point(t.track, 'up', x(125));
    expect(t.onDone.mock.calls).toEqual([['speed', 125]]);
    expect(t.onSlide).not.toHaveBeenCalled();
  });

  it('catches at 100 from 96 to 104', () => {
    const t = setup({ now: 70 });
    point(t.track, 'down', x(104));
    point(t.track, 'up', x(104));
    expect(t.onDone).toHaveBeenLastCalledWith('speed', 100);
    point(t.track, 'down', x(105));
    point(t.track, 'up', x(105));
    expect(t.onDone).toHaveBeenLastCalledWith('speed', 105);
  });

  it('ignores a small shake of the finger on the handle', () => {
    const t = setup({ now: 83 });
    point(t.track, 'down', x(83));
    point(t.track, 'move', x(83) + 2);
    point(t.track, 'up', x(83) + 2);
    expect(t.onSlide).not.toHaveBeenCalled();
    expect(t.onDone).not.toHaveBeenCalled();
  });

  it('changes nothing when the finger beside it scrolls up or down', () => {
    const t = setup({ now: 60 });
    point(t.track, 'down', x(120));
    point(t.track, 'move', x(120) + 3, { y: 40 });
    point(t.track, 'up', x(120) + 3, { y: 40 });
    point(t.track, 'down', x(120));
    point(t.track, 'cancel', x(120), { y: 30 });
    expect(t.onSlide).not.toHaveBeenCalled();
    expect(t.onDone).not.toHaveBeenCalled();
    expect(t.onCancel).not.toHaveBeenCalled();
  });

  it('gives the old speed back when the touch is broken off', () => {
    const t = setup({ now: 80 });
    point(t.track, 'down', x(80));
    point(t.track, 'move', x(120));
    point(t.track, 'cancel', x(120));
    point(t.track, 'up', x(120));
    expect(t.onCancel).toHaveBeenCalledTimes(1);
    expect(t.onDone).not.toHaveBeenCalled();
  });

  it('gives the old speed back when it goes while held', () => {
    const t = setup({ now: 80 });
    point(t.track, 'down', x(80));
    point(t.track, 'move', x(120));
    t.unmount();
    expect(t.onCancel).toHaveBeenCalledTimes(1);
  });

  it('slides at once under a mouse', () => {
    const t = setup({ now: 60 });
    point(t.track, 'down', x(120), { type: 'mouse' });
    expect(t.onSlide).toHaveBeenLastCalledWith('speed', 120);
    point(t.track, 'up', x(120), { type: 'mouse' });
    expect(t.onDone.mock.calls).toEqual([['speed', 120]]);
  });

  it('ignores a second finger', () => {
    const t = setup({ now: 80 });
    point(t.track, 'down', x(80));
    point(t.track, 'down', x(140), { id: 2 });
    point(t.track, 'move', x(140), { id: 2 });
    point(t.track, 'up', x(140), { id: 2 });
    expect(t.onSlide).not.toHaveBeenCalled();
    expect(t.onDone).not.toHaveBeenCalled();
    point(t.track, 'move', x(90));
    point(t.track, 'up', x(90));
    expect(t.onDone.mock.calls).toEqual([['speed', 90]]);
  });

  it('does nothing while disabled', () => {
    const t = setup({ now: 80, disabled: true });
    point(t.track, 'down', x(120));
    point(t.track, 'up', x(120));
    fireEvent.keyDown(slider(), { key: 'End' });
    expect(t.onDone).not.toHaveBeenCalled();
  });

  it.each([
    ['fine', 'ArrowRight', 83, 84],
    ['fine', 'ArrowUp', 83, 84],
    ['fine', 'ArrowLeft', 83, 82],
    ['fine', 'ArrowDown', 83, 82],
    ['five', 'ArrowRight', 83, 85],
    ['listed', 'ArrowDown', 100, 75],
    ['fine', 'PageUp', 83, 100],
    ['fine', 'PageDown', 100, 75],
    ['fine', 'Home', 83, 50],
    ['fine', 'End', 83, 150],
    ['fine', 'ArrowDown', 200, 150],
    ['five', 'ArrowUp', 25, 50],
  ] as const)('%s: %s from %i goes to %i', (steps, key, now, to) => {
    const t = setup({ steps, now });
    fireEvent.keyDown(slider(), { key });
    expect(t.onDone.mock.calls).toEqual([['speed', to]]);
  });

  it.each([
    ['ArrowUp', 150],
    ['ArrowUp', 200],
    ['ArrowDown', 25],
    ['PageUp', 150],
  ])('%s at %i changes nothing', (key, now) => {
    const t = setup({ now });
    fireEvent.keyDown(slider(), { key });
    expect(t.onDone).not.toHaveBeenCalled();
  });

  it('keeps its keys from the screen behind, and leaves other keys alone', () => {
    const behind = vi.fn();
    window.addEventListener('keydown', behind);
    setup({ now: 80 });
    fireEvent.keyDown(slider(), { key: 'ArrowUp' });
    expect(behind).not.toHaveBeenCalled();
    fireEvent.keyDown(slider(), { key: 'Escape' });
    expect(behind).toHaveBeenCalledTimes(1);
    window.removeEventListener('keydown', behind);
  });

  it('has two brackets instead of the handle for a range, and they may cross', () => {
    const t = setup({ now: 70, range: { start: 60, target: 100 } });
    expect(screen.queryByRole('slider', { name: 'Speed' })).toBeNull();
    const start = slider('Trainer start');
    expect(start.getAttribute('aria-valuetext')).toBe('60 %, 72 BPM');
    expect(start.classList.contains('lo')).toBe(true);
    point(t.track, 'down', x(60));
    point(t.track, 'move', x(120));
    expect(t.onSlide).toHaveBeenLastCalledWith('start', 120);
    point(t.track, 'up', x(120));
    expect(t.onDone.mock.calls).toEqual([['start', 120]]);
    expect(slider('Trainer start').classList.contains('hi')).toBe(true);
    expect(slider('Trainer target').classList.contains('lo')).toBe(true);
    fireEvent.keyDown(slider('Trainer target'), { key: 'ArrowRight' });
    expect(t.onDone).toHaveBeenLastCalledWith('target', 101);
  });

  it('shows a stored start or target outside the line as it is, at its end', () => {
    setup({ now: 100, range: { start: 25, target: 175 } });
    expect(slider('Trainer start').getAttribute('aria-valuetext')).toBe('25 %, 30 BPM');
    expect(slider('Trainer start').style.left).toBe('0%');
    expect(slider('Trainer target').getAttribute('aria-valuetext')).toBe('175 %, 210 BPM');
    expect(slider('Trainer target').style.left).toBe('100%');
  });

  it('moves the bracket on the finger’s side of the middle', () => {
    // A line long enough to tap clear of both brackets: the finger at x stands on 50 + x / 10 percent.
    vi.mocked(Element.prototype.getBoundingClientRect).mockReturnValue({
      left: 0,
      width: 1000,
    } as DOMRect);
    const t = setup({ now: 70, range: { start: 100, target: 60 } });
    point(t.track, 'down', 200);
    point(t.track, 'up', 200);
    expect(t.onDone).toHaveBeenLastCalledWith('target', 70);
    point(t.track, 'down', 700);
    point(t.track, 'up', 700);
    expect(t.onDone).toHaveBeenLastCalledWith('start', 120);
  });

  it.each([
    ['the mark of 100', false],
    ['the number 100', true],
  ])('takes a tap on %s although the handle is near', (_name, number) => {
    const t = setup({ now: 120 });
    const on = number ? screen.getByText('100') : t.track;
    // Within 28 px of the handle, so the finger has hold of it too.
    point(on, 'down', x(100));
    point(on, 'up', x(100));
    expect(t.onDone.mock.calls).toEqual([['speed', 100]]);
    expect(t.onSlide).not.toHaveBeenCalled();
  });

  it('takes a tap on a number close to the handle’s centre', () => {
    const t = setup({ now: 105 });
    point(screen.getByText('100'), 'down', x(100));
    point(screen.getByText('100'), 'up', x(100));
    expect(t.onDone.mock.calls).toEqual([['speed', 100]]);
  });

  it('changes nothing on a tap on the handle, beside its centre', () => {
    const t = setup({ now: 106 });
    point(t.track, 'down', x(103));
    point(t.track, 'up', x(103));
    expect(t.onDone).not.toHaveBeenCalled();
  });
});
