// @vitest-environment jsdom
import { vi } from 'vitest';
import {
  buildSheet,
  steadyBars,
  withMarks,
  type DrumSheet,
  type Hit,
} from '@tempodojo/core-drumsheet';

class FakeEvent<T = void> {
  private readonly listeners = new Set<(arg: T) => void>();
  on(cb: (arg: T) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }
  trigger(arg: T): void {
    for (const cb of [...this.listeners]) cb(arg);
  }
}

interface FakeContainer {
  lastBounds: { x: number; y: number; w: number; h: number } | null;
  lastTransition: { duration: number; x: number } | null;
  setBounds(x: number, y: number, w: number, h: number): void;
  transitionToX(duration: number, x: number): void;
}

function makeFakeContainer(): FakeContainer {
  const c: FakeContainer = {
    lastBounds: null,
    lastTransition: null,
    setBounds(x, y, w, h) {
      c.lastBounds = { x, y, w, h };
    },
    transitionToX(duration, x) {
      c.lastTransition = { duration, x };
    },
  };
  return c;
}

interface FakeApiInstance {
  el: HTMLElement;
  settings: any;
  score: any;
  boundsLookup: any;
  customScrollHandler: any;
  customCursorHandler: any;
  player: {
    output: {
      handler: any;
      updatePosition: ReturnType<typeof vi.fn>;
    };
  };
  uiFacade: {
    getScrollContainer: ReturnType<typeof vi.fn>;
    scrollToY: ReturnType<typeof vi.fn>;
    stopScrolling: ReturnType<typeof vi.fn>;
  };
  playerReady: FakeEvent<void>;
  postRenderFinished: FakeEvent<void>;
  beatMouseUp: FakeEvent<any>;
  playbackRange: any;
  isLooping: boolean;
  play: ReturnType<typeof vi.fn>;
  pause: ReturnType<typeof vi.fn>;
  renderScore: ReturnType<typeof vi.fn>;
  render: ReturnType<typeof vi.fn>;
  updateSettings: ReturnType<typeof vi.fn>;
  loadSoundFont: ReturnType<typeof vi.fn>;
  loadSoundFontFromUrl: ReturnType<typeof vi.fn>;
  highlightPlaybackRange: ReturnType<typeof vi.fn>;
  clearPlaybackRangeHighlight: ReturnType<typeof vi.fn>;
  destroy: ReturnType<typeof vi.fn>;
  cursors: { barCursor: FakeContainer; beatCursor: FakeContainer };
  buildFakeBounds(): void;
}

const apiInstances: FakeApiInstance[] = [];

