import { act, fireEvent, render, screen } from '@testing-library/react';
import { DEFAULT_SETTINGS, normalizeSettings, type MetronomeSettings } from '@tempodojo/core-metronome';
import { ClickStaff } from './ClickStaff';

let report: (width: number, height: number) => void = () => undefined;
const resize = (width: number, height: number) => act(() => report(width, height));

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(cb: (entries: unknown[]) => void) {
        report = (width, height) => cb([{ contentRect: { width, height } }]);
      }
      observe = () => undefined;
      disconnect = () => undefined;
    },
  );
});
afterEach(() => vi.unstubAllGlobals());

const quarters = (beatsPerBar: number, subdivision: MetronomeSettings['subdivision']) =>
  normalizeSettings({ ...DEFAULT_SETTINGS, meter: { beatsPerBar, denominator: 4, beatUnit: 'quarter' }, subdivision });

const setup = (settings = quarters(8, 5)) => {
  const onCycle = vi.fn();
  const staff = (s: MetronomeSettings, livePulse: number | null = null) => (
    <ClickStaff settings={s} livePulse={livePulse} onCycle={onCycle} />
  );
  const r = render(staff(settings));
  return {
    onCycle,
    container: r.container,
    show: (s: MetronomeSettings, livePulse: number | null = null) => r.rerender(staff(s, livePulse)),
  };
};

const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const noteButtons = () => screen.queryAllByRole('button', { name: /, note \d/ });
const openBeats = () => screen.queryAllByRole('button', { expanded: true }).map((b) => b.getAttribute('aria-label'));

describe('ClickStaff: opening a beat', () => {
  it('opens a beat, sets a note, and closes it', () => {
    const { onCycle } = setup();
    resize(372, 204);
    expect(noteButtons()).toHaveLength(0);
    press('Beat 3');
    expect(noteButtons()).toHaveLength(5);
    expect(openBeats()).toEqual(['Beat 3']);
    press('Beat 3, note 2: ghost');
    expect(onCycle).toHaveBeenCalledWith(2, 1);
    press('Beat 3');
    expect(noteButtons()).toHaveLength(0);
  });

  it('opens another beat instead', () => {
    setup();
    resize(372, 204);
    press('Beat 3');
    press('Beat 5');
    expect(openBeats()).toEqual(['Beat 5']);
    expect(noteButtons()).toHaveLength(5);
  });

  it('taps notes directly when they are wide enough', () => {
    setup(quarters(4, 4));
    resize(353, 228);
    expect(noteButtons()).toHaveLength(16);
  });

  it('stays open when the staff grows taller, and is still opened by beat after closing', () => {
    setup(quarters(4, 4));
    resize(324, 135);
    press('Beat 1');
    resize(324, 264);
    expect(openBeats()).toEqual(['Beat 1']);
    press('Beat 1');
    resize(324, 135);
    expect(noteButtons()).toHaveLength(0);
  });

  it('closes on rotation', () => {
    setup(quarters(4, 4));
    resize(324, 135);
    press('Beat 1');
    resize(780, 84);
    expect(noteButtons()).toHaveLength(0);
    expect(openBeats()).toEqual([]);
  });

  it('closes when a shorter bar arrives', () => {
    const { show } = setup();
    resize(372, 204);
    press('Beat 8');
    show(quarters(4, 5));
    expect(openBeats()).toEqual([]);
    expect(noteButtons()).toHaveLength(0);
  });

  it('stays open while its own notes change', () => {
    const { show } = setup();
    resize(372, 204);
    press('Beat 3');
    show(normalizeSettings({ ...quarters(8, 5), subdivisionLevel: 'normal' }));
    expect(openBeats()).toEqual(['Beat 3']);
    expect(screen.getByRole('button', { name: 'Beat 3, note 2: normal' })).toBeTruthy();
  });

  it('lights the open beat in both places', () => {
    const { show, container } = setup();
    resize(372, 204);
    press('Beat 3');
    show(quarters(8, 5), 2);
    expect(container.querySelectorAll('.staff-live')).toHaveLength(2);
    show(quarters(8, 5), 3);
    expect(container.querySelectorAll('.staff-live')).toHaveLength(1);
  });
});
