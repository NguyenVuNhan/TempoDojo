import { fireEvent, render, screen } from '@testing-library/react';
import { DEFAULT_MIX, type SongMix } from '@tempodojo/core-songlab';
import { SoundsSheet, type SoundsSheetProps } from './SoundsSheet';

const setup = (patch: Partial<SoundsSheetProps> = {}) => {
  const props: SoundsSheetProps = {
    open: true,
    onClose: vi.fn(),
    mix: DEFAULT_MIX,
    drums: true,
    hasBeats: true,
    onPreview: vi.fn(),
    onChange: vi.fn(),
    onDrums: vi.fn(),
    ...patch,
  };
  const view = render(<SoundsSheet {...props} />);
  return { props, ...view };
};

const slider = (name: string) => screen.getByRole('slider', { name }) as HTMLInputElement;
const muteBtn = (name: string) => screen.getByRole('button', { name: `Mute ${name}` });

describe('SoundsSheet', () => {
  it('renders nothing when closed', () => {
    setup({ open: false });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('lists all six parts, Click with its note, and Reset', () => {
    setup();
    expect(screen.getByRole('dialog', { name: 'Sounds' })).toBeTruthy();

    const sliders = screen.getAllByRole('slider');
    expect(sliders.map((el) => el.getAttribute('aria-label') || document.querySelector(`label[for="${el.id}"]`)?.textContent)).toEqual([
      'Vocals',
      'Drums',
      'Bass',
      'Guitar',
      'Piano',
      'Other',
      'Click',
    ]);

    for (const el of sliders) {
      expect(el.getAttribute('type')).toBe('range');
      expect(el.getAttribute('min')).toBe('0');
      expect(el.getAttribute('max')).toBe('100');
      expect(el.getAttribute('step')).toBe('5');
    }

    expect(screen.getByText("The click follows the song's own beat, also when it is slowed down.")).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Reset' })).toBeTruthy();
  });

  it('defaults missing part levels to 100 and reflects click off in DEFAULT_MIX', () => {
    setup({ mix: DEFAULT_MIX, drums: true });

    for (const name of ['Vocals', 'Drums', 'Bass', 'Guitar', 'Piano', 'Other']) {
      const el = slider(name);
      expect(el.value).toBe('100');
      expect(el.getAttribute('aria-valuetext')).toBe('100 %');
      expect(muteBtn(name).getAttribute('aria-pressed')).toBe('false');
    }

    const click = slider('Click');
    expect(click.value).toBe('0');
    expect(click.getAttribute('aria-valuetext')).toBe('Muted');
    expect(muteBtn('Click').getAttribute('aria-pressed')).toBe('true');
  });

  it('shows stored levels and active click state', () => {
    const mix: SongMix = {
      levels: { vocals: 90, drums: 75, bass: 85, guitar: 70, piano: 80, other: 0 },
      click: true,
      clickLevel: 60,
    };
    setup({ mix, drums: true });

    expect(slider('Vocals').value).toBe('90');
    expect(slider('Vocals').getAttribute('aria-valuetext')).toBe('90 %');
    expect(slider('Drums').value).toBe('75');
    expect(slider('Bass').value).toBe('85');
    expect(slider('Bass').getAttribute('aria-valuetext')).toBe('85 %');
    expect(slider('Guitar').value).toBe('70');
    expect(slider('Piano').value).toBe('80');
    expect(slider('Other').value).toBe('0');
    expect(slider('Other').getAttribute('aria-valuetext')).toBe('Muted');
    expect(muteBtn('Other').getAttribute('aria-pressed')).toBe('true');
    expect(slider('Click').value).toBe('60');
    expect(slider('Click').getAttribute('aria-valuetext')).toBe('60 %');
    expect(muteBtn('Click').getAttribute('aria-pressed')).toBe('false');
  });

  it('clamps out-of-range and ignores non-finite levels', () => {
    const mix: SongMix = {
      levels: { vocals: 140, bass: -10, guitar: Number.NaN, piano: Number.POSITIVE_INFINITY },
      click: true,
      clickLevel: 120,
    };
    setup({ mix });

    expect(slider('Vocals').value).toBe('100');
    expect(slider('Bass').value).toBe('0');
    expect(slider('Bass').getAttribute('aria-valuetext')).toBe('Muted');
    expect(slider('Guitar').value).toBe('100');
    expect(slider('Piano').value).toBe('100');
    expect(slider('Click').value).toBe('100');
  });

  it('replaces the Click row with a note when there are no beats', () => {
    setup({ hasBeats: false });
    expect(screen.queryByRole('slider', { name: 'Click' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Mute Click' })).toBeNull();
    expect(screen.queryByText("The click follows the song's own beat, also when it is slowed down.")).toBeNull();
    expect(screen.getByText('STEM found no beats in this song, so there is no click.')).toBeTruthy();
  });

  it('calls onPreview while sliding and onChange once on release or key press', () => {
    const mix: SongMix = { levels: { vocals: 90 }, click: true, clickLevel: 60 };
    const { props } = setup({ mix });
    const vocals = slider('Vocals');

    fireEvent.input(vocals, { target: { value: '50' } });
    expect(vocals.value).toBe('50');
    expect(vocals.getAttribute('aria-valuetext')).toBe('50 %');
    expect(props.onPreview).toHaveBeenLastCalledWith({
      levels: { vocals: 50 },
      click: true,
      clickLevel: 60,
    });
    expect(props.onChange).not.toHaveBeenCalled();

    fireEvent.input(vocals, { target: { value: '0' } });
    expect(vocals.getAttribute('aria-valuetext')).toBe('Muted');
    expect(props.onPreview).toHaveBeenCalledTimes(2);
    expect(props.onChange).not.toHaveBeenCalled();

    // Real browsers fire pointerUp followed by native change; onChange must fire only once.
    fireEvent.pointerUp(vocals);
    fireEvent.change(vocals, { target: { value: '0' } });
    expect(props.onChange).toHaveBeenCalledTimes(1);
    expect(props.onChange).toHaveBeenCalledWith({
      levels: { vocals: 0 },
      click: true,
      clickLevel: 60,
    });

    // Keyboard adjustment commits once on keyUp.
    fireEvent.input(vocals, { target: { value: '35' } });
    fireEvent.keyUp(vocals, { key: 'ArrowRight' });
    fireEvent.change(vocals, { target: { value: '35' } });
    expect(props.onChange).toHaveBeenCalledTimes(2);
    expect(props.onChange).toHaveBeenLastCalledWith({
      levels: { vocals: 35 },
      click: true,
      clickLevel: 60,
    });
  });

  it('commits once on a direct change event', () => {
    const mix: SongMix = { levels: { bass: 80 }, click: false, clickLevel: 60 };
    const { props } = setup({ mix });
    const bass = slider('Bass');

    fireEvent.change(bass, { target: { value: '40' } });
    expect(props.onChange).toHaveBeenCalledTimes(1);
    expect(props.onChange).toHaveBeenCalledWith({
      levels: { bass: 40 },
      click: false,
      clickLevel: 60,
    });
  });

  it('mutes a part to 0 and remembers its old level while open, clearing memory on close', () => {
    let mix: SongMix = { levels: { vocals: 75 }, click: false, clickLevel: 60 };
    const onChange = vi.fn((next: SongMix) => {
      mix = next;
    });
    const { rerender } = setup({ mix, onChange });

    fireEvent.click(muteBtn('Vocals'));
    expect(onChange).toHaveBeenLastCalledWith({ levels: { vocals: 0 }, click: false, clickLevel: 60 });

    rerender(<SoundsSheet open mix={mix} drums hasBeats onPreview={vi.fn()} onChange={onChange} onDrums={vi.fn()} onClose={vi.fn()} />);
    expect(slider('Vocals').value).toBe('0');
    expect(slider('Vocals').getAttribute('aria-valuetext')).toBe('Muted');
    expect(muteBtn('Vocals').getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(muteBtn('Vocals'));
    expect(onChange).toHaveBeenLastCalledWith({ levels: { vocals: 75 }, click: false, clickLevel: 60 });

    // Mute again, close the sheet, reopen: remembered level is gone so unmute gives 100.
    rerender(<SoundsSheet open mix={mix} drums hasBeats onPreview={vi.fn()} onChange={onChange} onDrums={vi.fn()} onClose={vi.fn()} />);
    fireEvent.click(muteBtn('Vocals'));
    rerender(<SoundsSheet open={false} mix={mix} drums hasBeats onPreview={vi.fn()} onChange={onChange} onDrums={vi.fn()} onClose={vi.fn()} />);
    rerender(<SoundsSheet open mix={mix} drums hasBeats onPreview={vi.fn()} onChange={onChange} onDrums={vi.fn()} onClose={vi.fn()} />);

    fireEvent.click(muteBtn('Vocals'));
    expect(onChange).toHaveBeenLastCalledWith({ levels: { vocals: 100 }, click: false, clickLevel: 60 });
  });

  it('unmutes a part that began at 0 to 100', () => {
    const mix: SongMix = { levels: { guitar: 0 }, click: false, clickLevel: 60 };
    const { props } = setup({ mix });

    fireEvent.click(muteBtn('Guitar'));
    expect(props.onChange).toHaveBeenCalledWith({ levels: { guitar: 100 }, click: false, clickLevel: 60 });
  });

  it('uses the drums switch for Drums mute and turns drums on when sliding above 0', () => {
    const mix: SongMix = { levels: { drums: 80 }, click: false, clickLevel: 60 };
    const { props, rerender } = setup({ mix, drums: true });

    expect(slider('Drums').value).toBe('80');
    expect(muteBtn('Drums').getAttribute('aria-pressed')).toBe('false');

    fireEvent.click(muteBtn('Drums'));
    expect(props.onDrums).toHaveBeenCalledWith(false);
    expect(props.onChange).not.toHaveBeenCalled();

    rerender(<SoundsSheet open mix={mix} drums={false} hasBeats onPreview={props.onPreview} onChange={props.onChange} onDrums={props.onDrums} onClose={props.onClose} />);
    expect(slider('Drums').value).toBe('0');
    expect(slider('Drums').getAttribute('aria-valuetext')).toBe('Muted');
    expect(muteBtn('Drums').getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(muteBtn('Drums'));
    expect(props.onDrums).toHaveBeenLastCalledWith(true);

    // Moving Drums slider above 0 turns drums on.
    fireEvent.input(slider('Drums'), { target: { value: '45' } });
    expect(props.onDrums).toHaveBeenLastCalledWith(true);
    expect(props.onPreview).toHaveBeenLastCalledWith({ levels: { drums: 45 }, click: false, clickLevel: 60 });
    fireEvent.pointerUp(slider('Drums'));
    expect(props.onChange).toHaveBeenLastCalledWith({ levels: { drums: 45 }, click: false, clickLevel: 60 });
  });

  it('restores Drums level to 100 when unmuting drums that were at 0', () => {
    const mix: SongMix = { levels: { drums: 0 }, click: false, clickLevel: 60 };
    const { props } = setup({ mix, drums: false });

    fireEvent.click(muteBtn('Drums'));
    expect(props.onDrums).toHaveBeenCalledWith(true);
    expect(props.onChange).toHaveBeenCalledWith({ levels: { drums: 100 }, click: false, clickLevel: 60 });
  });

  it('keeps drums on when sliding Drums down to 0', () => {
    const mix: SongMix = { levels: { drums: 80 }, click: false, clickLevel: 60 };
    const { props } = setup({ mix, drums: true });

    fireEvent.input(slider('Drums'), { target: { value: '0' } });
    fireEvent.pointerUp(slider('Drums'));
    expect(props.onDrums).not.toHaveBeenCalled();
    expect(props.onChange).toHaveBeenLastCalledWith({ levels: { drums: 0 }, click: false, clickLevel: 60 });
  });

  it('uses the click switch for Click mute and preserves clickLevel', () => {
    let mix: SongMix = { levels: {}, click: true, clickLevel: 65 };
    const onChange = vi.fn((next: SongMix) => {
      mix = next;
    });
    const onPreview = vi.fn();
    const { rerender } = setup({ mix, onChange, onPreview });

    expect(slider('Click').value).toBe('65');
    fireEvent.click(muteBtn('Click'));
    expect(onChange).toHaveBeenLastCalledWith({ levels: {}, click: false, clickLevel: 65 });

    rerender(<SoundsSheet open mix={mix} drums hasBeats onPreview={onPreview} onChange={onChange} onDrums={vi.fn()} onClose={vi.fn()} />);
    expect(slider('Click').value).toBe('0');
    expect(slider('Click').getAttribute('aria-valuetext')).toBe('Muted');
    expect(muteBtn('Click').getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(muteBtn('Click'));
    expect(onChange).toHaveBeenLastCalledWith({ levels: {}, click: true, clickLevel: 65 });

    // Moving Click slider above 0 while off turns click on.
    mix = { levels: {}, click: false, clickLevel: 65 };
    rerender(<SoundsSheet open mix={mix} drums hasBeats onPreview={onPreview} onChange={onChange} onDrums={vi.fn()} onClose={vi.fn()} />);
    fireEvent.input(slider('Click'), { target: { value: '40' } });
    expect(onPreview).toHaveBeenLastCalledWith({ levels: {}, click: true, clickLevel: 40 });
    fireEvent.pointerUp(slider('Click'));
    expect(onChange).toHaveBeenLastCalledWith({ levels: {}, click: true, clickLevel: 40 });
  });

  it('restores Click level to 100 when unmuting click that was at 0', () => {
    const mix: SongMix = { levels: {}, click: false, clickLevel: 0 };
    const { props } = setup({ mix });

    fireEvent.click(muteBtn('Click'));
    expect(props.onChange).toHaveBeenCalledWith({ levels: {}, click: true, clickLevel: 100 });
  });

  it('resets to DEFAULT_MIX without changing drums', () => {
    const mix: SongMix = { levels: { vocals: 40, drums: 20 }, click: true, clickLevel: 85 };
    const { props } = setup({ mix, drums: false });

    fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
    expect(props.onChange).toHaveBeenCalledWith(DEFAULT_MIX);
    expect(props.onDrums).not.toHaveBeenCalled();
  });

  it('renders 24x24 aria-hidden stroke icons and closes on Done or Escape', () => {
    const { props } = setup();
    const icons = screen.getByRole('dialog').querySelectorAll('svg');
    expect(icons.length).toBe(7);
    for (const icon of icons) {
      expect(icon.getAttribute('width')).toBe('24');
      expect(icon.getAttribute('height')).toBe('24');
      expect(icon.getAttribute('viewBox')).toBe('0 0 24 24');
      expect(icon.getAttribute('aria-hidden')).toBe('true');
      expect(icon.getAttribute('stroke')).toBe('currentColor');
      expect(icon.getAttribute('stroke-width')).toBe('2');
    }

    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(props.onClose).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(props.onClose).toHaveBeenCalledTimes(2);
  });
});