vi.mock('@coderline/alphatab', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@coderline/alphatab')>();

  class FakeAlphaTabApi {
    score: any = null;
    boundsLookup: any = null;
    customScrollHandler: any = null;
    private _customCursorHandler: any = null;
    playbackRange: any = null;
    isLooping = false;
    playerReady = new FakeEvent<void>();
    postRenderFinished = new FakeEvent<void>();
    beatMouseUp = new FakeEvent<any>();
    cursors = { barCursor: makeFakeContainer(), beatCursor: makeFakeContainer() };
    player = {
      output: {
        handler: undefined as any,
        updatePosition: vi.fn(),
      },
    };
    uiFacade = {
      getScrollContainer: vi.fn(() => this.settings.player.scrollElement || document.documentElement),
      scrollToY: vi.fn(),
      stopScrolling: vi.fn(),
    };
    play = vi.fn();
    pause = vi.fn();
    loadSoundFont = vi.fn();
    loadSoundFontFromUrl = vi.fn();
    highlightPlaybackRange = vi.fn();
    clearPlaybackRangeHighlight = vi.fn();
    updateSettings = vi.fn();
    destroy = vi.fn();

    renderScore = vi.fn((score: any) => {
      this.score = score;
      this.buildFakeBounds();
      this.postRenderFinished.trigger();
    });

    render = vi.fn(() => {
      this.buildFakeBounds();
      this.postRenderFinished.trigger();
    });

    constructor(
      public readonly el: HTMLElement,
      public readonly settings: any,
    ) {
      const cursorsDiv = document.createElement('div');
      cursorsDiv.className = 'at-cursors';
      const selectionDiv = document.createElement('div');
      selectionDiv.className = 'at-selection';
      el.appendChild(cursorsDiv);
      el.appendChild(selectionDiv);
      apiInstances.push(this as unknown as FakeApiInstance);
    }

    get customCursorHandler() {
      return this._customCursorHandler;
    }

    set customCursorHandler(handler: any) {
      this._customCursorHandler = handler;
      handler?.onAttach?.(this.cursors);
    }

    buildFakeBounds(): void {
      if (!this.score) return;
      const startIdx = Math.max(0, (this.settings.display.startBar ?? 1) - 1);
      const count =
        this.settings.display.barCount > 0
          ? this.settings.display.barCount
          : this.score.masterBars.length - startIdx;
      const endIdx = Math.min(this.score.masterBars.length, startIdx + count);
      const barsPerRow = this.settings.display.barsPerRow > 0 ? this.settings.display.barsPerRow : 2;

      const beatMap = new Map<any, any>();
      const mbMap = new Map<number, any>();
      const staffSystems: any[] = [];

      let rowIdx = 0;
      for (let i = startIdx; i < endIdx; i += barsPerRow) {
        const system = {
          index: rowIdx,
          visualBounds: { x: 10, y: rowIdx * 120 + 20, w: 600, h: 100 },
          realBounds: { x: 10, y: rowIdx * 120 + 20, w: 600, h: 100 },
          bars: [] as any[],
        };
        const rowEnd = Math.min(endIdx, i + barsPerRow);
        for (let barIdx = i; barIdx < rowEnd; barIdx++) {
          const col = barIdx - i;
          const barX = 10 + col * 300;
          const mbBounds = {
            index: barIdx,
            staffSystemBounds: system,
            visualBounds: { x: barX, y: system.visualBounds.y, w: 280, h: 100 },
            realBounds: { x: barX, y: system.visualBounds.y, w: 280, h: 100 },
          };
          mbMap.set(barIdx, mbBounds);
          system.bars.push(mbBounds);

          const beats = this.score.tracks[0].staves[0].bars[barIdx].voices[0].beats;
          const stepW = 240 / Math.max(1, beats.length);
          beats.forEach((beat: any, bi: number) => {
            const bx = barX + 20 + bi * stepW;
            beatMap.set(beat, {
              beat,
              onNotesX: bx + 4,
              visualBounds: { x: bx, y: system.visualBounds.y + 10, w: stepW, h: 80 },
              realBounds: { x: bx, y: system.visualBounds.y, w: stepW, h: 100 },
              barBounds: { masterBarBounds: mbBounds },
            });
          });
        }
        staffSystems.push(system);
        rowIdx++;
      }

      this.boundsLookup = {
        staffSystems,
        findMasterBarByIndex: (idx: number) => mbMap.get(idx) ?? null,
        findBeat: (beat: any) => beatMap.get(beat) ?? null,
      };
    }
  }

  return {
    ...actual,
    AlphaTabApi: FakeAlphaTabApi,
  };
});

import * as alphaTab from '@coderline/alphatab';
import { createSheetView, type SheetColors } from './sheet-view';

const TEST_COLORS: SheetColors = {
  note: '#f4f4f4',
  grey: '#858585',
  staffLine: '#5a5a5a',
  barLine: '#b0b0b0',
  barNumber: '#f4f4f4',
  cursor: '#ffb000',
  playingBar: 'rgba(200, 255, 0, 0.15)',
  loop: 'rgba(200, 255, 0, 0.20)',
  frame: '#c8ff00',
};

function makeSheet(barCount: number, hits: Hit[], pickupBeats = 0): DrumSheet {
  const beatDur = 0.5;
  const felt: [t: number, down: 0 | 1][] = [];
  for (let i = 0; i < pickupBeats; i++) felt.push([i * beatDur, 0]);
  const start = pickupBeats * beatDur;
  for (let b = 0; b < barCount; b++) {
    for (let j = 0; j < 4; j++) felt.push([start + (b * 4 + j) * beatDur, j === 0 ? 1 : 0]);
  }
  const bars = steadyBars(felt, start + barCount * 4 * beatDur);
  if (!bars) throw new Error('steadyBars returned null');
  return buildSheet(withMarks(hits, []), bars);
}

