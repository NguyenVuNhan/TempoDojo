import { act, fireEvent, render, screen } from '@testing-library/react';
import { LoopTrack } from './LoopTrack';

const setupTurned = () => {
  const onSeek = vi.fn();
  const onPreview = vi.fn();
  const onChange = vi.fn();
  const onMark = vi.fn();
  render(
    <LoopTrack
      length={100}
      a={20}
      b={60}
      loopOn
      position={30}
      turned
      step={1}
      minGap={1}
      marks={[]}
      describe={(_, value) => String(value)}
      onSeek={onSeek}
      onPreview={onPreview}
      onChange={onChange}
      onMark={onMark}
    />,
  );
  const rail = screen.getByRole('slider', { name: 'Position' }).parentElement!;
  vi.spyOn(rail, 'getBoundingClientRect').mockReturnValue(new DOMRect(160, 40, 48, 200));
  return { rail, onSeek, onPreview, onChange, onMark };
};

describe('turned LoopTrack', () => {
  it('seeks from clientY when tapped', () => {
    const { rail, onSeek } = setupTurned();
    fireEvent.pointerDown(rail, { pointerId: 1, clientX: 180, clientY: 60 });
    fireEvent.pointerUp(rail, { pointerId: 1, clientX: 180, clientY: 60 });
    expect(onSeek).toHaveBeenCalledWith(10);
  });

  it('measures scrub slop and position along clientY', () => {
    const { rail, onSeek, onPreview } = setupTurned();
    fireEvent.pointerDown(rail, { pointerId: 1, clientX: 180, clientY: 60 });
    fireEvent.pointerMove(rail, { pointerId: 1, clientX: 190, clientY: 63 });
    expect(onPreview).not.toHaveBeenCalled();
    fireEvent.pointerMove(rail, { pointerId: 1, clientX: 180, clientY: 90 });
    expect(onPreview).toHaveBeenLastCalledWith(25);
    expect(rail.parentElement!.dataset.scrubbing).toBe('true');
    fireEvent.pointerUp(rail, { pointerId: 1, clientX: 180, clientY: 100 });
    expect(rail.parentElement!.dataset.scrubbing).toBe('false');
    expect(onPreview).toHaveBeenLastCalledWith(null);
    expect(onSeek).toHaveBeenCalledWith(30);
  });

  it('drags A by clientY and preserves the grab offset', () => {
    const { onChange, onMark, onPreview } = setupTurned();
    const bracket = screen.getByRole('slider', { name: 'Loop start A' });
    fireEvent.pointerDown(bracket, { pointerId: 1, clientX: 180, clientY: 70 });
    fireEvent.pointerMove(bracket, { pointerId: 1, clientX: 190, clientY: 73 });
    expect(onPreview).not.toHaveBeenCalled();
    fireEvent.pointerMove(bracket, { pointerId: 1, clientX: 180, clientY: 90 });
    expect(onPreview).toHaveBeenLastCalledWith(30);
    fireEvent.pointerUp(bracket, { pointerId: 1, clientX: 180, clientY: 90 });
    expect(onChange).toHaveBeenCalledWith(30, 60);
    expect(onMark).not.toHaveBeenCalled();
  });

  it('keeps measuring from where the rail lay when something moves it during the drag', () => {
    const { rail, onChange, onSeek } = setupTurned();
    const bracket = screen.getByRole('slider', { name: 'Loop end B' });
    fireEvent.pointerDown(bracket, { pointerId: 1, clientX: 180, clientY: 160 });
    vi.mocked(rail.getBoundingClientRect).mockReturnValue(new DOMRect(160, 140, 48, 100));
    fireEvent.pointerMove(bracket, { pointerId: 1, clientX: 180, clientY: 180 });
    fireEvent.pointerUp(bracket, { pointerId: 1, clientX: 180, clientY: 180 });
    expect(onChange).toHaveBeenCalledWith(20, 70);
    // The next touch measures anew.
    fireEvent.pointerDown(rail, { pointerId: 2, clientX: 180, clientY: 150 });
    fireEvent.pointerUp(rail, { pointerId: 2, clientX: 180, clientY: 150 });
    expect(onSeek).toHaveBeenCalledWith(10);
  });

  it('moves a held loop along clientY', () => {
    vi.useFakeTimers();
    try {
      const { rail, onChange, onSeek } = setupTurned();
      fireEvent.pointerDown(rail, { pointerId: 1, clientX: 180, clientY: 120 });
      act(() => vi.advanceTimersByTime(300));
      fireEvent.pointerMove(rail, { pointerId: 1, clientX: 180, clientY: 140 });
      fireEvent.pointerUp(rail, { pointerId: 1, clientX: 180, clientY: 140 });
      expect(onChange).toHaveBeenCalledWith(30, 70);
      expect(onSeek).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});
