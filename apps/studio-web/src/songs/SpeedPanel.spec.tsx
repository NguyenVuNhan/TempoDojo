import { fireEvent, render, screen } from '@testing-library/react';
import type { LoopTrainer } from '@tempodojo/core-songlab';

import { SpeedPanel, type SpeedPanelProps } from './SpeedPanel';

beforeEach(() => {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
    left: 0,
    width: 100,
  } as DOMRect);
});
afterEach(() => vi.restoreAllMocks());

const x = (percent: number) => percent - 50;
const trainer: LoopTrainer = {
  startPercent: 60,
  targetPercent: 100,
  stepPercent: 5,
  everyPasses: 2,
};

function setup(over: Partial<SpeedPanelProps> = {}) {
  const props: SpeedPanelProps = {
    steps: 'fine',
    now: 85,
    bpm: 120,
    ready: true,
    quick: vi.fn(() => [60, 70, 85, 90]),
    trainer: null,
    running: false,
    pass: 0,
    onSlide: vi.fn(),
    onSpeed: vi.fn(),
    onCancel: vi.fn(),
    onTrainer: vi.fn(),
    ...over,
  };
  const view = render(<SpeedPanel {...props} />);
  const again = (more: Partial<SpeedPanelProps>) => view.rerender(<SpeedPanel {...props} {...more} />);
  return { ...view, props, again };
}

function point(el: Element, type: 'down' | 'move' | 'up', clientX: number) {
  const event = new MouseEvent(`pointer${type}`, {
    bubbles: true,
    cancelable: true,
    clientX,
    button: 0,
  });
  Object.defineProperties(event, {
    pointerId: { value: 1 },
    pointerType: { value: 'touch' },
  });
  fireEvent(el, event);
}

const button = (name: string) => screen.getByRole('button', { name });
const quickButtons = () => [...screen.getByRole('group', { name: 'Quick speeds' }).querySelectorAll('button')];

