/// <reference types="node" />
// The owner, 1 January 2027: Drums and the sections easy to see, the menu in the corner, a compact loop.
import { readFileSync } from 'node:fs';
import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { SongStem } from '@tempodojo/core-songlab';
import { FakeEngine } from '../metronome/test-utils';
import { FillBar, type FillBarProps } from './FillBar';
import { loopWords } from './loop-words';
import { fakeFactories, memorySongRepos, songRow } from './test-utils';
import { useSongs } from './useSongs';
import { YoutubePlayerScreen, type YoutubePlayerScreenProps } from './YoutubePlayerScreen';

const css = readFileSync('src/songs/fill-screen.css', 'utf8');
const noop = () => undefined;
const verse = { id: 'v', title: 'Verse 1', start: 0, end: 20, own: true };
const bar = (props: Partial<FillBarProps> = {}) =>
  render(
    <FillBar playing={false} onToggle={noop} loopOn={false} onLoop={noop} onExit={noop} onSettings={noop} {...props} />,
  );
const button = (name: string) => screen.getByRole('button', { name });

afterEach(cleanup);

describe('Drums', () => {
  it('carries its word, switches with one tap, and is crossed out while off', () => {
    const onDrums = vi.fn();
    const { rerender } = bar({ drums: false, onDrums });
    expect(button('Drums').textContent).toBe('Drums');
    expect(button('Drums').querySelector('.fill-off')).not.toBeNull();
    fireEvent.click(button('Drums'));
    expect(onDrums).toHaveBeenCalledWith(true);
    rerender(
      <FillBar
        playing={false}
        onToggle={noop}
        loopOn={false}
        onLoop={noop}
        onExit={noop}
        onSettings={noop}
        drums
        onDrums={onDrums}
      />,
    );
    expect(button('Drums').getAttribute('aria-pressed')).toBe('true');
    expect(button('Drums').querySelector('.fill-off')).toBeNull();
  });

  it('is solid with black text while on, like every switch', () => {
    expect(css).toMatch(/\[aria-pressed='true'\] \.fill-face\s*\{[^}]*background: var\(--lime\);[^}]*color: #000;/s);
  });
});

describe('the section control', () => {
  it('shows an arrow beside the name, outside the name itself', () => {
    bar({ sections: [verse], onSection: noop });
    const name = button('All sections');
    expect(name.textContent).toBe('Verse 1');
    expect(name.querySelector('span svg')).toBeNull();
    expect(name.querySelector('svg')).not.toBeNull();
    fireEvent.click(name);
    expect(screen.getByRole('group', { name: 'Sections' })).toBeTruthy();
  });

  it('leads to the sections sheet when the song has none', () => {
    const onAddSection = vi.fn();
    bar({ sections: [], onAddSection });
    expect(screen.queryByRole('button', { name: 'All sections' })).toBeNull();
    fireEvent.click(button('Add section'));
    expect(onAddSection).toHaveBeenCalledOnce();
  });

  it('does not offer to add one beside the sections there are', () => {
    bar({ sections: [verse], onAddSection: noop });
    expect(screen.queryByRole('button', { name: 'Add section' })).toBeNull();
  });
});

describe('the loop', () => {
  const words = (a: number | null, b: number | null, dragged?: { a: number; b: number }) => {
    const { container } = render(<p>{loopWords(a, b, dragged)}</p>);
    return container.textContent;
  };

  it('says as little as it can', () => {
    expect(words(null, null)).toBe('Tap A then B');
    expect(words(25, null)).toBe('0:25 – tap B');
    expect(words(25, 33)).toBe('0:25–0:33');
    expect(words(25, 33, { a: 25, b: 50 })).toBe('0:25–0:50');
  });

  it('draws the two brackets to tap as they stand on the line', () => {
    const { container } = render(<p>{loopWords(null, null)}</p>);
    expect(container.querySelectorAll('svg[aria-hidden="true"]')).toHaveLength(2);
  });

  it('is one button with the times in it, and x beside it', () => {
    const onLoop = vi.fn();
    bar({ loopOn: true, onLoop, loopText: loopWords(25, 33), onRemoveLoop: noop });
    const group = document.querySelector('.fill-loop') as HTMLElement;
    expect(within(group).getAllByRole('button')).toEqual([button('Loop'), button('Remove loop')]);
    const loop = button('Loop');
    expect(loop.textContent).toBe('0:25–0:33');
    expect(document.getElementById(loop.getAttribute('aria-describedby') ?? '')?.textContent).toBe('0:25–0:33');
    fireEvent.click(within(loop).getByText('0:25–0:33'));
    expect(onLoop).toHaveBeenCalledWith(false);
  });

  it('keeps the hint readable while there is no loop to switch', () => {
    expect(css).toMatch(/\.fill-loop \.fill-btn--toggle:disabled\s*\{[^}]*opacity: 1;/s);
  });
});

