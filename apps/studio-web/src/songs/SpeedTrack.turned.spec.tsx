import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';

import { SpeedTrack, type SpeedTrackProps } from './SpeedTrack';

// Turned a quarter clockwise, the rail runs down the screen, 100 px from 0: the finger at y stands on 50 + y percent.
beforeEach(() => {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(300, 0, 48, 100));
});
afterEach(() => vi.restoreAllMocks());

const y = (percent: number) => percent - 50;

function setup(props: Partial<SpeedTrackProps> = {}) {
  const onSlide = vi.fn();
  const onDone = vi.fn();
  function Held() {
    const [now, setNow] = useState(props.now ?? 100);
    const [range, setRange] = useState(props.range ?? null);
    return (
      <SpeedTrack
        steps="fine"
        bpm={120}
        turned
        now={now}
        range={range}
        onSlide={(which, p) => {
          onSlide(which, p);
          if (which === 'speed') setNow(p);
          else setRange((r) => r && { ...r, [which]: p });
        }}
        onDone={onDone}
        onCancel={vi.fn()}
      />
    );
  }
  const view = render(<Held />);
  return { track: view.container.querySelector('.speed-track') as HTMLElement, onSlide, onDone };
}

function point(el: Element, type: 'down' | 'move' | 'up', clientY: number, clientX = 320, kind = 'touch') {
  const event = new MouseEvent(`pointer${type}`, { bubbles: true, cancelable: true, clientX, clientY, button: 0 });
  Object.defineProperties(event, { pointerId: { value: 1 }, pointerType: { value: kind } });
  fireEvent(el, event);
}

describe('turned SpeedTrack', () => {
  it('drags the handle down the screen', () => {
    const t = setup({ now: 100 });
    point(t.track, 'down', y(100));
    point(t.track, 'move', y(75));
    point(t.track, 'up', y(75));
    expect(t.onDone.mock.calls).toEqual([['speed', 75]]);
  });

  it('moves either bracket', () => {
    const t = setup({ now: 70, range: { start: 60, target: 100 } });
    point(t.track, 'down', y(60));
    point(t.track, 'move', y(70));
    point(t.track, 'up', y(70));
    point(t.track, 'down', y(100));
    point(t.track, 'move', y(130));
    point(t.track, 'up', y(130));
    expect(t.onDone.mock.calls).toEqual([
      ['start', 70],
      ['target', 130],
    ]);
  });

  it.each([95, 105])('takes a tap on the 100 mark and on its number with the handle at %i', (now) => {
    // A line 300 px long, as on a phone: the finger at y stands on 50 + y / 3 percent.
    vi.mocked(Element.prototype.getBoundingClientRect).mockReturnValue(new DOMRect(300, 0, 48, 300));
    for (const number of [false, true]) {
      const t = setup({ now });
      const on = number ? screen.getAllByText('100').at(-1)! : t.track;
      // The number lies beside the line, which is left of it on the screen.
      point(on, 'down', 150, number ? 290 : 320);
      point(on, 'up', 150, number ? 290 : 320);
      expect(t.onDone.mock.calls).toEqual([['speed', 100]]);
    }
  });

  it('ignores a shake along the line, but not the line’s own direction for it', () => {
    const t = setup({ now: 83 });
    point(t.track, 'down', y(83));
    point(t.track, 'move', y(83) + 2, 340);
    point(t.track, 'up', y(83) + 2, 340);
    expect(t.onSlide).not.toHaveBeenCalled();
    expect(t.onDone).not.toHaveBeenCalled();
  });

  it('slides beside the handle along the line, and leaves a finger going across to scroll', () => {
    const t = setup({ now: 60 });
    point(t.track, 'down', y(120), 320);
    point(t.track, 'move', y(120) + 3, 360);
    point(t.track, 'up', y(120) + 3, 360);
    expect(t.onSlide).not.toHaveBeenCalled();
    expect(t.onDone).not.toHaveBeenCalled();
    point(t.track, 'down', y(120));
    point(t.track, 'move', y(140));
    expect(t.onSlide).toHaveBeenLastCalledWith('speed', 140);
  });

  it('slides at once under a mouse', () => {
    const t = setup({ now: 60 });
    point(t.track, 'down', y(120), 320, 'mouse');
    expect(t.onSlide).toHaveBeenLastCalledWith('speed', 120);
  });
});
