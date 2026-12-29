import * as alphaTab from '@coderline/alphatab';

const STYLE_ELEMENT_ID = 'tempodojo-alphatab-styles';

/** Left above the current row, px. */
export const ROW_MARGIN = 12;

export const HIDDEN_INFO_ELEMENTS: readonly alphaTab.NotationElement[] = [
  alphaTab.NotationElement.ScoreTitle,
  alphaTab.NotationElement.ScoreSubTitle,
  alphaTab.NotationElement.ScoreArtist,
  alphaTab.NotationElement.ScoreAlbum,
  alphaTab.NotationElement.ScoreWords,
  alphaTab.NotationElement.ScoreMusic,
  alphaTab.NotationElement.ScoreWordsAndMusic,
  alphaTab.NotationElement.ScoreCopyright,
  alphaTab.NotationElement.GuitarTuning,
  alphaTab.NotationElement.ChordDiagrams,
  alphaTab.NotationElement.TrackNames,
];

export interface ScoreResourceColors {
  note: string;
  staffLine: string;
  barLine: string;
  barNumber: string;
}

export function ensureAlphaTabStyles(): void {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ELEMENT_ID)) {
    return;
  }
  const style = document.createElement('style');
  style.id = STYLE_ELEMENT_ID;
  style.textContent = [
    '.at-cursor-bar { background: var(--at-cursor-bar, color-mix(in srgb, var(--lime, #c8ff00) 15%, transparent)); }',
    // The amber beat cursor shows only while playing.
    // alphaTab styles the cursor inline, hence !important.
    '.at-cursor-beat { background: var(--at-cursor-beat, var(--amber, #ffb000)); width: 3px; visibility: hidden !important; }',
    '[data-at-playing] .at-cursor-beat { visibility: visible !important; }',
    '.at-selection div { background: var(--at-selection, color-mix(in srgb, var(--lime, #c8ff00) 20%, transparent)); }',
    '.at-highlight * { fill: var(--at-highlight, var(--amber, #ffb000)); stroke: var(--at-highlight, var(--amber, #ffb000)); }',
    '.at-sheet-frame { position: absolute; pointer-events: none; box-sizing: border-box; border: 2px solid var(--at-frame, var(--lime, #c8ff00)); border-radius: 6px; z-index: 1002; }',
  ].join('\n');
  document.head.appendChild(style);
}

let colorProbeCtx: CanvasRenderingContext2D | null | undefined;

function getColorProbeContext(): CanvasRenderingContext2D | null {
  if (colorProbeCtx !== undefined) return colorProbeCtx;
  if (typeof document === 'undefined') {
    colorProbeCtx = null;
    return null;
  }
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 1;
    canvas.height = 1;
    colorProbeCtx = canvas.getContext('2d', { willReadFrequently: true });
  } catch {
    colorProbeCtx = null;
  }
  return colorProbeCtx;
}

/** Parses any CSS colour string into an alphaTab Color. */
export function parseCssColor(css: string): alphaTab.model.Color | null {
  const trimmed = css.trim();
  if (!trimmed) return null;
  try {
    const parsed = alphaTab.model.Color.fromJson(trimmed);
    if (parsed) return parsed;
  } catch {
    // Fall through to browser colour resolution for non-hex/rgb CSS colours.
  }

  const ctx = getColorProbeContext();
  if (!ctx) return null;
  if (typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && !CSS.supports('color', trimmed)) {
    return null;
  }
  ctx.clearRect(0, 0, 1, 1);
  ctx.fillStyle = trimmed;
  ctx.fillRect(0, 0, 1, 1);
  const data = ctx.getImageData(0, 0, 1, 1).data;
  return new alphaTab.model.Color(data[0], data[1], data[2], data[3]);
}

export function hideNotationElements(
  settings: alphaTab.Settings,
  elements: readonly alphaTab.NotationElement[],
): void {
  for (const element of elements) {
    settings.notation.elements.set(element, false);
  }
}

export function applyScoreColors(settings: alphaTab.Settings, colors: ScoreResourceColors): void {
  const note = parseCssColor(colors.note);
  if (!note) return;
  const res = settings.display.resources;
  res.mainGlyphColor = note;
  res.staffLineColor = parseCssColor(colors.staffLine) ?? note;
  res.barSeparatorColor = parseCssColor(colors.barLine) ?? note;
  res.barNumberColor = parseCssColor(colors.barNumber) ?? note;
  res.scoreInfoColor = note;
}

/** Reads Guitar Pro theme colours from document CSS variables. */
export function applyDocumentThemeColors(settings: alphaTab.Settings): void {
  const styles = getComputedStyle(document.documentElement);
  const ink = styles.getPropertyValue('--fg').trim();
  if (!ink) return;
  const dim = styles.getPropertyValue('--fg-dim').trim() || ink;
  applyScoreColors(settings, {
    note: ink,
    staffLine: dim,
    barLine: ink,
    barNumber: ink,
  });
}

export interface RowScroller {
  readonly handler: alphaTab.IScrollHandler;
  scrollToBarBounds(bar: alphaTab.rendering.MasterBarBounds, force: boolean): void;
  scrollToBarIndex(barIndex: number, force: boolean): void;
  reset(): void;
}

export function createRowScroller(api: alphaTab.AlphaTabApi): RowScroller {
  let lastSystemY = -1;

  const scrollToBarBounds = (bar: alphaTab.rendering.MasterBarBounds, force: boolean): void => {
    const barBounds = bar.visualBounds;
    if (!force && barBounds.y === lastSystemY) {
      return;
    }
    lastSystemY = barBounds.y;
    // The row being played goes to the top: the room is for the ones to come.
    const targetY = Math.max(0, Math.round(barBounds.y - ROW_MARGIN));
    api.uiFacade.scrollToY(
      api.uiFacade.getScrollContainer(),
      targetY,
      force ? 0 : api.settings.player.scrollSpeed,
    );
  };

  const scrollToBeat = (beatBounds: alphaTab.rendering.BeatBounds, force: boolean): void => {
    scrollToBarBounds(beatBounds.barBounds.masterBarBounds, force);
  };

  return {
    handler: {
      [Symbol.dispose]() {
        lastSystemY = -1;
      },
      forceScrollTo(currentBeatBounds) {
        scrollToBeat(currentBeatBounds, true);
      },
      onBeatCursorUpdating(startBeat) {
        scrollToBeat(startBeat, false);
      },
    },
    scrollToBarBounds,
    scrollToBarIndex(barIndex: number, force: boolean): void {
      const bounds = api.boundsLookup?.findMasterBarByIndex(barIndex);
      if (bounds) scrollToBarBounds(bounds, force);
    },
    reset(): void {
      lastSystemY = -1;
    },
  };
}
