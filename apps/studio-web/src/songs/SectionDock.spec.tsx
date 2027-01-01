import {
  act,
  createEvent,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import type { ComponentProps } from 'react';
import { dockLayout, dockRow } from './section-dock';
import { SectionDock } from './SectionDock';

const rows = [
  'Intro',
  'Verse 1',
  'Chorus',
  'Verse 2',
  'Solo',
  'Bridge',
  'Outro',
].map((title, i) => ({
  id: `s${i}`,
  title,
  start: i * 30,
  end: (i + 1) * 30,
  own: false,
}));

const layout = () => dockLayout(375, 0, 0, rows.length);
const yOfRow = (i: number) => dockRow(layout(), i, 0, 0).y;

let calm = false;

beforeEach(() => {
  calm = false;
  vi.useFakeTimers();
  vi.stubGlobal('innerWidth', 667);
  vi.stubGlobal('innerHeight', 375);
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: calm && query.includes('reduce'),
  }));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

type Props = ComponentProps<typeof SectionDock>;

function setup(patch: Partial<Props> = {}) {
  const props: Props = {
    rows,
    now: rows[1],
    turned: false,
    onOpen: vi.fn(),
    onPick: vi.fn(),
    onChoose: vi.fn(),
    onList: vi.fn(),
    ...patch,
  };
  const view = render(<SectionDock {...props} />);
  return {
    ...view,
    props,
    redraw: (more: Partial<Props>) =>
      view.rerender(<SectionDock {...props} {...more} />),
  };
}

const name = () => screen.getByRole('button', { name: 'All sections' });
const dock = () => document.querySelector<HTMLElement>('.fill-dock');
const names = () => [
  ...document.querySelectorAll<HTMLElement>('.fill-dock-row'),
];

/** jsdom has no PointerEvent, so a mouse event carries the pointer's fields. */
function pointer(type: string, x: number, y: number, pointerId = 1) {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: x,
    clientY: y,
  });
  Object.defineProperty(event, 'pointerId', { value: pointerId });
  fireEvent(name(), event);
}

const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

/** Press the name and keep still until the names are out. */
function hold() {
  pointer('pointerdown', 40, 187);
  wait(300);
}

