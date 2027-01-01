import { act, cleanup, render } from '@testing-library/react';
import { FillBar, type YoutubeTaps } from './FillBar';

const dim = () => document.querySelector('.fill-left')?.getAttribute('data-dimmed') ?? null;
const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function setup({ playing = false, played = false } = {}) {
  const tapRef: { current: YoutubeTaps | null } = { current: null };
  const ui = (p: boolean, was: boolean) => (
    <FillBar
      touch="youtube"
      tapRef={tapRef}
      playing={p}
      played={was}
      onToggle={vi.fn()}
      loopOn={false}
      onLoop={vi.fn()}
      onExit={vi.fn()}
      onSettings={vi.fn()}
    />
  );
  const view = render(ui(playing, played));
  const tap = () => act(() => tapRef.current?.tap());
  const set = (p: boolean) => view.rerender(ui(p, true));
  return { tap, set };
}

it('shows and does not hide while the video has never played', () => {
  const { tap } = setup();
  tap();
  wait(1000);
  expect(dim()).toBeNull();
});

it('hides 250 ms after a tap, and shows at once', () => {
  const { tap } = setup({ played: true });
  wait(1000);
  tap();
  wait(249);
  expect(dim()).toBeNull();
  wait(1);
  expect(dim()).toBe('true');
  wait(1000);
  tap();
  expect(dim()).toBeNull();
});

it.each([
  ['pause', true, false],
  ['play', false, true],
])('does not blink when a %s follows the tap', (_, from, to) => {
  const { tap, set } = setup({ playing: from, played: true });
  wait(1000);
  tap();
  wait(140);
  set(to);
  wait(1000);
  expect(dim()).toBeNull();
});

it('drops the hiding when a second tap comes', () => {
  const { tap } = setup({ played: true });
  wait(1000);
  tap();
  wait(150);
  tap();
  wait(1000);
  expect(dim()).toBeNull();
});