describe('SpeedPanel', () => {
  it('shows the speed and the BPM, or the speed alone', () => {
    const t = setup();
    expect(screen.getByRole('status').textContent).toBe('85 %');
    expect(screen.queryByText('102 BPM')).not.toBeNull();
    t.again({ bpm: null, now: 200 });
    expect(screen.getByRole('status').textContent).toBe('200 %');
    expect(screen.queryByText(/BPM/)).toBeNull();
  });

  it.each([
    ['fine', 1, 84, 86],
    ['five', 5, 80, 90],
    ['listed', 25, 75, 100],
  ] as const)('%s: the pads go by %i', (steps, size, down, up) => {
    const t = setup({ steps });
    fireEvent.click(button(`Slower by ${size} %`));
    expect(t.props.onSpeed).toHaveBeenLastCalledWith(down);
    fireEvent.click(button(`Faster by ${size} %`));
    expect(t.props.onSpeed).toHaveBeenLastCalledWith(up);
  });

  it('switches a pad off at its end without losing the focus', () => {
    const t = setup({ now: 150 });
    const up = button('Faster by 1 %');
    up.focus();
    expect(up.getAttribute('aria-disabled')).toBe('true');
    expect((up as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(up);
    expect(t.props.onSpeed).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(up);
    expect(button('Slower by 1 %').getAttribute('aria-disabled')).toBe('false');
  });

  it('brings an old speed inside the track with the first change', () => {
    const t = setup({ now: 200 });
    fireEvent.click(button('Slower by 1 %'));
    expect(t.props.onSpeed).toHaveBeenLastCalledWith(150);
  });

  it('chooses the four once and keeps them in place, lighting the one playing', () => {
    const quick = vi.fn(() => [60, 70, 85, 90]);
    const t = setup({ quick });
    expect(quickButtons().map((b) => b.textContent)).toEqual(['60 %', '70 %', '85 %', '90 %']);
    expect(quickButtons().map((b) => b.getAttribute('aria-pressed'))).toEqual(['false', 'false', 'true', 'false']);
    const other = vi.fn(() => [50, 55, 65, 75]);
    t.again({ quick: other, now: 70 });
    expect(quickButtons().map((b) => b.textContent)).toEqual(['60 %', '70 %', '85 %', '90 %']);
    expect(quickButtons().map((b) => b.getAttribute('aria-pressed'))).toEqual(['false', 'true', 'false', 'false']);
    expect(quick.mock.calls.length).toBe(1);
    expect(other).not.toHaveBeenCalled();
    fireEvent.click(button('60 %'));
    expect(t.props.onSpeed).toHaveBeenLastCalledWith(60);
  });

  it('switches everything off until the song is ready', () => {
    const t = setup({ ready: false });
    fireEvent.click(button('60 %'));
    fireEvent.click(button('Faster by 1 %'));
    expect(t.props.onSpeed).not.toHaveBeenCalled();
    expect(button('60 %').getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByRole('slider').getAttribute('aria-disabled')).toBe('true');
  });

  it('passes sliding on, and the speed on letting go', () => {
    const t = setup();
    const track = t.container.querySelector('.speed-track') as HTMLElement;
    point(track, 'down', x(85));
    point(track, 'move', x(120));
    expect(t.props.onSlide).toHaveBeenLastCalledWith(120);
    expect(t.props.onSpeed).not.toHaveBeenCalled();
    point(track, 'up', x(120));
    expect(t.props.onSpeed).toHaveBeenLastCalledWith(120);
    expect(t.props.onTrainer).not.toHaveBeenCalled();
  });

  it('shows the hint and what belongs between the buttons and the trainer', () => {
    setup({
      hint: 'YouTube only plays this video at the marked speeds here.',
      children: <button>Tap tempo</button>,
    });
    const hint = screen.getByText('YouTube only plays this video at the marked speeds here.');
    const tap = button('Tap tempo');
    const check = screen.getByRole('checkbox', { name: 'Loop trainer' });
    const follows = Node.DOCUMENT_POSITION_FOLLOWING;
    expect(hint.compareDocumentPosition(tap) & follows).toBeTruthy();
    expect(tap.compareDocumentPosition(check) & follows).toBeTruthy();
  });

  it.each([
    ['fine', trainer],
    ['five', trainer],
    ['listed', { startPercent: 50, targetPercent: 100, stepPercent: 25, everyPasses: 2 }],
  ] as const)('%s: ticking the trainer starts one the player can play', (steps, first) => {
    const t = setup({ steps });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Loop trainer' }));
    expect(t.props.onTrainer).toHaveBeenLastCalledWith(first);
    t.again({ trainer: first });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Loop trainer' }));
    expect(t.props.onTrainer).toHaveBeenLastCalledWith(null);
  });

  it('keeps one handle while the trainer waits for Loop', () => {
    setup({ trainer });
    expect(screen.getByRole('slider', { name: 'Speed' })).not.toBeNull();
    expect(screen.queryByText('Turn on Loop to start the trainer.')).not.toBeNull();
    expect(button('60 %').getAttribute('aria-disabled')).toBe('false');
  });

  it('shows start and target while it runs, with pads and quick speeds off', () => {
    const t = setup({ trainer, running: true, pass: 2, now: 70 });
    expect(screen.queryByRole('button', { name: /Faster/ })).toBeNull();
    expect(screen.getByText('Start').parentElement?.textContent).toBe('60 %Start');
    expect(screen.getByText('Target').parentElement?.textContent).toBe('100 %Target');
    expect(screen.queryByText('Up from 60 % to 100 %, 5 % every 2 passes. Pass 3 now.')).not.toBeNull();
    expect(button('70 %').getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(button('60 %'));
    expect(t.props.onSpeed).not.toHaveBeenCalled();
    t.again({
      trainer: {
        startPercent: 100,
        targetPercent: 80,
        stepPercent: 5,
        everyPasses: 1,
      },
    });
    expect(screen.queryByText('Down from 100 % to 80 %, 5 % every pass. Pass 3 now.')).not.toBeNull();
  });

  it('gives the trainer only the last value of a bracket, on letting go', () => {
    const t = setup({ trainer, running: true, now: 60 });
    const track = t.container.querySelector('.speed-track') as HTMLElement;
    point(track, 'down', x(100));
    point(track, 'move', x(120));
    point(track, 'move', x(130));
    expect(screen.getByText('Target').parentElement?.textContent).toBe('130 %Target');
    expect(t.props.onTrainer).not.toHaveBeenCalled();
    expect(t.props.onSlide).not.toHaveBeenCalled();
    point(track, 'up', x(130));
    expect(vi.mocked(t.props.onTrainer).mock.calls).toEqual([[{ ...trainer, targetPercent: 130 }]]);
    expect(t.props.onSpeed).not.toHaveBeenCalled();
  });

  it('keeps the number fields for step and passes', () => {
    const t = setup({ trainer });
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Step %' }), {
      target: { value: '12' },
    });
    expect(t.props.onTrainer).toHaveBeenLastCalledWith({
      ...trainer,
      stepPercent: 12,
    });
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Every N passes' }), { target: { value: '4' } });
    expect(t.props.onTrainer).toHaveBeenLastCalledWith({
      ...trainer,
      everyPasses: 4,
    });
  });

  it.each([
    ['five', ['5 %', '10 %', '15 %', '20 %', '25 %']],
    ['listed', ['25 %', '50 %']],
  ] as const)('%s: the step is a list', (steps, options) => {
    const t = setup({ steps, trainer: { ...trainer, stepPercent: 25 } });
    const list = screen.getByRole('combobox', { name: 'Step %' });
    expect([...list.querySelectorAll('option')].map((o) => o.textContent)).toEqual(options);
    fireEvent.change(list, { target: { value: options[0].split(' ')[0] } });
    expect(t.props.onTrainer).toHaveBeenLastCalledWith({
      ...trainer,
      stepPercent: Number(options[0].split(' ')[0]),
    });
  });

  it('changes only that field of the stored trainer, not the rounded others', () => {
    const stored = { startPercent: 60, targetPercent: 90, stepPercent: 5, everyPasses: 2 };
    const t = setup({ steps: 'listed', trainer: stored });
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Every N passes' }), { target: { value: '4' } });
    expect(t.props.onTrainer).toHaveBeenLastCalledWith({ ...stored, everyPasses: 4 });
    expect((screen.getByRole('combobox', { name: 'Step %' }) as HTMLSelectElement).value).toBe('25');
  });
  it('chooses four again at once when steps of 5 are refused while it is open', () => {
    const t = setup({ steps: 'five' });
    t.again({ steps: 'listed', quick: () => [50, 75, 125, 150] });
    expect(quickButtons().map((b) => b.textContent)).toEqual(['50 %', '75 %', '125 %', '150 %']);
  });
});