describe('All settings', () => {
  it('stands 14 px from the top and 16 px from the left, on video too', () => {
    expect(css).toMatch(/\n\.fill-strip\s*\{[^}]*top: calc\(14px \+ var\(--fill-safe-top\)\);/s);
    expect(css).toMatch(/\n\.fill-left\s*\{[^}]*left: calc\(16px \+ var\(--fill-safe-left\)\);/s);
  });

  it('has a dark ground, so YouTube’s title behind it does not disturb it', () => {
    expect(css).toMatch(/\.fill-btn--settings[^{]*\{[^}]*background: rgb\(0 0 0 \/ 0\.85\);/s);
  });
});

describe('after the critique', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());
  const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms));
  const said = () => document.querySelector('.fill-access[aria-live]')?.textContent;
  const props = (patch: Partial<FillBarProps>): FillBarProps => ({
    playing: false,
    onToggle: noop,
    loopOn: false,
    loopDisabled: true,
    onLoop: noop,
    onExit: noop,
    onSettings: noop,
    ...patch,
  });

  it('sets the start, then the end, with the Loop button too, and says so', () => {
    const onMark = vi.fn();
    const { rerender } = render(<FillBar {...props({ points: { a: null, b: null }, onMark })} />);
    fireEvent.click(button('Loop'));
    expect(onMark).toHaveBeenLastCalledWith('a');
    rerender(<FillBar {...props({ points: { a: 5, b: null }, onMark })} />);
    expect(said()).toBe('Loop start set');
    fireEvent.click(button('Loop'));
    expect(onMark).toHaveBeenLastCalledWith('b');
    const onLoop = vi.fn();
    rerender(<FillBar {...props({ points: { a: 5, b: 9 }, onMark, onLoop, loopOn: true, loopDisabled: false })} />);
    expect(said()).toBe('Loop set');
    fireEvent.click(button('Loop'));
    expect(onMark).toHaveBeenCalledTimes(2);
    expect(onLoop).toHaveBeenCalledWith(false);
  });

  it('offers a removed loop back for six seconds', () => {
    const onUndoLoop = vi.fn();
    const all = props({ points: { a: 5, b: 9 }, loopOn: true, onRemoveLoop: noop, onUndoLoop });
    render(<FillBar {...all} />);
    fireEvent.click(button('Remove loop'));
    expect(screen.getByText('Loop removed.')).toBeTruthy();
    fireEvent.click(button('Undo'));
    expect(onUndoLoop).toHaveBeenCalledWith({ start: 5, end: 9, on: true });
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
    fireEvent.click(button('Remove loop'));
    wait(6000);
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
  });

  it('offers a loop of your own back when a section took its place, not one section for another', () => {
    const chorus = { id: 'c', title: 'Chorus', start: 20, end: 40, own: true };
    function Player(transport: Partial<FillBarProps>) {
      const [points, setPoints] = useState({ a: 5, b: 9 });
      return <FillBar {...props(transport)} sections={[verse, chorus]} points={points}
        onSection={(a, b) => setPoints({ a, b })} onUndoLoop={noop} />;
    }
    const { rerender } = render(<Player />);
    const choose = (title = /^Chorus/) => {
      fireEvent.click(button('All sections'));
      wait(400);
      fireEvent.click(screen.getByRole('button', { name: title }), { detail: 1 });
      // List waits 4 s for a second tap before closing and offering Undo.
      wait(4000);
    };
    choose();
    expect(screen.getByText('Loop replaced.')).toBeTruthy();
    rerender(<Player held playing drums percent={75} />);
    wait(5000);
    rerender(<Player time={90} />);
    expect(button('Undo')).toBeTruthy();
    choose(/^Verse/);
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
  });

  it('ignores the second tap of a double tap on the name, and takes the keyboard at once', () => {
    const onSection = vi.fn();
    bar({ sections: [verse], onSection });
    fireEvent.click(button('All sections'));
    const row = () => within(screen.getByRole('group', { name: 'Sections' })).getByRole('button');
    wait(150);
    fireEvent.click(row(), { detail: 1 });
    expect(onSection).not.toHaveBeenCalled();
    fireEvent.click(row(), { detail: 0 });
    expect(onSection).toHaveBeenCalledOnce();
  });

  it('marks the row that loops', () => {
    bar({ sections: [verse], onSection: noop, loop: { start: 0, end: 20 } });
    fireEvent.click(button('All sections'));
    expect(screen.getByRole('img', { name: 'looping' })).toBeTruthy();
  });

  it('shows a speed that is not 100 % beside the menu, and reads the section now', () => {
    const { rerender } = render(<FillBar {...props({ percent: 70, sections: [verse] })} />);
    expect(button('All settings').textContent).toBe('70 %');
    expect(document.getElementById(button('All sections').getAttribute('aria-describedby') ?? '')?.textContent).toBe(
      'Verse 1',
    );
    rerender(<FillBar {...props({ percent: 100 })} />);
    expect(button('All settings').textContent).toBe('');
  });
});

