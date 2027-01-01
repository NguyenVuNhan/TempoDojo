/// <reference types="node" />
// The owner, 1 January 2027: full-size video, our own play button, the production bar.
import { readFileSync } from 'node:fs';
import { act, cleanup, createEvent, fireEvent, render, screen } from '@testing-library/react';
import { FakeEngine } from '../metronome/test-utils';
import { FakeSplitPlayer } from '../stem/test-utils';
import { fakeFactories, memorySongRepos, songRow } from './test-utils';
import { useSongs } from './useSongs';
import { YoutubePlayerScreen } from './YoutubePlayerScreen';

const tick = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
const button = (name: string) => screen.getByRole('button', { name });
const click = (name: string) => fireEvent.click(button(name));
const play = () => screen.queryByRole('button', { name: /^(Play|Stop)$/ });
const layer = () => document.querySelector('.fill-touch');
const dim = () => document.querySelector('.fill-left')?.getAttribute('data-dimmed') ?? null;

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

async function setup() {
  const song = songRow('s', { kind: 'youtube', youtubeId: 'dQw4w9WgXcQ', bpm: 120 });
  const { repos } = memorySongRepos([song]);
  const { factories, video } = fakeFactories();
  const listeners = new Set<() => void>();
  const player = Object.assign(video, {
    onTap: (cb: () => void) => {
      listeners.add(cb);
      return () => void listeners.delete(cb);
    },
  });
  function Practice() {
    const library = useSongs(repos, factories.probeScore);
    if (!library.loaded) return null;
    return (
      <YoutubePlayerScreen
        pollMs={40}
        song={song}
        library={library}
        players={factories}
        engine={new FakeEngine()}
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
  /** The adapter saw a finger go into the picture. */
  const tap = () => act(() => listeners.forEach((cb) => cb()));
  /** The song's clock goes on for this long. */
  const runs = async (ms: number) => {
    for (let passed = 0; passed < ms; passed += 200) {
      player.t += 0.2;
      await tick(200);
    }
  };
  return { player, listeners, tap, runs };
}

it('says there is a YouTube picture, with our taps', async () => {
  await setup();
  const main = screen.getByRole('main');
  expect(main.getAttribute('data-touch')).toBe('ours');
  expect(main.getAttribute('data-picture')).toBe('youtube');
});

it('leaves the picture to YouTube until the song’s clock has moved', async () => {
  const { player, runs } = await setup();
  expect(layer()).toBeNull();
  expect(play()).toBeNull();
  // It says it plays, and shows an advert: the clock stands.
  act(() => void player.play());
  await tick(3000);
  expect(layer()).toBeNull();
  expect(play()).toBeNull();
  const main = screen.getByRole('main');
  expect(main.getAttribute('data-waiting')).toBe('true');
  await runs(400);
  expect(main.hasAttribute('data-waiting')).toBe(false);
  expect(main.querySelector('.fill-time')?.textContent).toMatch(/^0:\d\d \/ \d+:\d\d$/);
  expect(layer()).not.toBeNull();
  expect(button('Stop')).toBeTruthy();
});

it('does not take a jump for a moving clock', async () => {
  const { player } = await setup();
  act(() => void player.play());
  await tick(200);
  player.t = 60;
  await tick(200);
  expect(layer()).toBeNull();
});

it('goes when the clock stands for 1 s while YouTube says it plays, and comes back', async () => {
  const { player, runs } = await setup();
  act(() => void player.play());
  await runs(1000);
  await tick(700);
  expect(layer()).not.toBeNull();
  await tick(500);
  expect(layer()).toBeNull();
  expect(play()).toBeNull();
  const main = screen.getByRole('main');
  expect(main.getAttribute('data-waiting')).toBe('true');
  await runs(400);
  expect(main.hasAttribute('data-waiting')).toBe(false);
  expect(main.querySelector('.fill-time')?.textContent).toMatch(/^0:\d\d \/ \d+:\d\d$/);
  expect(layer()).not.toBeNull();
});

it('stays while paused', async () => {
  const { player, runs } = await setup();
  act(() => void player.play());
  await runs(600);
  act(() => void player.pause());
  await tick(5000);
  expect(layer()).not.toBeNull();
  expect(button('Play')).toBeTruthy();
});

it('gives our skip five seconds to load, then leaves a stopped picture to YouTube', async () => {
  const { player, runs } = await setup();
  act(() => void player.play());
  await runs(600);
  click('Forward 10 seconds');
  expect(player.time()).toBeCloseTo(10.6);
  await tick(4800);
  expect(layer()).not.toBeNull();
  await tick(400);
  expect(layer()).toBeNull();
  await runs(400);
  expect(layer()).not.toBeNull();
});

it('returns to the one-second stall check once playback resumes after a seek', async () => {
  const { player, runs } = await setup();
  act(() => void player.play());
  await runs(600);
  click('Forward 10 seconds');
  await tick(400);
  await runs(600);
  await tick(1200);
  expect(layer()).toBeNull();
});

it('does not mistake landing on a nearby bar target for resumed playback', async () => {
  const { player, runs } = await setup();
  act(() => void player.play());
  await runs(600);
  const rail = document.querySelector('.loop-rail') as HTMLElement;
  rail.getBoundingClientRect = () => new DOMRect(26, 338, 720, 44);
  fireEvent.pointerDown(rail, { clientX: 32 });
  fireEvent.pointerUp(rail, { clientX: 32 });
  expect(player.time()).toBe(2);
  await tick(2000);
  expect(layer()).not.toBeNull();
});

it('wakes on the bare stage beside the iframe, even during a stall', async () => {
  const { player, runs } = await setup();
  act(() => void player.play());
  await runs(4000);
  await tick(1500);
  expect(dim()).toBe('true');
  const margin = document.querySelector('.yt-stage');
  assert.isNotNull(margin);
  fireEvent.pointerDown(margin, { pointerType: 'touch' });
  fireEvent.pointerUp(margin, { pointerType: 'touch' });
  expect(dim()).toBeNull();
});

it('takes the layer off a video that failed, so that Try again can be pressed', async () => {
  const { player, runs } = await setup();
  act(() => void player.play());
  await runs(600);
  act(() => player.emitError());
  expect(layer()).toBeNull();
  expect(button('Try again')).toBeTruthy();
});

it('shows the controls on a tap YouTube got, and never hides them', async () => {
  const { player, tap, runs } = await setup();
  tap();
  await tick(1000);
  expect(dim()).toBeNull();
  act(() => void player.play());
  await runs(4000);
  expect(dim()).toBe('true');
  tap();
  expect(dim()).toBeNull();
  await runs(1000);
  tap();
  await runs(400);
  expect(dim()).toBeNull();
});

it('does not let a second tap on the newly revealed bar seek', async () => {
  const { player, tap, runs } = await setup();
  act(() => void player.play());
  await runs(4000);
  expect(dim()).toBe('true');
  tap();
  await tick(140);
  const rail = document.querySelector('.loop-rail') as HTMLElement;
  rail.getBoundingClientRect = () => new DOMRect(26, 338, 775, 44);
  const press = () => {
    const touch = { pointerId: 2, pointerType: 'touch', clientX: 580, clientY: 362 };
    fireEvent.pointerDown(rail, touch);
    fireEvent.pointerUp(rail, touch);
  };
  player.seek.mockClear();
  press();
  expect(player.seek).not.toHaveBeenCalled();
  await tick(200);
  press();
  expect(player.seek).toHaveBeenCalledOnce();
});

it('guards the time the second touch landed even if the browser delivers it late', async () => {
  const { player, tap, runs } = await setup();
  act(() => void player.play());
  await runs(4000);
  tap();
  await tick(150);
  const rail = document.querySelector('.loop-rail') as HTMLElement;
  rail.getBoundingClientRect = () => new DOMRect(26, 338, 720, 44);
  const touch = { pointerId: 3, pointerType: 'touch', clientX: 386 };
  const down = createEvent.pointerDown(rail, touch);
  Object.defineProperty(down, 'timeStamp', { value: performance.now() });
  await tick(220);
  fireEvent(rail, down);
  fireEvent.pointerUp(rail, touch);
  expect(player.time()).toBeCloseTo(4);
});

it('allows a drag that starts during reveal and continues past it', async () => {
  const { player, tap, runs } = await setup();
  act(() => void player.play());
  await runs(4000);
  tap();
  await tick(150);
  const rail = document.querySelector('.loop-rail') as HTMLElement;
  rail.getBoundingClientRect = () => new DOMRect(26, 338, 720, 44);
  const touch = { pointerId: 3, pointerType: 'touch', clientX: 140 };
  fireEvent.pointerDown(rail, touch);
  await tick(200);
  fireEvent.pointerMove(rail, { ...touch, clientX: 386 });
  expect(player.time()).toBe(120);
  fireEvent.pointerUp(rail, { ...touch, clientX: 416 });
  expect(player.time()).toBe(130);
});

it('ignores a tap on a newly revealed bracket but follows a drag', async () => {
  const { player, tap, runs } = await setup();
  act(() => void player.play());
  await runs(4000);
  tap();
  const a = screen.getByRole('slider', { name: 'Loop start A' });
  assert.isNotNull(a.parentElement);
  a.parentElement.getBoundingClientRect = () => new DOMRect(26, 338, 720, 44);
  const touch = { pointerId: 3, pointerType: 'touch', clientX: 26 };
  fireEvent.pointerDown(a, touch);
  fireEvent.pointerUp(a, touch);
  expect(a.getAttribute('aria-valuetext')).toBe('Not set');
  fireEvent.pointerDown(a, touch);
  await tick(350);
  fireEvent.pointerMove(a, { ...touch, clientX: 56 });
  fireEvent.pointerUp(a, { ...touch, clientX: 56 });
  expect(a.getAttribute('aria-valuenow')).toBe('10');
});

it('keeps YouTube links free when hidden and separates the row from the seek area', () => {
  const css = readFileSync('src/songs/fill-screen.css', 'utf8');
  expect(css).toMatch(/\[data-picture='youtube'\] \.fill-touch\s*\{[^}]*top: 60px;\s*bottom: 60px;/s);
  expect(css).toMatch(/> \.deck\s*\{[^}]*bottom: var\(--fill-safe-bottom\);[^}]*height: 44px;/s);
  expect(css).toContain('bottom: calc(44px + var(--fill-safe-bottom))');
  expect(css).toMatch(/\[data-waiting='true'\] > \.deck[^{]*\{[^}]*visibility: hidden;/s);
});

it('shows the controls on a strip tap of a split song, and leaves its place to the split player', async () => {
  const song = songRow('s', {
    kind: 'youtube',
    youtubeId: 'dQw4w9WgXcQ',
    bpm: 120,
    loop: { kind: 'time', startSec: 60, endSec: 100 },
  });
  const { repos } = memorySongRepos([song]);
  const { factories } = fakeFactories();
  const listeners = new Set<() => void>();
  const player = Object.assign(new FakeSplitPlayer(), {
    onTap: (cb: () => void) => {
      listeners.add(cb);
      return () => void listeners.delete(cb);
    },
  });
  const split = {
    open: () => player,
    drums: false,
    onDrums: vi.fn(),
    onNormal: vi.fn(),
    onLost: vi.fn(),
    onEnterCode: vi.fn(),
  };
  function Practice() {
    const library = useSongs(repos, factories.probeScore);
    if (!library.loaded) return null;
    return (
      <YoutubePlayerScreen
        pollMs={40}
        song={song}
        library={library}
        players={factories}
        engine={new FakeEngine()}
        split={split}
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
  // The sound is ours: Play is there from the start.
  expect(button('Play')).toBeTruthy();
  act(() => void player.play());
  click('Loop');
  player.t = 70;
  await tick(4000);
  expect(dim()).toBe('true');
  player.seek.mockClear();
  act(() => listeners.forEach((cb) => cb()));
  act(() => listeners.forEach((cb) => cb()));
  expect(dim()).toBeNull();
  // The loop's own wrap: from near B back to A.
  player.t = 99;
  await tick(100);
  player.t = 60.5;
  await tick(100);
  expect(player.seek).not.toHaveBeenCalled();
  expect(document.querySelector('[aria-live="polite"].fill-access')?.textContent).toBe('');
});

it('keeps the drum sheet’s top at 14 px, so Play and Drums stay apart on a screen 360 px high', () => {
  const css = readFileSync('src/songs/fill-screen.css', 'utf8');
  const rule = /\[data-sheet='true'\] \.fill-strip\s*\{[^}]*top: calc\((\d+)px \+ var\(--fill-safe-top\)\)/s.exec(css);
  expect(rule?.[1]).toBe('14');
  // Play (64 px) stays centred in the strip. Drums and Exit reach 8 px above the visible row.
  const [height, top, bottom] = [360, Number(rule?.[1]), 44];
  const playEnds = top + (height - top - bottom) / 2 + 32;
  const drumsStart = height - bottom - 48 - 8;
  expect(playEnds).toBeLessThanOrEqual(drumsStart);
});
