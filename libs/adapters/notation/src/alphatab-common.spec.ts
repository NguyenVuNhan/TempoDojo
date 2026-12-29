import * as alphaTab from '@coderline/alphatab';
import { applyScoreColors, HIDDEN_INFO_ELEMENTS, hideNotationElements, parseCssColor } from './alphatab-common';

describe('alphatab-common', () => {
  it('parseCssColor handles hex, rgb, rgba and rejects empty strings', () => {
    expect(parseCssColor('#5a5a5a')).toMatchObject({ r: 0x5a, g: 0x5a, b: 0x5a, a: 255 });
    expect(parseCssColor('#abc')).toMatchObject({ r: 0xaa, g: 0xbb, b: 0xcc, a: 255 });
    expect(parseCssColor('rgb(10, 20, 30)')).toMatchObject({ r: 10, g: 20, b: 30, a: 255 });
    expect(parseCssColor('rgba(200, 255, 0, 0.5)')).toMatchObject({ r: 200, g: 255, b: 0 });
    expect(parseCssColor('   ')).toBeNull();
  });

  it('applyScoreColors configures alphaTab display resources without reading DOM styles', () => {
    const settings = new alphaTab.Settings();
    applyScoreColors(settings, {
      note: '#f4f4f4',
      staffLine: '#5a5a5a',
      barLine: '#b0b0b0',
      barNumber: '#cccccc',
    });
    expect(settings.display.resources.mainGlyphColor).toMatchObject({ r: 0xf4, g: 0xf4, b: 0xf4 });
    expect(settings.display.resources.staffLineColor).toMatchObject({ r: 0x5a, g: 0x5a, b: 0x5a });
    expect(settings.display.resources.barSeparatorColor).toMatchObject({ r: 0xb0, g: 0xb0, b: 0xb0 });
    expect(settings.display.resources.barNumberColor).toMatchObject({ r: 0xcc, g: 0xcc, b: 0xcc });
  });

  it('hideNotationElements disables each listed element', () => {
    const settings = new alphaTab.Settings();
    hideNotationElements(settings, HIDDEN_INFO_ELEMENTS);
    for (const element of HIDDEN_INFO_ELEMENTS) {
      expect(settings.notation.elements.get(element)).toBe(false);
    }
  });
});
