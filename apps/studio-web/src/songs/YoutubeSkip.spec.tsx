import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { FakeEngine } from '../metronome/test-utils';
import { fakeFactories, memorySongRepos, songRow } from './test-utils';
import { useSongs } from './useSongs';
import { YoutubePlayerScreen } from './YoutubePlayerScreen';

const button = (name: string) => screen.getByRole('button', { name });
const click = (name: string) => fireEvent.click(button(name));
const tick = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
const dim = () => document.querySelector('.fill-left')?.getAttribute('data-dimmed') ?? null;
const looped = () => button('Loop').getAttribute('aria-pressed');
const said = () => document.querySelector('[aria-live="polite"].fill-access')?.textContent;

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

async function setup({ a = 60, b = 100 } = {}) {
  const song = songRow('s', {
    kind: 'youtube',
    youtubeId: 'dQw4w9WgXcQ',
    bpm: 120,
    loop: { kind: 'time', startSec: a, endSec: b },
    sections: [
      {
        id: 'Chorus',
        name: 'Chorus',
        bestCleanPercent: null,
        exerciseId: null,
        fromFile: false,
        range: { kind: 'time', startSec: 120, endSec: 180 },
      },
    ],
  });
  const { repos } = memorySongRepos([song]);
  const { factories, video } = fakeFactories();
  const listeners = new Set<() => void>();
  const player = Object.assign(video, {
    onTap: (cb: () => void) => {
      listeners.add(cb);
      return () => void listeners.delete(cb);
    },
  });
  const engine = new FakeEngine();
  function Practice() {
    const library = useSongs(repos, factories.probeScore);
    if (!library.loaded) return null;
    return (
      <YoutubePlayerScreen
        pollMs={40}
        song={song}
        library={library}
        players={factories}
        engine={engine}
        exercises={[]}
        onBack={vi.fn()}
        onOpenExercise={vi.fn()}
      />
    );
  }
  render(<Practice />);
  await tick(0);
  await tick(100);
  click('Fill screen');
  const tap = () => act(() => listeners.forEach((cb) => cb()));
  /** Playing at `from`, loop on. */
  const playLooping = async (from: number, loop = true) => {
    act(() => void player.play());
    if (loop) click('Loop');
    // The video arrives at A before it is put elsewhere.
    await tick(100);
    player.t = from;
    await tick(700);
    player.seek.mockClear();
  };
  const jumps = async (to: number, after = 100) => {
    player.t = to;
    await tick(after);
  };
  /** Taps 150 ms apart, then 50 ms until YouTube jumps. */
  const taps = async (n = 2) => {
    for (let i = 0; i < n; i++) {
      if (i) await tick(150);
      tap();
    }
    await tick(50);
  };
  return { player, engine, tap, taps, playLooping, jumps };
}

/** YouTube's second jump comes about 600 ms after the last tap, over our own seek. */
const measured = [
  ['past B', 95, 105, 104.7],
  ['before A', 65, 55, 55.1],
] as const;

describe.each([false, true])('YouTube’s double tap against a loop (paused: %s)', (paused) => {
  const start = async (from: number) => {
    const s = await setup();
    await s.playLooping(from);
    if (paused) {
      act(() => void s.player.pause());
      await tick(700);
      s.player.seek.mockClear();
    }
    return s;
  };

  it.each(measured)('ends at A when YouTube jumps twice, %s', async (_, from, first, second) => {
    const { player, taps, jumps } = await start(from);
    await taps();
    await jumps(first, 350);
    await jumps(second, 500);
    expect(player.t).toBe(60);
    expect(looped()).toBe('true');
    const asks = player.seek.mock.calls.length;
    await tick(3000);
    expect(player.seek.mock.calls.length).toBe(asks);
  });

  it('ends at A when the clock never showed A in between', async () => {
    const { player, taps, jumps } = await start(95);
    // YouTube's second jump wins before the clock ever says A.
    player.seek.mockImplementation(() => undefined);
    await taps();
    await jumps(105, 350);
    await jumps(104.7, 200);
    player.seek.mockImplementation((sec: number) => {
      player.t = sec;
    });
    await tick(600);
    expect(player.t).toBe(60);
  });
});