describe('SectionDock', () => {
  it('shows the current section on the name button, collapsed', () => {
    const { redraw } = setup();
    expect(name().textContent).toBe('Verse 1');
    expect(name().className).toContain('fill-now');
    expect(name().getAttribute('aria-expanded')).toBe('false');
    redraw({ listOpen: true });
    expect(name().getAttribute('aria-expanded')).toBe('true');
    expect(dock()).toBeNull();
  });

  it('opens nothing after 299 ms, and everything at 300', () => {
    const { props } = setup();
    pointer('pointerdown', 40, 187);
    wait(299);
    expect(dock()).toBeNull();
    expect(props.onOpen).not.toHaveBeenCalled();
    wait(1);
    expect(dock()?.getAttribute('aria-hidden')).toBe('true');
    expect(names().map((row) => row.firstChild?.textContent)).toEqual(
      rows.map((r) => r.title),
    );
    expect(names()[1].dataset.now).toBe('true');
    expect(props.onOpen).toHaveBeenLastCalledWith(true);
    expect(props.onPick).toHaveBeenLastCalledWith(rows[1]);
  });

  it('opens nothing when the finger moves first, and no list either', () => {
    const { props } = setup();
    pointer('pointerdown', 40, 187);
    pointer('pointermove', 40, 196);
    wait(400);
    pointer('pointerup', 40, 196);
    fireEvent.click(name(), { detail: 1 });
    expect(dock()).toBeNull();
    expect(props.onList).not.toHaveBeenCalled();
    expect(props.onChoose).not.toHaveBeenCalled();
  });

  it('forgives a move of less than 8 px', () => {
    setup();
    pointer('pointerdown', 40, 187);
    pointer('pointermove', 45, 190);
    wait(300);
    expect(dock()).not.toBeNull();
  });

  it('lights the name at the finger and chooses it once on letting go', () => {
    const { props } = setup();
    hold();
    pointer('pointermove', 80, yOfRow(4));
    expect(props.onPick).toHaveBeenLastCalledWith(rows[4]);
    expect(names()[4].dataset.on).toBe('true');
    expect(names().filter((row) => row.dataset.on)).toHaveLength(1);
    pointer('pointerup', 80, yOfRow(4));
    pointer('pointerup', 80, yOfRow(4));
    fireEvent.click(name(), { detail: 1 });
    expect(props.onChoose).toHaveBeenCalledTimes(1);
    expect(props.onChoose).toHaveBeenCalledWith(rows[4]);
    expect(props.onList).not.toHaveBeenCalled();
    wait(1000);
    expect(dock()).toBeNull();
    expect(props.onOpen).toHaveBeenLastCalledWith(false);
    expect(props.onPick).toHaveBeenLastCalledWith(null);
  });

  it('chooses nothing when let go without having moved', () => {
    const { props } = setup();
    hold();
    pointer('pointerup', 40, 187);
    wait(1000);
    expect(props.onChoose).not.toHaveBeenCalled();
    expect(dock()).toBeNull();
  });

  it('chooses nothing 150 px away, and goes on after sliding back', () => {
    const { props } = setup();
    hold();
    pointer('pointermove', 80, yOfRow(4));
    pointer('pointermove', 191, yOfRow(4));
    expect(dock()?.dataset.off).toBe('true');
    expect(screen.getByText('Let go: nothing changes')).toBeTruthy();
    expect(props.onPick).toHaveBeenLastCalledWith(null);
    pointer('pointermove', 80, yOfRow(5));
    expect(dock()?.dataset.off).toBeUndefined();
    expect(props.onPick).toHaveBeenLastCalledWith(rows[5]);
    pointer('pointermove', 191, yOfRow(5));
    pointer('pointerup', 191, yOfRow(5));
    wait(1000);
    expect(props.onChoose).not.toHaveBeenCalled();
  });

  it.each([
    ['pointer cancel', () => pointer('pointercancel', 80, yOfRow(4))],
    ['Escape', () => fireEvent.keyDown(window, { key: 'Escape' })],
  ])('chooses nothing on %s', (_how, leave) => {
    const { props } = setup();
    hold();
    pointer('pointermove', 80, yOfRow(4));
    leave();
    pointer('pointerup', 80, yOfRow(4));
    wait(1000);
    expect(props.onChoose).not.toHaveBeenCalled();
    expect(dock()).toBeNull();
  });

  it('keeps Escape from fullscreen only while the names are out', () => {
    setup();
    const before = createEvent.keyDown(window, { key: 'Escape' });
    fireEvent(window, before);
    expect(before.defaultPrevented).toBe(false);
    hold();
    const during = createEvent.keyDown(window, { key: 'Escape' });
    fireEvent(window, during);
    expect(during.defaultPrevented).toBe(true);
  });

  it('chooses nothing when the phone is turned', () => {
    const { props, redraw } = setup();
    hold();
    pointer('pointermove', 80, yOfRow(4));
    redraw({ turned: true });
    pointer('pointerup', 80, yOfRow(4));
    wait(1000);
    expect(props.onChoose).not.toHaveBeenCalled();
    expect(dock()).toBeNull();
  });

  it('reads the finger along the turned picture', () => {
    vi.stubGlobal('innerWidth', 375);
    vi.stubGlobal('innerHeight', 667);
    const { props } = setup({ turned: true });
    // Turned, the picture's x runs down the glass and its y from the right edge to the left.
    pointer('pointerdown', 375 - 187, 40);
    wait(300);
    pointer('pointermove', 375 - yOfRow(5), 80);
    expect(props.onPick).toHaveBeenLastCalledWith(rows[5]);
  });

  it('opens the list once on a short tap', () => {
    const { props } = setup();
    pointer('pointerdown', 40, 187);
    wait(100);
    pointer('pointerup', 40, 187);
    fireEvent.click(name(), { detail: 1 });
    wait(1000);
    expect(props.onList).toHaveBeenCalledTimes(1);
    expect(props.onList).toHaveBeenCalledWith(false);
    expect(dock()).toBeNull();
  });

  it.each(['Enter', ' '])('opens the list by the key "%s"', (key) => {
    const { props } = setup();
    const event = createEvent.keyDown(name(), { key });
    fireEvent(name(), event);
    expect(event.defaultPrevented).toBe(true);
    expect(props.onList).toHaveBeenCalledTimes(1);
    expect(props.onList).toHaveBeenCalledWith(true);
  });

  it('unfolds in steps, and without them under reduced motion', () => {
    setup();
    hold();
    wait(16);
    expect(Number(names()[1].style.opacity)).toBeGreaterThan(0);
    expect(Number(names()[1].style.opacity)).toBeLessThan(0.9);
    pointer('pointerup', 40, 187);
    wait(1000);

    calm = true;
    hold();
    wait(16);
    expect(names()[1].style.opacity).toBe('1');
    expect(names()[1].style.transform).toContain('scale(1.0000)');
    pointer('pointermove', 80, yOfRow(4) + 3);
    wait(16);
    expect(names()[4].style.transform).toContain(
      `${yOfRow(4).toFixed(2)}px, 0) scale(1.0000)`,
    );
    pointer('pointerup', 80, yOfRow(4));
    wait(16);
    expect(dock()).toBeNull();
  });

  it('stops its loop after closing', () => {
    setup();
    hold();
    pointer('pointerup', 40, 187);
    wait(1000);
    const frames = vi.spyOn(window, 'requestAnimationFrame');
    wait(1000);
    expect(frames).not.toHaveBeenCalled();
  });

  it('stops its loop and its timer on unmount', () => {
    const { unmount, props } = setup();
    hold();
    unmount();
    const frames = vi.spyOn(window, 'requestAnimationFrame');
    wait(1000);
    expect(frames).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    expect(props.onChoose).not.toHaveBeenCalled();
  });

  it('opens nothing after unmount during the hold', () => {
    const { unmount, props } = setup();
    pointer('pointerdown', 40, 187);
    unmount();
    wait(1000);
    expect(props.onOpen).not.toHaveBeenCalledWith(true);
  });
});

it('opens the names out of where the name stands, also off the middle', () => {
  setup();
  const label = name().querySelector('span')!;
  vi.spyOn(label, 'getBoundingClientRect').mockReturnValue({ left: 40, right: 140, top: 140, bottom: 160, width: 100, height: 20 } as DOMRect);
  hold();
  wait(16);
  // The first picture: every name is still close to the name button, at 150.
  for (const el of names()) {
    const y = Number(/translate3d\([^,]+, ([-\d.]+)px/.exec(el.style.transform)?.[1]);
    expect(Math.abs(y - 150)).toBeLessThan(55);
  }
});
