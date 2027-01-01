/// <reference types="node" />
import { readFileSync } from 'node:fs';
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
const dim = () => document.querySelector('.fill-left')?.getAttribute('data-dimmed');
const looped = () => button('Loop').getAttribute('aria-pressed');

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

/** A YouTube song with its own sound: no split player. */
async function setup({ fill = true } = {}) {
  const song = songRow('s', {
    kind: 'youtube',
    youtubeId: 'dQw4w9WgXcQ',
    bpm: 120,
    loop: { kind: 'time', startSec: 60, endSec: 100 },
    sections: ['Intro', 'Chorus'].map((name, i) => ({
      name,
      id: name,
      bestCleanPercent: null,
      exerciseId: null,
      fromFile: false,
      range: { kind: 'time', startSec: i * 60, endSec: (i + 1) * 60 },
    })),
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
  if (fill) click('Fill screen');
  /** The adapter saw a finger go into the picture. */
  const tap = () => act(() => listeners.forEach((cb) => cb()));
  /** Playing at `from`, loop on. */
  const playLooping = async (from: number) => {
    act(() => void player.play());
    click('Loop');
    player.t = from;
    await tick(700);
    player.seek.mockClear();
  };
  /** The video is somewhere else by itself. */
  const jumps = async (to: number) => {
    player.t = to;
    await tick(100);
  };
  return { player, engine, listeners, tap, playLooping, jumps };
}

it('fills the screen without split, with nothing of ours over the picture', async () => {
  await setup();
  expect(screen.getByRole('main').getAttribute('data-fill')).toBe('true');
  expect(screen.getByRole('main').getAttribute('data-touch')).toBe('youtube');
  expect(document.querySelector('.fill-touch')).toBeNull();
  for (const name of ['Play', 'Stop', 'Drums']) expect(screen.queryByRole('button', { name })).toBeNull();
  for (const name of ['All settings', 'Loop', 'All sections', 'Exit fill screen', 'Back 10 seconds'])
    expect(button(name)).toBeTruthy();
  click('All settings');
  expect(screen.queryByRole('button', { name: 'Sounds' })).toBeNull();
});

it('listens for taps only while the screen is filled', async () => {
  const { listeners } = await setup({ fill: false });
  expect(listeners.size).toBe(0);
  click('Fill screen');
  expect(listeners.size).toBe(1);
  click('Exit fill screen');
  expect(listeners.size).toBe(0);
});

it('hides on a tap and shows on the next, also while paused', async () => {
  const { tap, player } = await setup();
  act(() => void player.play());
  act(() => void player.pause());
  await tick(5000);
  expect(dim()).toBeNull();
  tap();
  await tick(250);
  expect(dim()).toBe('true');
  tap();
  expect(dim()).toBeNull();
});

it.each([true, false])('stays shown when a pause comes 700 ms around a tap (tap first: %s)', async (tapFirst) => {
  const { tap, player } = await setup();
  act(() => void player.play());
  await tick(1000);
  if (tapFirst) tap();
  else act(() => void player.pause());
  await tick(600);
  if (tapFirst) act(() => void player.pause());
  else tap();
  expect(dim()).toBeNull();
  await tick(800);
  tap();
  await tick(250);
  expect(dim()).toBe('true');
});

it.each([
  ['past B', 95, 105],
  ['before A', 65, 55],
])('goes to A when YouTube skips %s, and keeps the loop', async (_, from, to) => {
  const { tap, player, playLooping, jumps } = await setup();
  await playLooping(from);
  tap();
  tap();
  await jumps(to);
  expect(player.seek).toHaveBeenCalledWith(60);
  expect(looped()).toBe('true');
});

it('goes to A also when the video is paused', async () => {
  const { tap, player, playLooping, jumps } = await setup();
  await playLooping(65);
  act(() => void player.pause());
  await tick(1000);
  tap();
  await jumps(55);
  expect(player.seek).toHaveBeenCalledWith(60);
  expect(player.play).toHaveBeenCalledTimes(1);
});

it('notices a skip back within seconds of a jump we asked for', async () => {
  const { tap, player, jumps } = await setup();
  act(() => void player.play());
  click('Loop'); // from 0, so this asks for A
  await tick(700);
  player.seek.mockClear();
  tap();
  await jumps(50);
  expect(player.seek).toHaveBeenCalledWith(60);
});

it('leaves a jump alone without a tap shortly before it', async () => {
  const { tap, player, playLooping, jumps } = await setup();
  await playLooping(65);
  await jumps(55);
  expect(player.seek).not.toHaveBeenCalled();
  await jumps(65);
  tap();
  await tick(2600);
  await jumps(55);
  expect(player.seek).not.toHaveBeenCalled();
});

it('leaves a skip alone without a loop', async () => {
  const { tap, player, jumps } = await setup();
  act(() => void player.play());
  player.t = 95;
  await tick(100);
  tap();
  await jumps(105);
  expect(player.seek).not.toHaveBeenCalled();
});

it('does not take our own seek for a skip', async () => {
  const { tap, player } = await setup();
  act(() => void player.play());
  player.t = 30;
  await tick(100);
  // YouTube lands a little before the place asked for.
  player.seek.mockImplementation((sec: number) => {
    player.t = sec - 0.4;
  });
  tap();
  click('All sections');
  fireEvent.click(within(screen.getByRole('group', { name: 'Sections' })).getByRole('button', { name: /Chorus/ }));
  await tick(200);
  expect(player.seek.mock.calls).toEqual([[60]]);
});

it('ends a count-in on a skip and plays from there', async () => {
  const { tap, player, engine, playLooping, jumps } = await setup();
  click('All settings');
  click('Song options');
  fireEvent.click(screen.getByRole('checkbox', { name: 'Count-in' }));
  click('Done');
  await playLooping(60);
  // A whole time through, so that B counts in.
  for (let t = 61; t <= 100; t++) {
    player.t = t;
    await tick(40);
  }
  expect(engine.start).toHaveBeenCalled();
  const plays = player.play.mock.calls.length;
  engine.stop.mockClear();
  tap();
  await jumps(50);
  expect(engine.stop).toHaveBeenCalled();
  expect(player.play.mock.calls.length).toBe(plays + 1);
  expect(player.t).toBe(60);
});

it('keeps YouTube’s title and bottom row free, with gradients at the sides only', () => {
  const css = readFileSync('src/songs/fill-screen.css', 'utf8');
  const rules = css.split('}').filter((rule) => rule.includes("[data-touch='youtube']"));
  const text = rules.join('}');
  expect(text).toMatch(/\.fill-strip[^{]*\{[^{]*top: calc\(60px \+ var\(--fill-safe-top\)\)/);
  expect(text).toMatch(/\.deck[^{]*\{[^{]*bottom: max\(60px, calc\(14px \+ var\(--fill-safe-bottom\)\)\)/);
  const scrim = rules.find((rule) => rule.includes('.fill-scrim'));
  expect(scrim).toContain('to right');
  expect(scrim).toContain('to left');
  expect(scrim).not.toContain('to top');
});
