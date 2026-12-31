import * as alphaTab from '@coderline/alphatab';
import type { DrumSheet } from '@tempodojo/core-drumsheet';
import {
  applyScoreColors,
  createRowScroller,
  ensureAlphaTabStyles,
  HIDDEN_INFO_ELEMENTS,
  hideNotationElements,
} from './alphatab-common';
import type { NotationOptions, ScoreLayout } from './notation-player';
import { buildSheetScore, firstChangedBarIndex, type BuiltSheetScore } from './sheet-score';

export interface SheetColors {
  note: string;
  grey: string;
  staffLine: string;
  barLine: string;
  barNumber: string;
  cursor: string;
  playingBar: string;
  loop: string;
  frame: string;
}

export interface SheetViewOptions extends NotationOptions {
  /** URL of alphaTab's music font directory (e.g. '/font/'). */
  fontDirectory: string;
  /** Explicit theme colours; any CSS colour string. */
  colors: SheetColors;
}

export interface SheetView {
  /** Draws, or redraws from the first bar that changed, and keeps its place. */
  show(sheet: DrumSheet): void;
  /** Seconds, at any speed. Called about 20 times a second while playing, and after every jump. */
  follow(t: number, playing: boolean): void;
  setLoop(range: { a: number; b: number } | null): void;
  onTap(cb: (t: number) => void): () => void;
  /**
   * Correcting: only this bar, with one beat framed.
   * `bar` and `beat` are 0-based indexes into `sheet.bars` and `sheet.bars[bar].beats`
   * (bar numbers are for reading only). Null shows everything again.
   */
  setBar(at: { bar: number; beat: number } | null): void;
  /** While correcting, highlight a pending start or a whole-kit wedge. */
  setSwell?(at: { from: number; to?: number } | null): void;
  setLayout(layout: ScoreLayout): void;
  destroy(): void;
}

const SHEET_HIDDEN_ELEMENTS: readonly alphaTab.NotationElement[] = [
  ...HIDDEN_INFO_ELEMENTS,
  alphaTab.NotationElement.EffectTempo,
  alphaTab.NotationElement.EffectDynamics,
];

function findBarIndexAtTime(sheet: DrumSheet, t: number): number {
  const bars = sheet.bars;
  if (bars.length === 0) return -1;
  if (t <= bars[0].from) return 0;
  let low = 0;
  let high = bars.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (bars[mid].from <= t) low = mid;
    else high = mid - 1;
  }
  return low;
}

function findBeatAtTime(
  sheet: DrumSheet,
  built: BuiltSheetScore,
  t: number,
  inclusiveEnd: boolean,
): alphaTab.model.Beat | null {
  const probe = inclusiveEnd ? t - 1e-6 : t;
  const barIndex = findBarIndexAtTime(sheet, probe);
  if (barIndex < 0) return null;
  const beatsInBar = built.barBeats[barIndex];
  if (!beatsInBar || beatsInBar.length === 0) return null;

  let chosen: alphaTab.model.Beat = beatsInBar[0][0];
  for (const group of beatsInBar) {
    for (const beat of group) {
      const meta = built.beatMap.get(beat);
      if (!meta) continue;
      if (meta.startTime <= probe) {
        chosen = beat;
      } else {
        return chosen;
      }
    }
  }
  return chosen;
}

function resolveScrollContainer(el: HTMLElement, explicit?: HTMLElement): HTMLElement {
  if (explicit) return explicit;
  return (document.scrollingElement as HTMLElement | null) ?? document.documentElement ?? el;
}

