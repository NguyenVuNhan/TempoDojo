import * as alphaTab from '@coderline/alphatab';
import type { ScoreInfo } from '@tempodojo/core-songlab';
import {
  NotationError,
  type NotationOptions,
  type NotationPlayer,
  type ScoreLayout,
  type TrackInfo,
} from './notation-player';
import { barRangeToTicks, giveDrumsNoteHeads, noteEnvelope, pickDrumTrack, scoreInfoFrom } from './score-helpers';

const STYLE_ELEMENT_ID = 'tempodojo-alphatab-styles';

/** Left above the current row, px. */
const ROW_MARGIN = 12;

function ensureStyles(): void {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ELEMENT_ID)) {
    return;
  }
  const style = document.createElement('style');
  style.id = STYLE_ELEMENT_ID;
  style.textContent = [
    '.at-cursor-bar { background: color-mix(in srgb, var(--lime) 15%, transparent); }',
    // The amber beat cursor shows only while playing.
    // alphaTab styles the cursor inline, hence !important.
    '.at-cursor-beat { background: var(--amber); width: 3px; visibility: hidden !important; }',
    '[data-at-playing] .at-cursor-beat { visibility: visible !important; }',
    '.at-selection div { background: color-mix(in srgb, var(--lime) 20%, transparent); }',
    '.at-highlight * { fill: var(--amber); stroke: var(--amber); }',
  ].join('\n');
  document.head.appendChild(style);
}

function applyThemeColors(settings: alphaTab.Settings): void {
  const styles = getComputedStyle(document.documentElement);
  const inkValue = styles.getPropertyValue('--fg').trim();
  if (!inkValue) {
    return;
  }
  const inkColor = alphaTab.model.Color.fromJson(inkValue);
  if (!inkColor) {
    return;
  }
  settings.display.resources.mainGlyphColor = inkColor;
  // Dimmer than the notes, which then stand out from further away.
  settings.display.resources.staffLineColor = alphaTab.model.Color.fromJson(styles.getPropertyValue('--fg-dim').trim()) ?? inkColor;
  settings.display.resources.barSeparatorColor = inkColor;
  settings.display.resources.barNumberColor = inkColor;
  settings.display.resources.scoreInfoColor = inkColor;
}

function findBarAtTick(masterBars: alphaTab.model.MasterBar[], tick: number): number | null {
  for (let i = 0; i < masterBars.length; i++) {
    const bar = masterBars[i];
    const start = bar.start;
    const end = start + bar.calculateDuration();
    if (tick >= start && tick < end) {
      return i + 1;
    }
  }
  return null;
}

export async function probeScore(bytes: Uint8Array): Promise<ScoreInfo> {
  try {
    const score = alphaTab.importer.ScoreLoader.loadScoreFromBytes(bytes, new alphaTab.Settings());
    return scoreInfoFrom(score);
  } catch {
    throw new NotationError('unreadable');
  }
}

