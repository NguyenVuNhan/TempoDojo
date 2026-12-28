import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fireEvent, render, screen } from '@testing-library/react';
import { SongBar, type SongBarProps } from './SongBar';

const css = readFileSync(resolve(import.meta.dirname, 'song-player.css'), 'utf8');

const baseProps = (patch: Partial<SongBarProps> = {}): SongBarProps => ({
  playing: false,
  onToggle: vi.fn(),
  loopOn: false,
  loopDisabled: false,
  onLoop: vi.fn(),
  percent: 100,
  onSpeed: vi.fn(),
  onOptions: vi.fn(),
  ...patch,
});

describe('SongBar', () => {
  it('keeps the original single row unchanged without onDrums', () => {
    const props = baseProps();
    const { container } = render(<SongBar {...props} />);

    const dock = container.querySelector('section.song-dock');
    expect(dock?.classList.contains('song-dock--split')).toBe(false);
    expect(container.querySelector('.song-dock-row--split')).toBeNull();
    expect(container.querySelector('.song-dock-actions')).toBeNull();

    expect(screen.getByRole('button', { name: 'Play' })).toBeTruthy();
    expect(screen.getByRole('checkbox', { name: 'Loop' })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Speed/ })).toBeTruthy();
    expect(screen.getByTestId('song-percent').textContent).toBe('100 %');
    expect(screen.getByRole('button', { name: 'Song options' })).toBeTruthy();
    expect(screen.queryByRole('checkbox', { name: 'Drums' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Click' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Sounds' })).toBeNull();
    expect(screen.queryByText('More')).toBeNull();
  });

  it('shows two rows with Play over equal action buttons when onDrums is provided', () => {
    const props = baseProps({
      drums: false,
      onDrums: vi.fn(),
      click: true,
      onClickTrack: vi.fn(),
      onSounds: vi.fn(),
      percent: 75,
      loopOn: true,
    });
    const { container } = render(<SongBar {...props} />);

    const dock = container.querySelector('section.song-dock');
    expect(dock?.classList.contains('song-dock--split')).toBe(true);

    const row = container.querySelector('.song-dock-row.song-dock-row--split');
    expect(row).not.toBeNull();

    const play = screen.getByRole('button', { name: 'Play' });
    const actions = container.querySelector('.song-dock-actions');
    expect(actions).not.toBeNull();
    if (!actions) throw new Error('expected .song-dock-actions');
    expect(row?.firstElementChild).toBe(play);
    expect(row?.children[1]).toBe(actions);

    // Order of the six equal buttons below Play: Loop, Drums, Click, Speed, Sounds, More.
    const labels = [...actions.children].map((el) => el.querySelector('.song-dock-label')?.textContent);
    expect(labels).toEqual(['Loop', 'Drums', 'Click', 'Speed', 'Sounds', 'More']);

    // Names and roles expected by existing and new tests.
    const loop = screen.getByRole('checkbox', { name: 'Loop' });
    const drums = screen.getByRole('checkbox', { name: 'Drums' });
    const click = screen.getByRole('button', { name: 'Click' });
    const speed = screen.getByRole('button', { name: /^Speed/ });
    const sounds = screen.getByRole('button', { name: 'Sounds' });
    const options = screen.getByRole('button', { name: 'Song options' });

    expect(loop).toHaveProperty('checked', true);
    expect(drums).toHaveProperty('checked', false);
    expect(drums.closest('label')?.className).toBe('check song-dock-drums');
    expect(click.getAttribute('aria-pressed')).toBe('true');
    expect(speed.getAttribute('aria-haspopup')).toBe('dialog');
    expect(screen.getByTestId('song-percent').textContent).toBe('75 %');
    expect(sounds.getAttribute('aria-haspopup')).toBe('dialog');
    expect(options.getAttribute('aria-haspopup')).toBe('dialog');

    // Every icon button has a 24x24 aria-hidden inline SVG above its label; Speed has percent above Speed.
    const loopLabel = loop.closest('label');
    const drumsLabel = drums.closest('label');
    if (!loopLabel || !drumsLabel) throw new Error('expected checkbox labels');
    for (const el of [loopLabel, drumsLabel, click, sounds, options]) {
      const svg = el.querySelector('svg');
      const label = el.querySelector('.song-dock-label');
      expect(svg?.getAttribute('viewBox')).toBe('0 0 24 24');
      expect(svg?.getAttribute('aria-hidden')).toBe('true');
      if (!svg || !label) throw new Error('expected svg and label');
      expect(svg.compareDocumentPosition(label) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    const percentEl = screen.getByTestId('song-percent');
    const speedLabel = speed.querySelector('.song-dock-label');
    if (!speedLabel) throw new Error('expected speed label');
    expect(percentEl.compareDocumentPosition(speedLabel) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('omits Click without onClickTrack and Sounds without onSounds', () => {
    const props = baseProps({ drums: false, onDrums: vi.fn() });
    const { container } = render(<SongBar {...props} />);
    const actions = container.querySelector('.song-dock-actions');
    if (!actions) throw new Error('expected .song-dock-actions');

    expect([...actions.children].map((el) => el.querySelector('.song-dock-label')?.textContent)).toEqual([
      'Loop',
      'Drums',
      'Speed',
      'More',
    ]);
    expect(screen.queryByRole('button', { name: 'Click' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Sounds' })).toBeNull();
  });

  it('wires every button and switch in the split bar', () => {
    const onToggle = vi.fn();
    const onLoop = vi.fn();
    const onDrums = vi.fn();
    const onClickTrack = vi.fn();
    const onSpeed = vi.fn();
    const onSounds = vi.fn();
    const onOptions = vi.fn();
    const onExitFill = vi.fn();

    const { rerender } = render(
      <SongBar
        {...baseProps({
          playing: false,
          onToggle,
          loopOn: false,
          onLoop,
          drums: false,
          onDrums,
          click: false,
          onClickTrack,
          onSpeed,
          onSounds,
          onOptions,
          onExitFill,
        })}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    expect(onToggle).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('checkbox', { name: 'Loop' }));
    expect(onLoop).toHaveBeenCalledWith(true);

    fireEvent.click(screen.getByRole('checkbox', { name: 'Drums' }));
    expect(onDrums).toHaveBeenCalledWith(true);

    const clickBtn = screen.getByRole('button', { name: 'Click' });
    expect(clickBtn.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(clickBtn);
    expect(onClickTrack).toHaveBeenCalledWith(true);

    fireEvent.click(screen.getByRole('button', { name: /^Speed/ }));
    expect(onSpeed).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Sounds' }));
    expect(onSounds).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Song options' }));
    expect(onOptions).toHaveBeenCalledTimes(1);

    const exit = screen.getByRole('button', { name: 'Exit fill screen' });
    expect(exit.textContent).toBe('Exit');
    expect(exit.className).toBe('song-dock-button song-dock-exit');
    fireEvent.click(exit);
    expect(onExitFill).toHaveBeenCalledTimes(1);

    rerender(
      <SongBar
        {...baseProps({
          playing: true,
          onToggle,
          loopOn: true,
          loopDisabled: true,
          onLoop,
          drums: true,
          onDrums,
          click: true,
          onClickTrack,
          onSpeed,
          onSounds,
          onOptions,
        })}
      />,
    );
    expect(screen.getByRole('button', { name: 'Stop' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('checkbox', { name: 'Loop' })).toHaveProperty('disabled', true);
    expect(screen.getByRole('checkbox', { name: 'Drums' })).toHaveProperty('checked', true);
    expect(screen.getByRole('button', { name: 'Click' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Click' }));
    expect(onClickTrack).toHaveBeenLastCalledWith(false);
  });

  it('defines two-row mobile, 320px fit, 12px labels, green active state, and one-row wide/landscape CSS', () => {
    expect(css).toMatch(/\.song-dock-row--split\b/);
    expect(css).toMatch(/\.song-dock-actions\b[^}]*grid-auto-columns:\s*minmax\(48px,\s*1fr\)/s);
    expect(css).toMatch(/\.song-dock-label\b[^}]*0\.75rem/s);
    expect(css).toMatch(/\.song-dock-actions\s+svg\b[^}]*width:\s*24px[^}]*height:\s*24px[^}]*stroke:\s*currentColor[^}]*stroke-width:\s*2/s);
    expect(css).toMatch(/\[aria-pressed='true'\][^}]*background:\s*var\(--lime\)/s);
    expect(css).toMatch(/@media\s*\(min-width:\s*640px\)\s*,\s*\(orientation:\s*landscape\)[^]*\.song-dock-row--split\b[^}]*flex-wrap:\s*nowrap/s);
    expect(css).toMatch(/@media\s*\(min-width:\s*640px\)\s*,\s*\(orientation:\s*landscape\)[^]*\.song-dock-actions\b[^}]*display:\s*contents/s);
    expect(css).toMatch(/@media\s*\(max-width:\s*359px\)[^]*\.song-dock--split\b[^}]*padding-inline:\s*6px/s);
  });
});
