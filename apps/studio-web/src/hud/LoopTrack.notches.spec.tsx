import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render } from '@testing-library/react';
import { LoopTrack } from './LoopTrack';

const loopCss = readFileSync(resolve(import.meta.dirname, 'loop-track.css'), 'utf8');

describe('LoopTrack thin-line chapter notches', () => {
  it('draws decorative 2 px black notches on the thin line for interior marks and leaves GP variant unchanged', () => {
    const { container, rerender } = render(
      <LoopTrack
        length={100}
        a={20}
        b={80}
        loopOn
        position={35}
        ends={{ now: '0:35', total: '1:40' }}
        step={0.5}
        minGap={1}
        marks={[0, 25, 50, 75, 100]}
        describe={(_, v) => String(v)}
        onChange={vi.fn()}
      />,
    );

    const notches = [...container.querySelectorAll('.loop-line-notch')] as HTMLElement[];
    expect(notches.map((el) => el.style.left)).toEqual(['25%', '50%', '75%']);
    expect(notches.every((el) => el.getAttribute('aria-hidden') === 'true')).toBe(true);
    // Painted after loop-line-range so the notch cuts through played and loop fills too.
    const range = container.querySelector('.loop-line-range');
    expect(range).not.toBeNull();
    expect(range && range.compareDocumentPosition(notches[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    expect(loopCss).toMatch(/\.loop-line-notch\s*\{[^}]*width:\s*2px;[^}]*background:\s*var\(--bg\);[^}]*pointer-events:\s*none;/s);

    // Guitar Pro variant (no ends) keeps .loop-mark and renders no thin-line notches.
    rerender(
      <LoopTrack
        length={100}
        a={20}
        b={80}
        loopOn
        position={35}
        step={1}
        minGap={1}
        marks={[25, 50]}
        describe={(_, v) => String(v)}
        onChange={vi.fn()}
      />,
    );
    expect(container.querySelectorAll('.loop-line-notch')).toHaveLength(0);
    expect(container.querySelectorAll('.loop-mark')).toHaveLength(2);
  });
});