describe('a YouTube song that is not split', () => {
  async function open(patch: Partial<YoutubePlayerScreenProps> = {}, stem: SongStem | null = null) {
    const song = songRow('s', { kind: 'youtube', youtubeId: 'dQw4w9WgXcQ', bpm: 120, stem });
    const { repos } = memorySongRepos([song]);
    const { factories } = fakeFactories();
    function Practice() {
      const library = useSongs(repos, factories.probeScore);
      if (!library.loaded) return null;
      return (
        <YoutubePlayerScreen
          song={song}
          library={library}
          players={factories}
          engine={new FakeEngine()}
          pollMs={10}
          exercises={[]}
          onBack={noop}
          onOpenExercise={noop}
          {...patch}
        />
      );
    }
    render(<Practice />);
    fireEvent.click(await screen.findByRole('button', { name: 'Fill screen' }));
    await screen.findByRole('button', { name: 'Add section' });
  }
  const finding = { found: null, change: noop, undo: noop, right: noop, look: noop };

  it('has no dead Drums button; All settings says why', async () => {
    await open();
    expect(screen.queryByRole('button', { name: 'Drums' })).toBeNull();
    fireEvent.click(button('All settings'));
    expect(screen.getByText('The drums are part of this video and can’t be switched off.')).toBeTruthy();
  });

  it('points to the song list where STEM can take the drums out', async () => {
    await open({ finding });
    fireEvent.click(button('All settings'));
    expect(screen.getByText(/choose Take out the drums in the song list/)).toBeTruthy();
  });

  it('says nothing about it when a note already does, or the drums are out', async () => {
    await open({ finding, note: <p>Busy</p> });
    fireEvent.click(button('All settings'));
    expect(screen.queryByText(/switch the drums off/)).toBeNull();
    cleanup();
    await open({ finding }, { id: 'x', drums: false, ready: true });
    fireEvent.click(button('All settings'));
    expect(screen.queryByText(/switch the drums off/)).toBeNull();
  });

  it('opens the sections sheet from Add section, and puts the focus back', async () => {
    await open();
    fireEvent.click(button('Add section'));
    expect(screen.getByRole('dialog', { name: 'Sections' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add section' })).toBeNull();
    fireEvent.click(button('Done'));
    expect(button('Add section')).toBeTruthy();
    expect(document.activeElement).toBe(button('All settings'));
  });
});
