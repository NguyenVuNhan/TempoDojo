import { fitStaff } from './fit';

const fit = (beats: number, slotsPerBeat: number, width: number, height: number) =>
  fitStaff({
    beats,
    width,
    height,
    lineWidth: (b) => b * slotsPerBeat * 40 + 40,
    lineHeight: 140,
    gap: 10,
    maxScale: 2,
  });

describe('fitStaff', () => {
  it('keeps a bar on one line when there is width for it', () => {
    expect(fit(4, 4, 1100, 500)).toMatchObject({ beatsPerLine: 4, lines: 1 });
  });

  it('breaks a long bar on a phone, and draws it far larger than on one line', () => {
    const f = fit(4, 4, 352, 440);
    expect(f).toMatchObject({ beatsPerLine: 2, lines: 2 });
    expect(f.scale).toBeGreaterThan((352 / 680) * 1.5);
  });

  it('does not break when the box is too short to gain from it', () => {
    expect(fit(2, 4, 352, 150)).toMatchObject({ lines: 1 });
  });

  it('splits an odd bar between beats, and always fits the box', () => {
    const f = fit(5, 4, 352, 440);
    expect(f.beatsPerLine * f.lines).toBeGreaterThanOrEqual(5);
    expect(f.scale * (f.beatsPerLine * 160 + 40)).toBeLessThanOrEqual(352.01);
    expect(f.scale * (f.lines * 140 + (f.lines - 1) * 10)).toBeLessThanOrEqual(440.01);
  });

  it('draws one line at natural size before the box is measured', () => {
    expect(fit(4, 4, 0, 0)).toEqual({ beatsPerLine: 4, lines: 1, scale: 1 });
  });
});
