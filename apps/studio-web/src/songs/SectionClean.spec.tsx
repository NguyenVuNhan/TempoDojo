import { fireEvent, render, screen } from '@testing-library/react';
import type { LoopRange, Section } from '@tempodojo/core-songlab';
import { SectionClean, sameRange } from './SectionClean';

const intro: Section = {
  id: 's0',
  name: 'Intro',
  range: { kind: 'bars', startBar: 1, endBar: 4 },
  bestCleanPercent: 90,
  exerciseId: null,
  fromFile: true,
};

const fill: Section = {
  id: 's1',
  name: 'Fill into chorus',
  range: { kind: 'bars', startBar: 16, endBar: 16 },
  bestCleanPercent: null,
  exerciseId: null,
  fromFile: false,
};

const chorus: Section = {
  id: 's2',
  name: 'Chorus',
  range: { kind: 'time', startSec: 10.0, endSec: 20.0 },
  bestCleanPercent: null,
  exerciseId: null,
  fromFile: false,
};

describe('SectionClean', () => {
  it('renders nothing without a loop or for an unsaved range', () => {
    const onChange = vi.fn();
    const { container, rerender } = render(
      <SectionClean sections={[intro, fill]} range={null} percent={85} onChange={onChange} />,
    );
    expect(container.firstChild).toBeNull();

    rerender(
      <SectionClean
        sections={[intro, fill]}
        range={{ kind: 'bars', startBar: 5, endBar: 8 }}
        percent={85}
        onChange={onChange}
      />,
    );
    expect(container.firstChild).toBeNull();
  });

  it('shows the matching section name and best clean percent', () => {
    const { rerender } = render(
      <SectionClean sections={[intro, fill]} range={fill.range} percent={85} onChange={vi.fn()} />,
    );
    expect(screen.getByText('Fill into chorus')).toBeTruthy();
    expect(screen.getByText('No clean pass yet')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Clean at 85 %' })).toBeTruthy();

    rerender(
      <SectionClean sections={[intro, fill]} range={intro.range} percent={95} onChange={vi.fn()} />,
    );
    expect(screen.getByText('Intro')).toBeTruthy();
    expect(screen.getByText('Best 90 %')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Clean at 95 %' })).toBeTruthy();
  });

  it('records a clean pass and leaves other sections alone', () => {
    const onChange = vi.fn();
    render(
      <SectionClean sections={[intro, fill]} range={fill.range} percent={85} onChange={onChange} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Clean at 85 %' }));
    expect(onChange).toHaveBeenCalledWith([intro, { ...fill, bestCleanPercent: 85 }]);
  });

  it('disables the button when the best is already as fast', () => {
    const { rerender } = render(
      <SectionClean sections={[intro, fill]} range={intro.range} percent={85} onChange={vi.fn()} />,
    );
    expect(screen.getByRole('button', { name: 'Clean at 85 %' }).getAttribute('aria-disabled')).toBe('true');

    rerender(
      <SectionClean sections={[intro, fill]} range={intro.range} percent={90} onChange={vi.fn()} />,
    );
    expect(screen.getByRole('button', { name: 'Clean at 90 %' }).getAttribute('aria-disabled')).toBe('true');

    rerender(
      <SectionClean sections={[intro, fill]} range={intro.range} percent={95} onChange={vi.fn()} />,
    );
    expect(screen.getByRole('button', { name: 'Clean at 95 %' }).getAttribute('aria-disabled')).toBe('false');
  });

  it('matches a time range within 0.05 s', () => {
    const near: LoopRange = { kind: 'time', startSec: 10.04, endSec: 19.96 };
    const far: LoopRange = { kind: 'time', startSec: 10.06, endSec: 20.0 };

    expect(sameRange(chorus.range, near)).toBe(true);
    expect(sameRange(chorus.range, far)).toBe(false);
    expect(sameRange(chorus.range, intro.range)).toBe(false);

    render(
      <SectionClean sections={[intro, chorus]} range={near} percent={80} onChange={vi.fn()} />,
    );
    expect(screen.getByText('Chorus')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Clean at 80 %' })).toBeTruthy();
  });
});
