/// <reference types="node" />
// Setting a loop in fullscreen works as on the normal page (owner, 1 January 2027).
import { readFileSync } from 'node:fs';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { AudioRepository } from '@tempodojo/storage';
import { FakeEngine } from '../metronome/test-utils';
import { AudioPlayerScreen } from './AudioPlayerScreen';
import { fakeFactories, memorySongRepos, songRow } from './test-utils';
import { useSongs } from './useSongs';
import { YoutubePlayerScreen } from './YoutubePlayerScreen';

const tick = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
const button = (name: string) => screen.getByRole('button', { name });
const click = (name: string) => fireEvent.click(button(name));
const left = () => document.querySelector<HTMLElement>('.fill-left') as HTMLElement;
const words = () => left().querySelector('.fill-loop')?.textContent;
const remove = () => within(left()).queryByRole('button', { name: 'Remove loop' });
const mark = (name: 'Loop start A' | 'Loop end B') =>
  fireEvent.keyDown(screen.getByRole('slider', { name }), { key: 'Enter' });

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv('VITE_AUDIO_FILES', '1');
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

async function setup(kind: 'youtube' | 'audio') {
  const song = songRow('s', {
    kind,
    bpm: 120,
    youtubeId: kind === 'audio' ? null : 'dQw4w9WgXcQ',
    audio:
      kind === 'audio'
        ? { frames: 240 * 44100, format: 'wav', artist: '', size: 100, sha256: 'a'.repeat(64), oneSec: 0, countIn: false }
        : undefined,
  });
  const { repos, songs } = memorySongRepos([song]);
  const { factories, video } = fakeFactories();
  const audio: AudioRepository = {
    open: vi.fn().mockResolvedValue({}),
    cover: vi.fn().mockResolvedValue(undefined),
    save: vi.fn(),
    find: vi.fn(),
  };
  repos.audio = audio;
  const local = Object.assign(video, {
    setGrid: vi.fn(),
    setLoop: vi.fn(),
    setClick: vi.fn(),
    onLoopPass: () => vi.fn(),
    onCount: () => vi.fn(),
  });
  const players = { ...factories, openLocal: () => local };
  function Practice() {
    const library = useSongs(repos, factories.probeScore);
    if (!library.loaded) return null;
    const props = { pollMs: 40, song, library, players, exercises: [], onBack: vi.fn(), onOpenExercise: vi.fn() };
    return kind === 'audio' ? (
      <AudioPlayerScreen {...props} audio={audio} />
    ) : (
      <YoutubePlayerScreen {...props} engine={new FakeEngine()} />
    );
  }
  render(<Practice />);
  await tick(0);
  await tick(100);
  click('Fill screen');
  const at = async (t: number) => {
    video.t = t;
    await tick(100);
  };
  const saved = () => songs.rows.get('s')?.loop;
  return { video, at, saved };
}

describe.each(['youtube', 'audio'] as const)('a %s song without a loop', (kind) => {
  it('says how to make one, sets it with A and B, and removes it', async () => {
    const { at, saved } = await setup(kind);
    expect(words()).toBe('Tap A then B');
    expect(remove()).toBeNull();

    await at(25);
    mark('Loop start A');
    await tick(100);
    expect(words()).toBe('0:25 – tap B');
    expect(remove()).toBeTruthy();

    await at(33);
    mark('Loop end B');
    await tick(100);
    expect(words()).toBe('0:25–0:33');
    expect(button('Loop').getAttribute('aria-pressed')).toBe('true');
    expect(saved()).toEqual({ kind: 'time', startSec: 25, endSec: 33 });

    fireEvent.click(remove() as HTMLElement);
    await tick(100);
    expect(saved()).toBeNull();
    expect(words()).toBe('Tap A then B');
    expect(remove()).toBeNull();
    expect(button('Loop').getAttribute('aria-pressed')).toBe('false');
    expect(document.activeElement).toBe(button('All settings'));
  });

  it('moves the times along while a bracket is dragged', async () => {
    const { at } = await setup(kind);
    await at(25);
    mark('Loop start A');
    await at(33);
    mark('Loop end B');
    await tick(100);
    const rail = document.querySelector('.loop-rail') as HTMLElement;
    rail.getBoundingClientRect = () => new DOMRect(0, 0, 240, 48);
    const end = screen.getByRole('slider', { name: 'Loop end B' });
    const length = Number(screen.getByRole('slider', { name: 'Position' }).getAttribute('aria-valuemax'));
    const x = (sec: number) => (sec / length) * 240;
    fireEvent.pointerDown(end, { pointerId: 1, clientX: x(33) });
    fireEvent.pointerMove(end, { pointerId: 1, clientX: x(50) });
    await tick(0);
    expect(words()).toBe('0:25–0:50');
  });
});

it('hides the words with the controls, so they take no touch', () => {
  const css = readFileSync('src/songs/fill-screen.css', 'utf8');
  expect(css).toMatch(/\.fill-strip\[data-dimmed='true'\] \.fill-loop[^{]*\{[^}]*opacity: 0;[^}]*pointer-events: none/s);
});

it('shows brackets that are not set yet, paler, and no label over the bar', () => {
  const css = readFileSync('src/hud/loop-track.css', 'utf8');
  expect(css).not.toMatch(/data-set='false'[^{]*::before\s*\{[^}]*opacity: 0;/s);
  expect(css).toMatch(/\[data-slim='true'\] \.loop-bracket\[data-set='false'\]\s*\{[^}]*color: rgb\(200 255 0 \/ 0\.7\)/s);
  expect(css).toMatch(/\[data-slim='true'\] \.loop-drag-label\s*\{[^}]*display: none/s);
});

it.each(['youtube', 'audio'] as const)('makes a %s loop with the Loop button, and says when it is too short', async (kind) => {
  const { at, saved } = await setup(kind);
  await at(25);
  click('Loop');
  await tick(100);
  expect(words()).toBe('0:25 – tap B');
  await at(25.4);
  click('Loop');
  await tick(100);
  expect(screen.getByText('Too short for a loop. Let the song play a little longer.')).toBeTruthy();
  // A tap on the line's bracket answers the same way, and a loop made elsewhere takes the words away.
  await at(33);
  mark('Loop end B');
  await tick(100);
  expect(screen.queryByText(/Too short/)).toBeNull();
  expect(words()).toBe('0:25–0:33');
  fireEvent.click(remove() as HTMLElement);
  await tick(100);
  expect(saved()).toBeNull();
  click('Undo');
  await tick(100);
  expect(saved()).toEqual({ kind: 'time', startSec: 25, endSec: 33 });
  expect(button('Loop').getAttribute('aria-pressed')).toBe('true');
});
