import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { SheetView } from '@tempodojo/notation';
import type { AudioRepository } from '@tempodojo/storage';
import { FakeEngine } from '../metronome/test-utils';
import { FakeSplitPlayer } from '../stem/test-utils';
import { FillBar } from './FillBar';
import { AudioPlayerScreen } from './AudioPlayerScreen';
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
const tap = (x: number) => {
  const picture = document.querySelector<HTMLElement>('.fill-touch');
  assert.isNotNull(picture);
  picture.getBoundingClientRect = () => new DOMRect(0, 0, 800, 400);
  fireEvent.pointerUp(picture, { clientX: x, isPrimary: true });
};
const skip = () => {
  tap(650);
  tap(650);
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv('VITE_AUDIO_FILES', '1');
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

async function setup(kind: 'youtube' | 'audio', countIn = false) {
  const range = { kind: 'time' as const, startSec: 20, endSec: 35 };
  const song = songRow('s', {
    kind,
    bpm: 120,
    loop: range,
    youtubeId: kind === 'audio' ? null : 'dQw4w9WgXcQ',
    audio:
      kind === 'audio'
        ? { frames: 240 * 44100, format: 'wav', artist: '', size: 100, sha256: 'a'.repeat(64), oneSec: 0, countIn }
        : undefined,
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
  const engine = new FakeEngine();
  const player = new FakeSplitPlayer();
  const split = {
    open: vi.fn(() => player),
    drums: false,
    onDrums: vi.fn(),
    onNormal: vi.fn(),
    onLost: vi.fn(),
    onEnterCode: vi.fn(),
  };
  const view = {
    show: vi.fn(),
    follow: vi.fn(),
    setLoop: vi.fn(),
    setLayout: vi.fn(),
    setBar: vi.fn(),
    onTap: vi.fn<SheetView['onTap']>(() => vi.fn()),
    destroy: vi.fn(),
  };
  const sheet = {
    unit: 4 as const,
    bars: [{ number: 1, from: 0, to: 2, steady: true, beats: [{ t: 0, places: [{ notes: [] }] }] }],
  };
  const tools = {
    writes: true,
    state: 'ready' as const,
    doubt: null,
    sheet,
    marks: [],
    sheetWith: () => sheet,
    grey: 0,
    canUndo: false,
    look: vi.fn(),
    say: vi.fn(),
    undo: vi.fn(),
  };
  const audio: AudioRepository = {
    open: vi.fn().mockResolvedValue({}),
    cover: vi.fn().mockResolvedValue(undefined),
    save: vi.fn(),
    find: vi.fn(),
  };
  repos.audio = audio;
  let count: (n: number) => void;
  const local = Object.assign(video, {
    setGrid: vi.fn(),
    setLoop: vi.fn(),
    setClick: vi.fn(),
    onLoopPass: () => vi.fn(),
    onCount(cb: typeof count) {
      count = cb;
      return vi.fn();
    },
  });
  const players = { ...factories, openLocal: () => local, sheet: async () => view };
  function Practice() {
    const library = useSongs(repos, factories.probeScore);
    if (!library.loaded) return null;
    const props = { pollMs: 40, song, library, players, exercises: [], onBack: vi.fn(), onOpenExercise: vi.fn() };
    return kind === 'audio' ? (
      <AudioPlayerScreen {...props} audio={audio} />
    ) : (
      <YoutubePlayerScreen {...props} engine={engine} split={split} tools={tools} />
    );
  }
  render(<Practice />);
  await tick(0);
  await tick(100);
  if (countIn && kind === 'youtube') {
    click('Song options');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Count-in' }));
    click('Done');
  }
  const box = document.querySelector('.yt-video-box');
  click('Fill screen');
  if (kind === 'audio') click('Loop'); // recordings restore the saved loop enabled
  return {
    splitPlayer: player,
    player: kind === 'audio' ? local : player,
    split,
    box,
    view,
    engine,
    count: () => act(() => count(2)),
  };
}

describe.each(['audio', 'youtube'] as const)('%s fullscreen', (kind) => {
  it('hides instantly on tap, restores on double tap, and skips inside the active loop', async () => {
    const { player } = await setup(kind);
    tap(650);
    expect(dim()).toBe('true');
    tap(650);
    expect(dim()).toBeNull();
    expect(player.time()).toBe(10);
    expect(screen.getByText('+10')).toBeTruthy();
    expect(screen.getByText('10 seconds forward')).toBeTruthy();
    tap(650);
    expect(player.time()).toBe(20);
    expect(screen.getByText('+20')).toBeTruthy();
    click('Loop');
    await tick(700);
    skip();
    expect(player.time()).toBe(30);
    tap(650);
    expect(player.time()).toBe(20);
    expect(button('Loop').getAttribute('aria-pressed')).toBe('true');
    expect(player.play).not.toHaveBeenCalled();
  });

  it('keeps controls shown through a bracket drag and hides three seconds after release', async () => {
    await setup(kind);
    click('Play');
    const b = screen.getByRole('slider', { name: 'Loop end B' });
    assert.isNotNull(b.parentElement);
    b.parentElement.getBoundingClientRect = () => new DOMRect(0, 0, 240, 48);
    fireEvent.pointerDown(b, { clientX: 35 });
    await tick(3200);
    expect(dim()).toBeNull();
    fireEvent.pointerMove(b, { clientX: 45 });
    await tick(3200);
    expect(dim()).toBeNull();
    fireEvent.pointerUp(b, { clientX: 45 });
    await tick(2999);
    expect(dim()).toBeNull();
    await tick(1);
    expect(dim()).toBe('true');
  });

  it('lights the selected chapter, then seeks and loops as in the list', async () => {
    const { player } = await setup(kind);
    const name = button('All sections');
    fireEvent.pointerDown(name, { clientX: 40, clientY: 380 });
    await tick(350);
    fireEvent.pointerMove(name, { clientX: 60, clientY: 450 });
    const light = document.querySelector<HTMLElement>('.loop-lit');
    expect(light?.style.left).toBe('25%');
    expect(light?.style.width).toBe('25%');
    fireEvent.pointerUp(name);
    await tick(500);
    expect(document.querySelector('.loop-lit')).toBeNull();
    expect(player.time()).toBe(60);
    expect(name.textContent).toBe('Chorus');
    expect(button('Loop').getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByText('Chorus, looping')).toBeTruthy();
    fireEvent.keyDown(name, { key: 'Enter' });
    const list = screen.getByRole('group', { name: 'Sections' });
    expect(name.getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(within(list).getByRole('button', { name: /Chorus/ }));
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(document.activeElement).toBe(name);
    click('All sections');
    fireEvent.click(within(screen.getByRole('group', { name: 'Sections' })).getByRole('button', { name: /Chorus/ }));
    // Tapping the already-looping single section keeps it looping; the Loop button switches it off.
    expect(button('Loop').getAttribute('aria-pressed')).toBe('true');
    click('Loop');
    expect(button('Loop').getAttribute('aria-pressed')).toBe('false');
  });

  it('stops the count-in and continues playing from the skip', async () => {
    const { player, engine, count } = await setup(kind, true);
    click('Loop');
    click('Play');
    if (kind === 'youtube') {
      for (let t = 20; t <= 35; t++) {
        player.t = t;
        await tick(40);
      }
      expect(engine.start).toHaveBeenCalled();
      act(() => engine.emit({ pulse: 1 }));
    } else count();
    const digit = () => document.querySelector('.fill-count, .audio-clock [aria-label="Count-in"]');
    expect(digit()?.textContent).toBe('2');
    skip();
    expect(player.time()).toBe(30);
    expect(digit()).toBeNull();
    expect(button('Stop').getAttribute('aria-pressed')).toBe('true');
    if (kind === 'youtube') {
      expect(engine.stop).toHaveBeenCalled();
      expect(player.play).toHaveBeenCalledTimes(2);
    } else expect(player.pause).not.toHaveBeenCalled();
  });
});

it('uses the last requested time while the video clock lags and the picture waits', async () => {
  const { player, splitPlayer } = await setup('youtube');
  player.seek.mockImplementation(() => undefined);
  click('Play');
  await tick(3100);
  skip();
  act(() => splitPlayer.emitState({ waiting: 'picture' }));
  await tick(100);
  tap(650);
  expect(player.seek).toHaveBeenLastCalledWith(20);
  expect(dim()).toBe('true');
  act(() => splitPlayer.emitState({ waiting: null }));
  expect(dim()).toBe('true');
  tap(400);
  click('All sections');
  fireEvent.click(within(screen.getByRole('group', { name: 'Sections' })).getByRole('button', { name: /Chorus/ }));
  await tick(500);
  expect(button('All sections').textContent).toBe('Chorus');
});

it.each(['Remove loop', 'Loop', 'Drums', 'All sections', 'Exit fill screen'])(
  'does not activate %s on a second touch after reveal',
  async (name) => {
    await setup('youtube');
    click('Play');
    await tick(3100);
    expect(dim()).toBe('true');
    tap(650);
    await tick(150);
    const target = name === 'Remove loop' ? document.querySelector('.fill-btn--remove') : button(name);
    assert.isNotNull(target);
    const touch = { pointerType: 'touch', pointerId: 4 };
    fireEvent.pointerDown(target, touch);
    await tick(200); // The click can arrive after the guard has expired.
    fireEvent.pointerUp(target, touch);
    fireEvent.click(target, { detail: 1 });
    expect(button('Exit fill screen')).toBeTruthy();
    expect(document.querySelector('.fill-btn--remove')).toBeTruthy();
    expect(button('Loop').getAttribute('aria-pressed')).toBe('false');
    expect(button('Drums').getAttribute('aria-pressed')).toBe('false');
    expect(button('All sections').getAttribute('aria-expanded')).toBe('false');
  },
);

it('accepts mouse and keyboard activation immediately after reveal', async () => {
  await setup('youtube');
  tap(400);
  tap(400);
  const loop = button('Loop');
  fireEvent.pointerDown(loop, { pointerType: 'mouse' });
  fireEvent.click(loop, { detail: 1 });
  expect(loop.getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(loop, { detail: 0 });
  expect(loop.getAttribute('aria-pressed')).toBe('false');
});

it('leaves notes touchable, wakes on the sheet, and never remounts the video or replays a sign', async () => {
  const { player, view, box, split } = await setup('youtube');
  click('Play');
  skip();
  click('Sheet');
  act(() => (document.activeElement as HTMLElement)?.blur());
  await tick(3100);
  expect(document.querySelector('.fill-touch')).toBeNull();
  expect(button('Stop').closest('.fill-right')).toBeTruthy();
  expect(dim()).toBe('true');
  const stage = document.querySelector('.sheet-stage');
  assert.isNotNull(stage);
  fireEvent.pointerDown(stage);
  act(() => view.onTap.mock.calls[0][0](12));
  expect(player.time()).toBe(12);
  expect(dim()).toBeNull();
  click('Video');
  expect(document.querySelector('.fill-skip')).toBeNull();
  expect(document.querySelector('.yt-video-box')).toBe(box);
  expect(split.open).toHaveBeenCalledOnce();
});

it('supports J, L and the two accessible skip buttons, keeping keyboard focus visible', async () => {
  const { player } = await setup('youtube');
  click('Play');
  fireEvent.keyDown(window, { key: 'l' });
  expect(player.time()).toBe(10);
  click('Forward 10 seconds');
  expect(player.time()).toBe(20);
  fireEvent.keyDown(window, { key: 'j' });
  expect(player.time()).toBe(10);
  const back = button('Back 10 seconds');
  // jsdom has no keyboard modality for :focus-visible.
  vi.spyOn(back, 'matches').mockImplementation((selector) => selector === ':focus-visible');
  act(() => back.focus());
  await tick(4000);
  expect(dim()).toBeNull();
  fireEvent.click(back);
  expect(player.time()).toBe(0);
  expect(screen.getByText('10 seconds back')).toBeTruthy();
});

it('cancels the synthetic click that Chrome retargets to a newly visible control after pointerup', async () => {
  await setup('youtube');
  tap(400);
  const picture = document.querySelector('.fill-touch');
  assert.isNotNull(picture);
  tap(400);
  expect(fireEvent.touchEnd(picture, { cancelable: true })).toBe(false);
});

it('starts a fresh tap sequence when the duration becomes known', async () => {
  const { player } = await setup('youtube');
  player.length = 0;
  await tick(40);
  skip();
  expect(player.seek).not.toHaveBeenCalled();
  expect(document.querySelector('.fill-skip')).toBeNull();
  player.length = 240;
  await tick(40);
  tap(650);
  expect(player.seek).not.toHaveBeenCalled();
  tap(650);
  expect(player.time()).toBe(10);
  expect(screen.getByText('+10')).toBeTruthy();
});

it('ignores a hidden focus return after tapping to hide the controls', async () => {
  await setup('youtube');
  click('Play');
  const target = document.body.appendChild(document.createElement('span'));
  target.tabIndex = -1;
  vi.spyOn(target, 'matches').mockImplementation((selector) => selector === ':focus-visible');
  try {
    tap(400);
    act(() => target.focus());
    expect(dim()).toBe('true');
    tap(400);
    await tick(3000);
    expect(dim()).toBe('true');
  } finally {
    target.remove();
  }
});

it('lands on the chosen own name when its loop is inside a found section', () => {
  const sections = [
    { id: 'found', title: 'Intro', start: 0, end: 32, own: false },
    { id: 'own', title: 'My fill', start: 8, end: 13, own: true },
  ];
  const props = { playing: true, onToggle: vi.fn(), onLoop: vi.fn(), onExit: vi.fn(), onSettings: vi.fn(), sections };
  const { rerender } = render(<FillBar {...props} loopOn={false} time={0} />);
  click('All sections');
  fireEvent.click(screen.getByRole('button', { name: /My fill/ }));
  rerender(<FillBar {...props} loopOn loop={{ start: 8, end: 13 }} time={8} />);
  expect(button('All sections').textContent).toBe('My fill');
  rerender(<FillBar {...props} loopOn={false} time={9} />);
  expect(button('All sections').textContent).toBe('Intro');
});
