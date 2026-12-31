import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { FakeEngine } from '../metronome/test-utils';
import { FakeSplitPlayer } from '../stem/test-utils';
import { big, press } from './speed-spec/test-utils';
import { fakeFactories, songRow } from './test-utils';
import type { SongLibrary } from './types';
import { YoutubePlayerScreen } from './YoutubePlayerScreen';

afterEach(() => vi.unstubAllGlobals());

it('in the turned fill screen the speed track is dragged down the screen', async () => {
  vi.stubGlobal('innerWidth', 390);
  vi.stubGlobal('innerHeight', 844);
  const song = songRow('y', { kind: 'youtube', fileId: null, fileName: null, youtubeId: 'dQw4w9WgXcQ' });
  const library: SongLibrary = {
    loaded: true,
    songs: [song],
    importFile: vi.fn(),
    addYoutube: vi.fn(),
    rename: vi.fn(async () => undefined),
    update: vi.fn(async () => undefined),
    remove: vi.fn(),
    touch: vi.fn(async () => undefined),
    file: vi.fn(async () => undefined),
  };
  const player = new FakeSplitPlayer();
  const split = {
    open: vi.fn(() => player),
    drums: false,
    onDrums: vi.fn(),
    onNormal: vi.fn(),
    onLost: vi.fn(),
    onEnterCode: vi.fn(),
  };
  render(
    <YoutubePlayerScreen song={song} library={library} players={fakeFactories().factories} engine={new FakeEngine()}
      exercises={[]} onBack={vi.fn()} onOpenExercise={vi.fn()} pollMs={10} split={split} />,
  );
  await act(async () => undefined);
  await waitFor(() => expect(screen.getByRole('slider', { name: 'Loop end B' }).getAttribute('aria-valuemax')).toBe('240'));

  press('Fill screen');
  press('All settings');
  press(/^Speed and trainer/);
  const rail = document.querySelector('.speed-rail') as HTMLElement;
  rail.getBoundingClientRect = () => new DOMRect(0, 0, 48, 100);
  for (const [type, y] of [['down', 50], ['move', 25], ['up', 25]] as const) {
    const event = new MouseEvent(`pointer${type}`, { bubbles: true, cancelable: true, clientX: 20, clientY: y, button: 0 });
    Object.defineProperties(event, { pointerId: { value: 1 }, pointerType: { value: 'touch' } });
    fireEvent(rail.parentElement as HTMLElement, event);
  }
  expect(big()).toBe('75 %');
  expect(library.update).toHaveBeenLastCalledWith(expect.objectContaining({ lastPercent: 75 }));
});