describe('createSheetView', () => {
  let el: HTMLDivElement;
  let scrollEl: HTMLDivElement;

  beforeEach(() => {
    apiInstances.length = 0;
    document.body.innerHTML = '';
    scrollEl = document.createElement('div');
    el = document.createElement('div');
    scrollEl.appendChild(el);
    document.body.appendChild(scrollEl);
  });

  it('uses EnabledExternalMedia without a sound font and never reads CSS variables', () => {
    const computedSpy = vi.spyOn(window, 'getComputedStyle');
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(() => {
      throw new Error('Unexpected fetch (e.g. sound font)');
    });

    try {
      const view = createSheetView(el, {
        barsPerRow: 2,
        scale: 1.4,
        scrollElement: scrollEl,
        fontDirectory: '/custom-fonts/',
        colors: TEST_COLORS,
      });

      const api = apiInstances[0];
      expect(api.settings.player.playerMode).toBe(alphaTab.PlayerMode.EnabledExternalMedia);
      expect(api.settings.player.soundFont).toBeNull();
      expect(api.loadSoundFont).not.toHaveBeenCalled();
      expect(api.loadSoundFontFromUrl).not.toHaveBeenCalled();
      expect(api.settings.core.fontDirectory).toBe('/custom-fonts/');
      expect(api.settings.player.enableSeekToClick).toBe(false);
      expect(api.settings.player.enablePlaybackRangeSelection).toBe(false);
      expect(api.settings.notation.elements.get(alphaTab.NotationElement.EffectTempo)).toBe(false);
      expect(api.settings.notation.elements.get(alphaTab.NotationElement.EffectDynamics)).toBe(false);
      expect(api.settings.notation.elements.get(alphaTab.NotationElement.ScoreTitle)).toBe(false);

      // Colours come strictly from opts.colors, never getComputedStyle.
      expect(computedSpy).not.toHaveBeenCalled();
      expect(api.settings.display.resources.staffLineColor.r).toBe(0x5a);
      expect(el.style.getPropertyValue('--at-cursor-beat')).toBe('#ffb000');
      expect(el.style.getPropertyValue('--at-frame')).toBe('#c8ff00');

      // External handler play/pause/seekTo are safe no-ops.
      const handler = api.player.output.handler;
      expect(handler).toBeDefined();
      expect(() => {
        handler.play();
        handler.pause();
        handler.seekTo(1234);
      }).not.toThrow();
      expect(fetchSpy).not.toHaveBeenCalled();

      view.destroy();
    } finally {
      computedSpy.mockRestore();
      fetchSpy.mockRestore();
    }
  });

  it('redraws from the first changed bar, skips identical sheets, and keeps scroll position', () => {
    const view = createSheetView(el, {
      barsPerRow: 2,
      scale: 1.4,
      scrollElement: scrollEl,
      fontDirectory: '/font/',
      colors: TEST_COLORS,
    });
    const api = apiInstances[0];

    const sheet1 = makeSheet(6, [[0.0, 'kick', 0.9, 0.95]]);
    const sheetSame = makeSheet(6, [[0.0, 'kick', 0.9, 0.95]]);
    const sheetEdited = makeSheet(6, [
      [0.0, 'kick', 0.9, 0.95],
      [6.5, 'snare', 0.9, 0.95], // bar index 3 (t = 6..8)
    ]);

    view.show(sheet1);
    expect(api.renderScore).toHaveBeenCalledTimes(1);
    expect(api.renderScore.mock.calls[0][2]).toBeUndefined();

    // Identical sheet: no redraw.
    view.show(sheetSame);
    expect(api.renderScore).toHaveBeenCalledTimes(1);

    // Change in bar index 3: incremental renderHints and scrollTop preserved.
    scrollEl.scrollTop = 420;
    view.show(sheetEdited);
    expect(api.renderScore).toHaveBeenCalledTimes(2);
    expect(api.renderScore.mock.calls[1][2]).toEqual({
      reuseViewport: true,
      firstChangedMasterBar: 3,
    });
    expect(scrollEl.scrollTop).toBe(420);

    view.destroy();
  });

  it('moves the line while hearing one bar without scrolling or moving the selected beat', () => {
    const view = createSheetView(el, {
      barsPerRow: 2, scrollElement: scrollEl, fontDirectory: '/font/', colors: TEST_COLORS,
    });
    const api = apiInstances[0];
    view.show(makeSheet(4, [[4, 'kick', 1, 1]]));
    view.setBar({ bar: 2, beat: 1 });
    const frame = el.querySelector('.at-sheet-frame');
    view.follow(4, true);
    const start = api.cursors.beatCursor.lastBounds?.x ?? NaN;
    view.follow(4.25, true);
    expect(api.cursors.beatCursor.lastBounds?.x).toBeGreaterThan(start);
    expect(el.hasAttribute('data-at-playing')).toBe(true);
    expect(api.uiFacade.scrollToY).not.toHaveBeenCalled();
    expect(el.querySelector('.at-sheet-frame')).toBe(frame);
    view.destroy();
  });

  it('follows time at any speed, updates external output, moves cursor smoothly and scrolls row', () => {
    const view = createSheetView(el, {
      barsPerRow: 2,
      scrollElement: scrollEl,
      fontDirectory: '/font/',
      colors: TEST_COLORS,
    });
    const api = apiInstances[0];
    const sheet = makeSheet(4, [
      [0.0, 'kick', 0.9, 0.95],
      [0.5, 'snare', 0.9, 0.95],
    ]);
    view.show(sheet);

    expect(api.player.output.handler.backingTrackDuration).toBe(8000);

    view.follow(0.0, true);
    expect(el.hasAttribute('data-at-playing')).toBe(true);
    expect(api.play).toHaveBeenCalledTimes(1);
    expect(api.player.output.updatePosition).toHaveBeenLastCalledWith(0);
    const xStart = api.cursors.beatCursor.lastBounds!.x;

    // Halfway through beat 0 (t = 0.25 of 0..0.5): cursor moves smoothly forward without calling api.play again.
    view.follow(0.25, true);
    expect(api.play).toHaveBeenCalledTimes(1);
    const xMid = api.cursors.beatCursor.lastBounds!.x;
    expect(xMid).toBeGreaterThan(xStart);

    // Jump to bar index 2 (second row): scrolls row to top.
    view.follow(4.2, true);
    expect(api.uiFacade.scrollToY).toHaveBeenCalled();

    // Pause hides cursor via data-at-playing and calls api.pause once.
    view.follow(4.2, false);
    expect(el.hasAttribute('data-at-playing')).toBe(false);
    expect(api.pause).toHaveBeenCalledTimes(1);

    // Clamps out-of-range times to [firstBar.from, lastBar.to].
    view.follow(-5, false);
    expect(api.player.output.updatePosition).toHaveBeenLastCalledWith(0);
    view.follow(999, false);
    expect(api.player.output.updatePosition).toHaveBeenLastCalledWith(8000);

    view.destroy();
  });

  it('routes taps on any sub-beat to onTap with that beat start time', () => {
    const view = createSheetView(el, {
      barsPerRow: 2,
      scrollElement: scrollEl,
      fontDirectory: '/font/',
      colors: TEST_COLORS,
    });
    const api = apiInstances[0];
    const sheet = makeSheet(2, [
      [0.5, 'snare', 0.9, 0.95],
      [0.75, 'kick', 0.9, 0.95],
    ]);
    view.show(sheet);

    const tapped: number[] = [];
    const off = view.onTap((t) => tapped.push(t));

    // Beat index 1 of bar 0 (t = 0.5) has two 8th-note alphaTab beats (at 0.5 and 0.75).
    const bar0Beats = api.score.tracks[0].staves[0].bars[0].voices[0].beats;
    // bar0Beats[0] is beat 0 (rest, t=0), bar0Beats[1] is 0.5, bar0Beats[2] is 0.75 (both belong to beat 1, t=0.5).
    api.beatMouseUp.trigger(bar0Beats[2]);
    expect(tapped).toEqual([0.5]);

    off();
    api.beatMouseUp.trigger(bar0Beats[1]);
    expect(tapped).toEqual([0.5]);

    view.destroy();
  });

  it('routes a tap on a grace note to the beat it leads into', () => {
    const view = createSheetView(el, {
      barsPerRow: 2,
      scrollElement: scrollEl,
      fontDirectory: '/font/',
      colors: TEST_COLORS,
    });
    const sheet = makeSheet(2, [
      [0, 'snare', 0.9, 0.95],
      [0.5, 'snare', 0.9, 0.95],
    ]);
    sheet.bars[0].beats[0].places[0].notes[0].signs = ['drag'];
    sheet.bars[0].beats[1].places[0].notes[0].signs = ['flam'];
    view.show(sheet);
    const tapped: number[] = [];
    view.onTap((t) => tapped.push(t));

    const api = apiInstances[0];
    const [drag1, drag2, , flam] = api.score.tracks[0].staves[0].bars[0].voices[0].beats;
    for (const grace of [drag1, drag2, flam]) api.beatMouseUp.trigger(grace);
    expect(tapped).toEqual([0, 0, 0.5]);

    view.destroy();
  });

  it('highlights whole-bar and mid-bar loops without setting alphaTab playbackRange or looping', () => {
    const view = createSheetView(el, {
      barsPerRow: 2,
      scrollElement: scrollEl,
      fontDirectory: '/font/',
      colors: TEST_COLORS,
    });
    const api = apiInstances[0];
    const sheet = makeSheet(4, [
      [0.0, 'kick', 0.9, 0.95],
      [1.0, 'snare', 0.9, 0.95],
    ]);
    view.show(sheet);

    // Mid-bar start (bar 0 beat 2, t=1.0) to bar 2 beat 2 (t=5.0) across two rows.
    view.setLoop({ a: 1.0, b: 5.0 });
    expect(api.playbackRange).toBeNull();
    expect(api.isLooping).toBe(false);

    const selectionDivs = el.querySelectorAll('.at-selection div');
    expect(selectionDivs.length).toBe(2);
    // Mid-bar start X is to the right of bar 0's left edge (x=10).
    expect(parseFloat((selectionDivs[0] as HTMLElement).style.left)).toBeGreaterThan(10);

    view.setLoop(null);
    expect(el.querySelectorAll('.at-selection div').length).toBe(0);

    view.destroy();
  });

  it('setBar shows one bar by 0-based index (including pickup bar 0) and frames a beat without redrawing on beat change', () => {
    const view = createSheetView(el, {
      barsPerRow: 2,
      scrollElement: scrollEl,
      fontDirectory: '/font/',
      colors: TEST_COLORS,
    });
    const api = apiInstances[0];
    const sheet = makeSheet(3, [[0.0, 'snare', 0.9, 0.95], [1.0, 'kick', 0.9, 0.95]], 2);
    expect(sheet.bars[0].number).toBe(0);
    view.show(sheet);

    // Focus pickup bar (index 0), beat index 1.
    view.setBar({ bar: 0, beat: 1 });
    expect(api.settings.display.startBar).toBe(1);
    expect(api.settings.display.barCount).toBe(1);
    expect(api.settings.display.barsPerRow).toBe(1);
    expect(api.render).toHaveBeenCalledTimes(1);

    const frame = el.querySelector('.at-sheet-frame') as HTMLElement | null;
    expect(frame).not.toBeNull();
    const leftBeat1 = frame!.style.left;

    // Move frame to beat index 0 of the SAME bar: no render call!
    view.setBar({ bar: 0, beat: 0 });
    expect(api.render).toHaveBeenCalledTimes(1);
    expect(frame!.style.left).not.toBe(leftBeat1);

    // Move to bar index 2 (bar number 2): updates startBar = 3 and renders.
    view.setBar({ bar: 2, beat: 0 });
    expect(api.settings.display.startBar).toBe(3);
    expect(api.render).toHaveBeenCalledTimes(2);

    // Clear setBar: restores full sheet and removes frame.
    view.setBar(null);
    expect(api.settings.display.startBar).toBe(1);
    expect(api.settings.display.barCount).toBe(-1);
    expect(api.settings.display.barsPerRow).toBe(2);
    expect(el.querySelector('.at-sheet-frame')).toBeNull();

    view.destroy();
  });

  it('setLayout updates layout only when changed and respects active setBar', () => {
    const view = createSheetView(el, {
      barsPerRow: 2,
      scale: 1.4,
      scrollElement: scrollEl,
      fontDirectory: '/font/',
      colors: TEST_COLORS,
    });
    const api = apiInstances[0];
    view.show(makeSheet(3, [[0, 'kick', 0.9, 0.95]]));

    // Same layout: ignored.
    view.setLayout({ barsPerRow: 2, scale: 1.4 });
    expect(api.render).not.toHaveBeenCalled();

    // New layout: applied and rendered.
    view.setLayout({ barsPerRow: -1, scale: 1.6 });
    expect(api.settings.display.barsPerRow).toBe(-1);
    expect(api.settings.display.scale).toBe(1.6);
    expect(api.render).toHaveBeenCalledTimes(1);

    // While setBar is active, setLayout updates scale without overriding single-bar barsPerRow.
    view.setBar({ bar: 1, beat: 0 });
    view.setLayout({ barsPerRow: 4, scale: 1.2 });
    expect(api.settings.display.barsPerRow).toBe(1);
    expect(api.settings.display.scale).toBe(1.2);

    // Leaving setBar restores the latest layout.barsPerRow.
    view.setBar(null);
    expect(api.settings.display.barsPerRow).toBe(4);

    view.destroy();
    expect(api.destroy).toHaveBeenCalledTimes(1);
  });
});