export function createAlphaTabPlayer(el: HTMLElement, opts: NotationOptions): NotationPlayer {
  ensureStyles();

  const settings = new alphaTab.Settings();
  settings.player.playerMode = alphaTab.PlayerMode.EnabledSynthesizer;
  settings.player.enableCursor = true;
  settings.player.enableUserInteraction = true;
  settings.player.scrollMode = alphaTab.ScrollMode.Continuous;
  settings.player.scrollOffsetY = -8;
  settings.player.nativeBrowserSmoothScroll = false;
  settings.player.scrollSpeed = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 0 : 150;
  if (opts.scrollElement) {
    settings.player.scrollElement = opts.scrollElement;
  }
  settings.player.soundFont = new URL('/soundfont/sonivox.sf2', location.href).href;
  // alphaTab guesses its font folder from its own chunk (/assets/), but the Vite plugin copies the fonts to /font/.
  settings.core.fontDirectory = new URL('/font/', location.href).href;

  settings.display.layoutMode = alphaTab.LayoutMode.Page;
  settings.display.staveProfile = alphaTab.StaveProfile.Score;
  // The page already shows the title; keep the score to the notation itself.
  for (const el of [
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
  ]) {
    settings.notation.elements.set(el, false);
  }
  settings.display.barsPerRow = opts.barsPerRow;
  settings.display.scale = opts.scale ?? 1;
  applyThemeColors(settings);

  const api = new alphaTab.AlphaTabApi(el, settings);
  api.midiEventsPlayedFilter = [alphaTab.midi.MidiEventType.AlphaTabMetronome];
  let lastSystemY = -1;
  const centerOnBeat = (beatBounds: alphaTab.rendering.BeatBounds, force: boolean) =>
    centerOnBar(beatBounds.barBounds.masterBarBounds, force);
  const centerOnBar = (bar: alphaTab.rendering.MasterBarBounds, force: boolean) => {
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
  /** The cursor reaches a new position a moment later, so go by the bar rather than by the cursor. */
  const showBar = (bar: number) => {
    const bounds = api.boundsLookup?.findMasterBarByIndex(bar - 1);
    if (bounds) centerOnBar(bounds, true);
  };
  api.customScrollHandler = {
    [Symbol.dispose]() {
      lastSystemY = -1;
    },
    forceScrollTo(currentBeatBounds) {
      centerOnBeat(currentBeatBounds, true);
    },
    onBeatCursorUpdating(startBeat) {
      centerOnBeat(startBeat, false);
    },
  };
  // A new size or width moves every row, so find the current one again.
  const offRendered = api.postRenderFinished.on(() => {
    lastSystemY = -1;
    api.scrollToCursor();
    markLoop();
  });
  const offPlayingAttr = api.playerStateChanged.on((e) => {
    el.toggleAttribute('data-at-playing', e.state === alphaTab.synth.PlayerState.Playing);
    // Stopping goes back to the start, and the count-in plays before the cursor moves.
    if (e.stopped) showBar(activeRange?.startBar ?? 1);
  });

  // Re-ink the score when the OS scheme or the page theme changes while it is open.
  const rethemeScore = () => {
    applyThemeColors(api.settings);
    api.updateSettings();
    if (api.score) api.render();
  };
  const darkQuery = window.matchMedia?.('(prefers-color-scheme: dark)');
  darkQuery?.addEventListener('change', rethemeScore);
  const themeObserver = new MutationObserver(rethemeScore);
  themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

  let activeRange: { startBar: number; endBar: number; startTick: number; endTick: number; startBarDuration: number } | null = null;
  let suppressRangeEvent = false;

  /** alphaTab would mark the loop up to the first beat after it. */
  const markLoop = () => {
    const bars = api.tracks[0]?.staves[0]?.bars;
    const first = activeRange && bars?.[activeRange.startBar - 1]?.voices[0]?.beats[0];
    const last = activeRange && bars?.[activeRange.endBar - 1]?.voices[0]?.beats.at(-1);
    if (first && last) api.highlightPlaybackRange(first, last);
  };

  return {
    load(bytes: Uint8Array): Promise<ScoreInfo> {
      activeRange = null;
      return new Promise<ScoreInfo>((resolve, reject) => {
        let settled = false;
        // Hoisted so the handlers below can unsubscribe both once either fires.
        const cleanup = () => {
          offLoaded();
          offError();
        };

        const offLoaded = api.scoreLoaded.on((score) => {
          if (settled) {
            return;
          }
          settled = true;
          cleanup();
          const info = scoreInfoFrom(score);
          giveDrumsNoteHeads(score.tracks);
          for (const track of score.tracks) {
            for (const staff of track.staves) {
              staff.showTablature = false;
              staff.showNumbered = false;
              staff.showSlash = false;
              staff.showStandardNotation = true;
            }
          }
          if (score.tracks.length > 0) {
            const drumIndex = pickDrumTrack(score.tracks);
            api.renderTracks([score.tracks[drumIndex]]);
          }
          resolve(info);
        });

        const offError = api.error.on(() => {
          if (settled) {
            return;
          }
          settled = true;
          cleanup();
          reject(new NotationError('unreadable'));
        });

        const started = api.load(bytes);
        if (!started && !settled) {
          settled = true;
          cleanup();
          reject(new NotationError('unreadable'));
        }
      });
    },

    tracks(): TrackInfo[] {
      const score = api.score;
      if (!score) {
        return [];
      }
      return score.tracks.map((track, index) => ({
        index,
        name: track.name,
        isDrums: track.staves.some((staff) => staff.isPercussion),
      }));
    },

    envelope(slicesPerBar: number): number[] {
      const score = api.score;
      if (!score || score.tracks.length === 0) {
        return [];
      }
      return noteEnvelope(score.tracks[pickDrumTrack(score.tracks)].staves, score.masterBars, slicesPerBar);
    },

    play(): void {
      if (typeof navigator !== 'undefined') {
        const nav = navigator as unknown as { audioSession?: { type: string } };
        if (nav.audioSession) nav.audioSession.type = 'playback';
      }
      api.play();
    },

    pause(): void {
      api.pause();
    },

    stop(): void {
      api.stop();
    },

    setPercent(percent: number): void {
      api.playbackSpeed = percent / 100;
    },

    setLoop(range: { startBar: number; endBar: number } | null): void {
      suppressRangeEvent = true;
      try {
        if (range === null) {
          activeRange = null;
          api.playbackRange = null;
          api.isLooping = false;
          return;
        }
        const score = api.score;
        if (!score || score.masterBars.length === 0) {
          return;
        }
        const ticks = barRangeToTicks(score.masterBars, range.startBar, range.endBar);
        const clampedStart = Math.max(1, Math.min(score.masterBars.length, range.startBar));
        const startBarDuration = score.masterBars[clampedStart - 1].calculateDuration();

        const pbRange = new alphaTab.synth.PlaybackRange();
        pbRange.startTick = ticks.startTick;
        pbRange.endTick = ticks.endTick;

        activeRange = {
          startBar: clampedStart,
          endBar: Math.max(clampedStart, Math.min(score.masterBars.length, range.endBar)),
          startTick: ticks.startTick,
          endTick: ticks.endTick,
          startBarDuration,
        };
        api.playbackRange = pbRange;
        api.isLooping = true;
        api.tickPosition = ticks.startTick;
        markLoop();
        showBar(clampedStart);
      } finally {
        suppressRangeEvent = false;
      }
    },

    setCountIn(on: boolean): void {
      api.countInVolume = on ? 1 : 0;
    },

    setMetronome(on: boolean): void {
      api.metronomeVolume = on ? 1 : 0;
    },

    setTrackMute(index: number, muted: boolean): void {
      const track = api.score?.tracks[index];
      if (track) {
        api.changeTrackMute([track], muted);
      }
    },

    setTrackSolo(index: number, solo: boolean): void {
      const track = api.score?.tracks[index];
      if (track) {
        api.changeTrackSolo([track], solo);
      }
    },

    showTracks(indexes: number[]): void {
      const score = api.score;
      if (!score) {
        return;
      }
      const selected = indexes
        .map((i) => score.tracks[i])
        .filter((track): track is alphaTab.model.Track => Boolean(track));
      if (selected.length > 0) {
        api.renderTracks(selected);
      }
    },

    onBar(cb: (bar: number) => void): () => void {
      let lastBar = -1;
      return api.playerPositionChanged.on((e) => {
        const masterBars = api.score?.masterBars;
        if (!masterBars || masterBars.length === 0) {
          return;
        }
        // At the end of a loop the position touches the next bar just before it jumps back.
        if (activeRange && e.currentTick === activeRange.endTick) return;
        const bar = findBarAtTick(masterBars, e.currentTick);
        if (bar !== null && bar !== lastBar) {
          lastBar = bar;
          cb(bar);
        }
      });
    },

    onPlaying(cb: (playing: boolean) => void): () => void {
      return api.playerStateChanged.on((e) => {
        cb(e.state === alphaTab.synth.PlayerState.Playing);
      });
    },

    onCount(cb: (beat: number | null) => void): () => void {
      let counting = false;
      const offState = api.playerStateChanged.on((e) => {
        const playing = e.state === alphaTab.synth.PlayerState.Playing;
        if (counting && !playing) cb(null);
        counting = playing && api.countInVolume > 0;
      });
      // The position stands still until the count is over.
      const offPosition = api.playerPositionChanged.on((e) => {
        if (!counting || e.isSeek) return;
        counting = false;
        cb(null);
      });
      const offEvents = api.midiEventsPlayed.on((e) => {
        for (const event of e.events) {
          if (!counting || event.type !== alphaTab.midi.MidiEventType.AlphaTabMetronome) continue;
          // Despite its name this is the beat within the bar, from 0.
          cb((event as alphaTab.midi.AlphaTabMetronomeEvent).metronomeNumerator + 1);
        }
      });
      return () => {
        offState();
        offPosition();
        offEvents();
      };
    },

    onReady(cb: () => void): () => void {
      if (api.isReadyForPlayback) {
        cb();
        return () => undefined;
      }
      return api.playerReady.on(cb);
    },

    onLoopPass(cb: () => void): () => void {
      let prevTick = -1;
      return api.playerPositionChanged.on((e) => {
        if (
          activeRange !== null &&
          prevTick >= 0 &&
          e.currentTick < prevTick &&
          e.currentTick <= activeRange.startTick + activeRange.startBarDuration
        ) {
          cb();
        }
        prevTick = e.currentTick;
      });
    },

    onRangeChange(cb: (range: { startBar: number; endBar: number } | null) => void): () => void {
      return api.playbackRangeChanged.on((e) => {
        if (suppressRangeEvent) {
          return;
        }
        const pb = e.playbackRange;
        const masterBars = api.score?.masterBars;
        if (!pb && activeRange) {
          // A tap on the score drops the range and seeks. The drummer only asked for the second.
          const kept = activeRange;
          const tick = api.tickPosition;
          const range = new alphaTab.synth.PlaybackRange();
          range.startTick = kept.startTick;
          range.endTick = kept.endTick;
          api.playbackRange = range;
          api.isLooping = true;
          api.tickPosition = tick >= kept.startTick && tick < kept.endTick ? tick : kept.startTick;
          markLoop();
          return;
        }
        if (!pb || (pb.startTick === 0 && pb.endTick === 0) || !masterBars || masterBars.length === 0) {
          activeRange = null;
          api.isLooping = false;
          cb(null);
          return;
        }
        // Our own range, echoed back late.
        if (activeRange && pb.startTick === activeRange.startTick && pb.endTick === activeRange.endTick) return;
        const firstBar = findBarAtTick(masterBars, pb.startTick);
        const lastBar = findBarAtTick(masterBars, Math.max(pb.startTick, pb.endTick - 1));
        if (firstBar === null || lastBar === null) {
          return;
        }
        const startBar = Math.min(firstBar, lastBar);
        const endBar = Math.max(firstBar, lastBar);
        const startBarDuration = masterBars[startBar - 1].calculateDuration();
        activeRange = {
          startBar,
          endBar,
          startTick: pb.startTick,
          endTick: pb.endTick,
          startBarDuration,
        };
        api.isLooping = true;
        cb({ startBar, endBar });
      });
    },

    setLayout({ barsPerRow, scale = 1 }: ScoreLayout): void {
      const { display } = api.settings;
      if (display.barsPerRow === barsPerRow && display.scale === scale) return;
      display.barsPerRow = barsPerRow;
      display.scale = scale;
      api.updateSettings();
      if (api.score) api.render();
    },

    destroy(): void {
      offRendered();
      offPlayingAttr();
      darkQuery?.removeEventListener('change', rethemeScore);
      themeObserver.disconnect();
      api.destroy();
    },
  };
}
