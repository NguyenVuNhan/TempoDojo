import { act, render } from '@testing-library/react';
import { DEFAULT_SETTINGS, normalizeSettings, type MetronomeSettings } from '@tempodojo/core-metronome';
import { ClickStaff } from './ClickStaff';

const view = (patch: Partial<MetronomeSettings> = {}, livePulse: number | null = null) =>
  render(<ClickStaff settings={normalizeSettings({ ...DEFAULT_SETTINGS, ...patch })} livePulse={livePulse} onCycle={() => undefined} />).container;

describe('ClickStaff', () => {
  it('draws every click of 8/4 in quintuplets, numbered per beat', () => {
    const c = view({ meter: { beatsPerBar: 8, denominator: 4, beatUnit: 'quarter' }, subdivision: 5 });
    expect(c.querySelectorAll('[data-note]')).toHaveLength(40);
    expect([...c.querySelectorAll('.staff-tuplet')].map((t) => t.textContent)).toEqual(Array(8).fill('5'));
    expect(c.querySelectorAll('[data-accent]')).toHaveLength(1);
  });

  it('shows ghosts in brackets and silent beats as rests', () => {
    const c = view({ accents: ['accent', 'ghost', 'mute', 'normal'] });
    expect(c.querySelectorAll('[data-paren]')).toHaveLength(2);
    expect(c.querySelectorAll('[data-rest]')).toHaveLength(1);
    expect(c.querySelectorAll('[data-note]')).toHaveLength(3);
  });

  it('draws ghosts and rests between beats as it does on them', () => {
    expect(view({ subdivision: 2 }).querySelectorAll('[data-paren]')).toHaveLength(8);
    expect(view({ subdivision: 2, subdivisionLevel: 'mute' }).querySelectorAll('[data-rest]')).toHaveLength(4);
  });

  it('keeps its size when the last accent goes', () => {
    let measure = () => undefined as void;
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(cb: (e: unknown[]) => void) {
          measure = () => cb([{ contentRect: { width: 353, height: 228 } }]);
        }
        observe() {
          /* measured by hand */
        }
        disconnect() {
          /* nothing to stop */
        }
      },
    );
    const box = (accents: MetronomeSettings['accents']) => {
      const c = view({ subdivision: 4, accents });
      act(() => measure());
      const svg = c.querySelector('svg')!;
      return [svg.getAttribute('viewBox'), svg.parentElement!.style.width];
    };
    expect(box(['normal', 'normal', 'normal', 'normal'])).toEqual(box(['accent', 'normal', 'normal', 'normal']));
    vi.unstubAllGlobals();
  });

  it('lights only the beat being played', () => {
    const lit = view({}, 2).querySelectorAll('[data-beat]');
    expect([...lit].map((b) => b.classList.contains('staff-slot-live'))).toEqual([false, false, true, false]);
    expect(view().querySelector('.staff-live')).toBeNull();
  });
});