it('asks again while still outside, and stops 2.5 s after the last tap', async () => {
  const { player, taps, playLooping, jumps } = await setup();
  await playLooping(95);
  player.seek.mockImplementation(() => undefined);
  await taps();
  await jumps(105, 2800);
  const asks = player.seek.mock.calls.length;
  expect(asks).toBeGreaterThanOrEqual(2);
  expect(asks).toBeLessThanOrEqual(6);
});

it('notices a skip back of under 6 s, to the start of the song', async () => {
  const { player, taps, playLooping, jumps } = await setup({ a: 5, b: 40 });
  await playLooping(5.2);
  await taps();
  await jumps(0, 1000);
  expect(player.seek).toHaveBeenCalledWith(5);
  expect(player.t).toBe(5);
});

it('does not correct a place chosen on our own bar after two taps', async () => {
  const { player, taps, playLooping } = await setup();
  await playLooping(65);
  await taps();
  click('All sections');
  fireEvent.click(within(screen.getByRole('group', { name: 'Sections' })).getByRole('button', { name: /Chorus/ }));
  await tick(1500);
  expect(player.seek.mock.calls).toEqual([[120]]);
  expect(said()).toBe('Chorus, looping. Choose another section to loop up to it.');
});

it('takes playing past B during taps for the loop’s own business', async () => {
  const { player, taps, playLooping, jumps } = await setup();
  await playLooping(99.5);
  await taps();
  await jumps(100.3, 1000);
  expect(player.seek.mock.calls).toEqual([[60]]);
  expect(said()).toBe('');
});

it.each([
  [2, 'hidden', 'true'],
  [3, 'hidden', 'true'],
  [3, 'shown', null],
  [4, 'shown', null],
] as const)('leaves the controls as they were after %i taps from %s', async (n, from, after) => {
  const { taps, playLooping, jumps } = await setup();
  await playLooping(65);
  if (from === 'hidden') {
    // A tap YouTube got only shows: the controls go by themselves.
    await tick(3000);
    expect(dim()).toBe('true');
  }
  await taps(n);
  await jumps(65 + 10 * (n - 1), 1000);
  expect(dim()).toBe(after);
});

it('ignores further taps of the same series, without a loop too', async () => {
  const { tap, taps, playLooping, jumps } = await setup();
  await playLooping(65, false);
  await taps(2);
  await jumps(75, 100);
  expect(dim()).toBeNull();
  tap();
  await tick(400);
  expect(dim()).toBeNull();
});

it.each([
  [2, 75, '10 seconds forward'],
  [3, 45, '20 seconds back'],
] as const)('reads out YouTube’s skip (%i taps)', async (n, to, words) => {
  const { taps, playLooping, jumps } = await setup();
  await playLooping(65, false);
  await taps(n);
  await jumps(to, 500);
  expect(said()).toBe(words);
});

it('reads out the third tap also when it comes after the jump is seen', async () => {
  const { tap, taps, playLooping, jumps } = await setup();
  await playLooping(65, false);
  await taps(2);
  await jumps(75, 100);
  tap();
  await jumps(85, 300);
  expect(said()).toBe('20 seconds forward');
});

it('still answers when the clock reports YouTube’s second jump after 2.5 s', async () => {
  const { player, taps, playLooping, jumps } = await setup();
  await playLooping(65);
  await taps();
  await jumps(55, 100);
  expect(player.t).toBe(60);
  // The video buffers: the clock repeats what we asked for.
  await tick(3000);
  await jumps(55, 200);
  expect(player.t).toBe(60);
});

it('stops watching a clock that says nothing new', async () => {
  const { player, taps, playLooping, jumps } = await setup();
  await playLooping(65);
  await taps();
  await jumps(55, 7000);
  player.seek.mockClear();
  await jumps(55, 500);
  expect(player.seek).not.toHaveBeenCalled();
});
