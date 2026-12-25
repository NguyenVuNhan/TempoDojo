import type { usePlayer } from '../usePlayer';
import { useKeys } from './useKeys';
import { fit, zoom, zoomTo, type View } from './view';

const STEP = 2;

/** What both layouts hand to the gestures, the ruler and the loop tools, plus the keys. */
export function useLoopControls(options: {
  player: ReturnType<typeof usePlayer>;
  canUndo: boolean;
  duration: number;
  view: View;
  setView: (view: View) => void;
  /** What the zoom buttons keep in the middle. */
  centre: () => number;
}) {
  const { player, canUndo, duration, view, setView, centre } = options;
  const { loop } = player;
  /** While the song is still opening there is nothing to zoom. */
  const keyZoom = (factor: number) => {
    if (duration > 0) setView(zoomTo(view, factor, player.position(), duration));
  };

  useKeys({
    space: player.togglePlay,
    i: () => player.here('a'),
    o: () => player.here('b'),
    l: player.toggleLoop,
    t: player.tapping ? player.tap : undefined,
    zoomIn: () => keyZoom(1 / STEP),
    zoomOut: () => keyZoom(STEP),
    home: player.home,
    undo: canUndo ? player.undo : undefined,
  });

  return {
    gestures: {
      view,
      duration,
      loop,
      onSeek: player.seek,
      onSelect: player.select,
      onEdge: player.dragEdge,
      onExtend: player.extendTo,
      onCancel: player.cancelSelect,
      onView: setView,
    },
    ruler: { view, duration, position: player.position, onScrub: player.scrub, onView: setView },
    tools: {
      loop,
      snap: player.snap,
      onSnap: player.toggleSnap,
      canUndo,
      onUndo: player.undo,
      onZoomIn: () => setView(zoom(view, 1 / STEP, centre(), duration)),
      onZoomOut: () => setView(zoom(view, STEP, centre(), duration)),
      onZoomLoop: () => loop && setView(fit(loop, duration)),
      onWholeSong: () => setView({ a: 0, b: duration }),
      onStep: player.stepEdge,
      onHere: player.here,
      onType: player.typeTime,
      message: player.message,
      messageId: player.messageId,
    },
  };
}