export function createSheetView(el: HTMLElement, opts: SheetViewOptions): SheetView {
  ensureAlphaTabStyles();

  el.style.setProperty('--at-cursor-beat', opts.colors.cursor);
  el.style.setProperty('--at-cursor-bar', opts.colors.playingBar);
  el.style.setProperty('--at-selection', opts.colors.loop);
  el.style.setProperty('--at-highlight', opts.colors.cursor);
  el.style.setProperty('--at-frame', opts.colors.frame);

  let layout: { barsPerRow: number; scale: number } = {
    barsPerRow: opts.barsPerRow,
    scale: opts.scale ?? 1,
  };

  const settings = new alphaTab.Settings();
  settings.core.fontDirectory = opts.fontDirectory;
  settings.core.enableLazyLoading = true;

  settings.player.playerMode = alphaTab.PlayerMode.EnabledExternalMedia;
  settings.player.soundFont = null;
  settings.player.enableCursor = true;
  settings.player.enableAnimatedBeatCursor = false;
  settings.player.enableElementHighlighting = false;
  settings.player.enableSeekToClick = false;
  settings.player.enablePlaybackRangeSelection = false;
  settings.player.scrollMode = alphaTab.ScrollMode.Continuous;
  settings.player.scrollOffsetY = -8;
  settings.player.nativeBrowserSmoothScroll = false;
  settings.player.scrollSpeed =
    typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
      ? 0
      : 150;
  if (opts.scrollElement) {
    settings.player.scrollElement = opts.scrollElement;
  }

  settings.display.layoutMode = alphaTab.LayoutMode.Page;
  settings.display.staveProfile = alphaTab.StaveProfile.Score;
  settings.display.barsPerRow = layout.barsPerRow;
  settings.display.scale = layout.scale;
  hideNotationElements(settings, SHEET_HIDDEN_ELEMENTS);
  applyScoreColors(settings, opts.colors);
  const fonts = settings.display.resources.elementFonts;
  const face = "'HUD Mono', ui-monospace, 'Roboto Mono', Menlo, monospace";
  fonts.set(alphaTab.NotationElement.EffectText, new alphaTab.model.Font(face, 14));
  fonts.set(alphaTab.NotationElement.EffectChordNames, new alphaTab.model.Font(face, 16));

  let currentSheet: DrumSheet | null = null;
  let currentBuilt: BuiltSheetScore | null = null;
  let loopRange: { a: number; b: number } | null = null;
  let activeBar: { bar: number; beat: number } | null = null;
  let lastFollow: { t: number; playing: boolean } | null = null;
  let isPlaying = false;
  let pendingScrollTop: number | null = null;
  let destroyed = false;

  const tapListeners = new Set<(t: number) => void>();
  let cursors: Parameters<alphaTab.ICursorHandler['onAttach']>[0] | null = null;

  const externalHandler: alphaTab.synth.IExternalMediaHandler = {
    get backingTrackDuration(): number {
      return currentBuilt?.durationMs ?? 0;
    },
    playbackRate: 1,
    masterVolume: 1,
    play(): void {
      // External audio owns playback; alphaTab never starts it.
    },
    pause(): void {
      // External audio owns playback; alphaTab never stops it.
    },
    seekTo(): void {
      // Taps are routed through onTap; alphaTab never seeks external audio.
    },
  };

  const api = new alphaTab.AlphaTabApi(el, settings);
  const scroller = createRowScroller(api);

  // Scrolling is driven directly by follow(t, playing); ignore alphaTab's internal tick-0 scroll on renderScore.
  api.customScrollHandler = {
    [Symbol.dispose]() {
      scroller.handler[Symbol.dispose]();
    },
    forceScrollTo() {
      // Driven by follow().
    },
    onBeatCursorUpdating() {
      // Driven by follow().
    },
  };

  // Own cursor placement through alphaTab's IContainer API so bar/beat bounds never drift or double-scale.
  api.customCursorHandler = {
    onAttach(c) {
      cursors = c;
    },
    onDetach() {
      cursors = null;
    },
    placeBarCursor(barCursor, beatBounds) {
      if (lastFollow) return;
      const v = beatBounds.barBounds.masterBarBounds.visualBounds;
      barCursor.setBounds(v.x, v.y, v.w, v.h);
    },
    placeBeatCursor(beatCursor, beatBounds, startBeatX) {
      if (lastFollow) return;
      const v = beatBounds.barBounds.masterBarBounds.visualBounds;
      beatCursor.transitionToX(0, startBeatX);
      beatCursor.setBounds(startBeatX, v.y, 1, v.h);
    },
    transitionBeatCursor() {
      // Smooth continuous placement is driven directly by follow(t, playing) at any speed.
    },
  };

  const getExternalOutput = (): alphaTab.synth.IExternalMediaSynthOutput | null => {
    const output = api.player?.output as alphaTab.synth.IExternalMediaSynthOutput | undefined;
    return output && typeof output.updatePosition === 'function' ? output : null;
  };

  const attachHandler = (): void => {
    const output = getExternalOutput();
    if (output && output.handler !== externalHandler) {
      output.handler = externalHandler;
    }
  };
  attachHandler();
  const offPlayerReady = api.playerReady.on(attachHandler);

  let focus: { from: number; to?: number } | null = null;
  let wedges: SVGSVGElement | null = null;
  let frameEl: HTMLDivElement | null = null;

  const clearBeatFrame = (): void => {
    wedges?.remove();
    wedges = null;
    if (frameEl) {
      frameEl.remove();
      frameEl = null;
    }
  };

  // In the single-bar view keep the wedge's opening across bar lines. alphaTab
  // otherwise draws a complete hairpin per system, and groups its colour with
  // other signs. The same timed bounds as the cursor also cover sparse beats.
  const drawSwells = (host: HTMLElement, bottom: number): void => {
    wedges?.remove();
    wedges = null;
    if (!currentSheet || !currentBuilt || !activeBar || !api.boundsLookup) return;
    const bar = currentSheet.bars[activeBar.bar];
    const pending = focus && focus.to === undefined && focus.from >= bar.from && focus.from < bar.to;
    const ranges = currentSheet.swells?.filter(s => s.from < bar.to && s.to > bar.from) ?? [];
    if (!pending && !ranges.length) return;

    const built = currentBuilt;
    const lookup = api.boundsLookup;
    const points = built.barBeats[activeBar.bar].flat().flatMap(beat => {
      const timing = built.beatMap.get(beat);
      const bounds = lookup.findBeat(beat);
      if (!timing || !bounds) return [];
      const box = bounds.barBounds.masterBarBounds.visualBounds;
      return [{ t: timing.startTime, x: bounds.onNotesX, right: box.x + box.w }];
    });
    const last = points.at(-1);
    if (!last) return;
    points.push({ t: bar.to, x: last.right, right: last.right });
    const x = (t: number) => {
      if (t <= bar.from) return points[0].x;
      const i = points.findIndex(point => point.t >= t);
      if (i < 0) return last.right;
      if (i === 0) return points[0].x;
      const a = points[i - 1];
      const b = points[i];
      return a.x + (b.x - a.x) * (t - a.t) / (b.t - a.t);
    };

    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.classList.add('at-sheet-swell');
    svg.setAttribute('aria-hidden', 'true');
    svg.style.cssText = `position:absolute;pointer-events:none;left:0;top:${bottom + 4}px;width:100%;height:16px`;
    const line = (d: string, color: string, width: number) => {
      const path = document.createElementNS(ns, 'path');
      path.setAttribute('d', d);
      path.setAttribute('fill', 'none');
      path.setAttribute('stroke', color);
      path.setAttribute('stroke-width', String(width));
      svg.append(path);
    };
    for (let i = 0; i < ranges.length; i++) {
      const { from, way } = ranges[i];
      let { to } = ranges[i];
      const chosen = focus?.from === from && focus.to === to;
      while (!chosen && ranges[i + 1]?.from === to && ranges[i + 1].way === way && focus?.from !== to) {
        to = ranges[++i].to;
      }
      const a = Math.max(bar.from, from);
      const b = Math.min(bar.to, to);
      const height = (t: number) => 6 * (way === 'louder' ? t - from : to - t) / (to - from);
      line(`M${x(a)} ${8 - height(a)}L${x(b)} ${8 - height(b)}M${x(a)} ${8 + height(a)}L${x(b)} ${8 + height(b)}`,
        chosen ? opts.colors.frame : opts.colors.note, 1.8);
    }
    if (pending && focus) line(`M${x(focus.from)} 2v12`, opts.colors.frame, 3);
    host.append(svg);
    wedges = svg;
  };

  const applyBeatFrame = (): void => {
    if (!activeBar || !currentBuilt) {
      clearBeatFrame();
      return;
    }
    const lookup = api.boundsLookup;
    if (!lookup) return;
    const beats = currentBuilt.barBeats[activeBar.bar]?.[activeBar.beat];
    if (!beats || beats.length === 0) {
      clearBeatFrame();
      return;
    }

    let minX = Infinity;
    let maxX = -Infinity;
    let barY = Infinity;
    let barBottom = -Infinity;
    for (const beat of beats) {
      const bounds = lookup.findBeat(beat);
      if (!bounds) continue;
      minX = Math.min(minX, bounds.visualBounds.x, bounds.realBounds.x);
      maxX = Math.max(
        maxX,
        bounds.visualBounds.x + bounds.visualBounds.w,
        bounds.realBounds.x + bounds.realBounds.w,
      );
      const mb = bounds.barBounds.masterBarBounds.visualBounds;
      barY = Math.min(barY, mb.y);
      barBottom = Math.max(barBottom, mb.y + mb.h);
    }
    if (!Number.isFinite(minX) || !Number.isFinite(barY)) {
      clearBeatFrame();
      return;
    }

    const host = (el.querySelector('.at-cursors') as HTMLElement | null) ?? el;
    if (!frameEl) {
      frameEl = document.createElement('div');
      frameEl.className = 'at-sheet-frame';
    }
    if (frameEl.parentElement !== host) {
      host.appendChild(frameEl);
    }
    drawSwells(host, barBottom);
    const padX = 4;
    const padY = 2;
    frameEl.style.left = `${Math.max(0, Math.round(minX - padX))}px`;
    frameEl.style.top = `${Math.max(0, Math.round(barY - padY))}px`;
    frameEl.style.width = `${Math.max(8, Math.round(maxX - minX + padX * 2))}px`;
    frameEl.style.height = `${Math.max(8, Math.round(barBottom - barY + padY * 2))}px`;
  };

  const clearLoopHighlight = (): void => {
    const selectionHost = el.querySelector('.at-selection') as HTMLElement | null;
    if (selectionHost) selectionHost.replaceChildren();
  };

  const appendLoopBlock = (host: HTMLElement, x: number, y: number, w: number, h: number): void => {
    if (w <= 0 || h <= 0) return;
    const div = document.createElement('div');
    div.style.position = 'absolute';
    div.style.left = `${x}px`;
    div.style.top = `${y}px`;
    div.style.width = `${w}px`;
    div.style.height = `${h}px`;
    host.appendChild(div);
  };

  const applyLoopHighlight = (): void => {
    clearLoopHighlight();
    if (!loopRange || !currentSheet || !currentBuilt || activeBar !== null) return;
    if (loopRange.b <= loopRange.a || currentSheet.bars.length === 0) return;

    const lookup = api.boundsLookup;
    const selectionHost = el.querySelector('.at-selection') as HTMLElement | null;
    if (!lookup || !selectionHost) return;

    const startBeat = findBeatAtTime(currentSheet, currentBuilt, loopRange.a, false);
    const endBeat = findBeatAtTime(currentSheet, currentBuilt, loopRange.b, true);
    if (!startBeat || !endBeat) return;

    const startBounds = lookup.findBeat(startBeat);
    const endBounds = lookup.findBeat(endBeat);
    if (!startBounds || !endBounds) return;

    const startMb = startBounds.barBounds.masterBarBounds;
    const endMb = endBounds.barBounds.masterBarBounds;
    const startSystem = startMb.staffSystemBounds;
    const endSystem = endMb.staffSystemBounds;
    if (!startSystem || !endSystem) return;

    const startX =
      startBeat === currentBuilt.barBeats[startBeat.voice.bar.index][0][0]
        ? startMb.visualBounds.x
        : startBounds.realBounds.x;
    const endX =
      endBeat.index === endBeat.voice.beats.length - 1
        ? endMb.visualBounds.x + endMb.visualBounds.w
        : endBounds.realBounds.x + endBounds.realBounds.w;

    if (startSystem === endSystem) {
      appendLoopBlock(
        selectionHost,
        startX,
        startMb.visualBounds.y,
        endX - startX,
        startMb.visualBounds.h,
      );
      return;
    }

    const startRight = startSystem.visualBounds.x + startSystem.visualBounds.w;
    appendLoopBlock(
      selectionHost,
      startX,
      startMb.visualBounds.y,
      startRight - startX,
      startMb.visualBounds.h,
    );

    for (let s = startSystem.index + 1; s < endSystem.index; s++) {
      const mid = lookup.staffSystems[s];
      if (!mid) continue;
      appendLoopBlock(
        selectionHost,
        mid.visualBounds.x,
        mid.visualBounds.y,
        mid.visualBounds.w,
        mid.visualBounds.h,
      );
    }

    appendLoopBlock(
      selectionHost,
      endSystem.visualBounds.x,
      endMb.visualBounds.y,
      endX - endSystem.visualBounds.x,
      endMb.visualBounds.h,
    );
  };

  /**
   * Smoothly places the bar and beat cursors via alphaTab's IContainer handles at the exact
   * interpolated X within the active slice, so playback at any speed moves without stutter.
   */
  const positionCursors = (t: number): void => {
    if (!currentSheet || !currentBuilt || currentSheet.bars.length === 0) return;
    const lookup = api.boundsLookup;
    if (!lookup || !cursors) return;

    const firstFrom = currentSheet.bars[0].from;
    const lastTo = currentSheet.bars[currentSheet.bars.length - 1].to;
    const clampedSec = Math.min(lastTo, Math.max(firstFrom, t));

    const beat = findBeatAtTime(currentSheet, currentBuilt, clampedSec, false);
    if (!beat) return;
    const meta = currentBuilt.beatMap.get(beat);
    const beatBounds = lookup.findBeat(beat);
    if (!meta || !beatBounds) return;

    const barBounds = beatBounds.barBounds.masterBarBounds;
    const span = meta.endTime - meta.startTime;
    const ratio = span > 0 ? Math.min(1, Math.max(0, (clampedSec - meta.startTime) / span)) : 0;

    let nextX = beatBounds.realBounds.x + beatBounds.realBounds.w;
    let nextBeat = beat.nextBeat;
    while (nextBeat && !currentBuilt.beatMap.has(nextBeat)) nextBeat = nextBeat.nextBeat;
    if (nextBeat) {
      const nextBounds = lookup.findBeat(nextBeat);
      if (
        nextBounds &&
        nextBounds.barBounds.masterBarBounds.staffSystemBounds === barBounds.staffSystemBounds
      ) {
        nextX = nextBounds.onNotesX;
      }
    }

    const x = beatBounds.onNotesX + (nextX - beatBounds.onNotesX) * ratio;
    const v = barBounds.visualBounds;
    cursors.barCursor.setBounds(v.x, v.y, v.w, v.h);
    cursors.beatCursor.transitionToX(0, x);
    cursors.beatCursor.setBounds(x, v.y, 1, v.h);
  };

  const applyFollow = (t: number, playing: boolean): void => {
    lastFollow = { t, playing };
    el.toggleAttribute('data-at-playing', playing);

    if (playing !== isPlaying) {
      isPlaying = playing;
      if (playing) api.play();
      else api.pause();
    }

    if (!currentSheet || !currentBuilt || currentSheet.bars.length === 0) return;
    attachHandler();

    const firstFrom = currentSheet.bars[0].from;
    const lastTo = currentSheet.bars[currentSheet.bars.length - 1].to;
    const clampedSec = Math.min(lastTo, Math.max(firstFrom, t));
    const output = getExternalOutput();
    if (output) {
      output.updatePosition(clampedSec * 1000);
    }

    positionCursors(clampedSec);
    if (activeBar === null) {
      const barIndex = findBarIndexAtTime(currentSheet, clampedSec);
      if (barIndex >= 0) {
        scroller.scrollToBarIndex(barIndex, false);
      }
    }
  };

  const offRendered = api.postRenderFinished.on(() => {
    if (destroyed) return;
    scroller.reset();
    if (pendingScrollTop !== null) {
      const targetTop = pendingScrollTop;
      pendingScrollTop = null;
      api.uiFacade.stopScrolling(api.uiFacade.getScrollContainer());
      const scrollEl = resolveScrollContainer(el, opts.scrollElement);
      scrollEl.scrollTop = targetTop;
    }
    applyLoopHighlight();
    applyBeatFrame();
    if (lastFollow) {
      positionCursors(lastFollow.t);
    }
  });

  const offBeatMouseUp = api.beatMouseUp.on((beat) => {
    if (!beat || !currentBuilt) return;
    // A grace note has no time of its own: a tap there means the beat it leads into.
    let timed: alphaTab.model.Beat | null = beat;
    while (timed && timed.graceType !== alphaTab.model.GraceType.None) timed = timed.nextBeat;
    const meta = timed && currentBuilt.beatMap.get(timed);
    if (!meta) return;
    for (const cb of tapListeners) {
      cb(meta.beatTime);
    }
  });

  const renderWithHints = (hints?: alphaTab.rendering.RenderHints): void => {
    if (!currentBuilt) return;
    api.renderScore(currentBuilt.score, [0], hints);
  };

  return {
    show(sheet: DrumSheet): void {
      if (destroyed) return;
      const changed = firstChangedBarIndex(currentSheet, sheet);
      if (changed === null) return;

      const hadSheet = currentSheet !== null;
      const sameStructure =
        currentSheet !== null &&
        currentSheet.unit === sheet.unit &&
        currentSheet.bars.length === sheet.bars.length;

      if (hadSheet) {
        clearLoopHighlight();
        api.uiFacade.stopScrolling(api.uiFacade.getScrollContainer());
        pendingScrollTop = resolveScrollContainer(el, opts.scrollElement).scrollTop;
      }

      currentSheet = sheet;
      currentBuilt = buildSheetScore(sheet, opts.colors.grey, api.settings);

      if (activeBar !== null) {
        const clampedBar = Math.min(Math.max(0, activeBar.bar), Math.max(0, sheet.bars.length - 1));
        api.settings.display.startBar = clampedBar + 1;
        api.settings.display.barCount = 1;
        api.settings.display.barsPerRow = 1;
        api.updateSettings();
      }

      const hints: alphaTab.rendering.RenderHints | undefined =
        hadSheet && activeBar === null
          ? sameStructure
            ? { reuseViewport: true, firstChangedMasterBar: changed }
            : { reuseViewport: true }
          : hadSheet
            ? { reuseViewport: true }
            : undefined;

      renderWithHints(hints);
    },

    follow(t: number, playing: boolean): void {
      if (destroyed) return;
      applyFollow(t, playing);
    },

    setLoop(range: { a: number; b: number } | null): void {
      if (destroyed) return;
      loopRange = range;
      applyLoopHighlight();
    },

    onTap(cb: (t: number) => void): () => void {
      tapListeners.add(cb);
      return () => {
        tapListeners.delete(cb);
      };
    },

    setBar(at: { bar: number; beat: number } | null): void {
      if (destroyed) return;
      if (at === null && activeBar === null) {
        return;
      }
      if (at && activeBar && at.bar === activeBar.bar && at.beat === activeBar.beat) {
        return;
      }

      const prevBar = activeBar?.bar ?? null;
      activeBar = at ? { bar: at.bar, beat: at.beat } : null;

      if (at === null) {
        focus = null;
        api.settings.notation.elements.delete(alphaTab.NotationElement.EffectCrescendo);
        clearBeatFrame();
        el.toggleAttribute('data-at-playing', isPlaying);
        api.settings.display.startBar = 1;
        api.settings.display.barCount = -1;
        api.settings.display.barsPerRow = layout.barsPerRow;
        api.updateSettings();
        if (api.score) api.render();
        return;
      }

      el.toggleAttribute('data-at-playing', false);
      if (prevBar === at.bar) {
        // Same bar, different beat: only reposition the frame, no score redraw.
        applyBeatFrame();
        return;
      }

      const barCount = currentSheet?.bars.length ?? 0;
      const clampedBar = barCount > 0 ? Math.min(Math.max(0, at.bar), barCount - 1) : Math.max(0, at.bar);
      activeBar = { bar: clampedBar, beat: at.beat };
      clearLoopHighlight();
      api.settings.notation.elements.set(alphaTab.NotationElement.EffectCrescendo, false);
      api.settings.display.startBar = clampedBar + 1;
      api.settings.display.barCount = 1;
      api.settings.display.barsPerRow = 1;
      api.updateSettings();
      if (api.score) api.render();
    },

    setSwell(at): void {
      if (destroyed) return;
      focus = at;
      applyBeatFrame();
    },

    setLayout(next: ScoreLayout): void {
      if (destroyed) return;
      const scale = next.scale ?? 1;
      if (layout.barsPerRow === next.barsPerRow && layout.scale === scale) return;
      layout = { barsPerRow: next.barsPerRow, scale };
      api.settings.display.scale = scale;
      if (activeBar === null) {
        api.settings.display.barsPerRow = layout.barsPerRow;
      }
      api.updateSettings();
      if (api.score) api.render();
    },

    destroy(): void {
      if (destroyed) return;
      destroyed = true;
      offPlayerReady();
      offRendered();
      offBeatMouseUp();
      clearBeatFrame();
      tapListeners.clear();
      api.destroy();
    },
  };
}
