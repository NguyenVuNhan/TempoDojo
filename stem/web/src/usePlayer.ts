import { useEffect, useRef, useState } from 'react';
import { replaceWithTaps } from './beats';
import { moveEdge, nearestEdge, putEdge, selectRange, stepEdge, type Edge, type Grid } from './loop';
import type { Range } from './types';
import { useSnap } from './useSnap';
import type { useSong } from './useSong';

const BACK_SECONDS = 5;
/** Time to get ready before the first beat to tap. */
const LEAD_IN_SECONDS = 2;
/** Positions are rounded, and heard slightly late, so the loop's start needs some slack. */
const EDGE_SECONDS = 0.1;
/** How much of the loop's end is played after moving it. */
const END_SECONDS = 2;
const MESSAGE_MS = 4000;
/** Safari may neither start the sound nor refuse, so stop waiting after this. */
const PLAY_WAIT_MS = 800;

/** Playback rules shared by the PC and phone screens. */
export function usePlayer(song: ReturnType<typeof useSong>) {
  const { engine, state, detail, beats, update, edit, setLoop } = song;
  const [playing, setPlaying] = useState(false);
  const [buffering, setBuffering] = useState(false);
  const [preview, setPreview] = useState<Range | null>(null);
  const [tapping, setTapping] = useState(false);
  const [scrubbing, setScrubbing] = useState(false);
  const [message, setMessage] = useState<{ text: string; id: number } | null>(null);
  const messages = useRef(0);
  const [snap, toggleSnap] = useSnap();
  const playAfterScrub = useRef(false);
  const taps = useRef<number[] | null>(null);
  const applyEdit = useRef(edit);
  applyEdit.current = edit;

  const saved = state?.loop ?? null;

  const stopTapping = () => {
    taps.current = null;
    setTapping(false);
  };

  useEffect(() => {
    if (!engine) return;
    const onChange = () => {
      setPlaying(engine.playing);
      setBuffering(engine.buffering);
      if (!engine.playing) stopTapping();
    };
    const onWrapped = () => {
      const heard = taps.current;
      if (!heard) return;
      stopTapping();
      engine.pause();
      if (heard.length > 1) applyEdit.current((all, range) => ({ beats: replaceWithTaps(all, range, heard) }));
    };
    onChange();
    engine.addEventListener('change', onChange);
    engine.addEventListener('wrapped', onWrapped);
    return () => {
      engine.removeEventListener('change', onChange);
      engine.removeEventListener('wrapped', onWrapped);
    };
  }, [engine]);

  useEffect(() => {
    if (message === null) return;
    const timer = setTimeout(() => setMessage(null), MESSAGE_MS);
    return () => clearTimeout(timer);
  }, [message]);

  /** The number tells a repeated message from the one before. */
  const say = (text: string) => setMessage({ text, id: ++messages.current });

  const grid: Grid = { beats: snap ? beats : [], duration: detail?.song.duration ?? 0 };

  /** Plays the end that was just set, so it can be judged by ear. */
  const hear = async (range: Range, edge: Edge) => {
    if (!engine) return;
    const fromStart = edge === 'a' || range.b - range.a <= END_SECONDS;
    engine.seek(fromStart ? range.a : range.b - END_SECONDS);
    say(fromStart ? 'Playing from the start' : 'Playing the last 2 seconds, then back to the start');
    let started = false;
    await Promise.race([
      engine.play().then(() => {
        started = engine.playing;
      }),
      new Promise((resolve) => setTimeout(resolve, PLAY_WAIT_MS)),
    ]);
    if (!started && !engine.playing) say('Press Play to hear it');
  };

  const setRange = (range: Range) => {
    // The taps belong to the old range.
    stopTapping();
    setPreview(null);
    setLoop({ ...range, on: true });
  };

  const adjust = (range: Range, edge: Edge) => {
    if (saved && range.a === saved.a && range.b === saved.b) {
      // Snapped back to where it was: nothing to undo, but still worth hearing.
      stopTapping();
      setPreview(null);
      if (!saved.on) update({ loop: { ...saved, on: true } });
    } else {
      setRange(range);
    }
    void hear(range, edge);
  };

  const position = () => engine?.position() ?? 0;
  const inside = (t: number) => saved !== null && t >= saved.a - EDGE_SECONDS && t < saved.b;

  return {
    playing,
    buffering,
    /** The saved loop, or the one being dragged out right now. */
    loop: preview ? { ...preview, on: true } : saved,
    tapping,
    /** Something is being dragged, so the view should keep still. */
    dragging: preview !== null || scrubbing,
    message: message?.text ?? null,
    messageId: message?.id ?? 0,
    snap,
    toggleSnap,
    position,

    togglePlay(): void {
      if (!engine) return;
      if (engine.playing) engine.pause();
      else void engine.play();
    },

    seek(t: number): void {
      engine?.seek(t);
    },

    home(): void {
      engine?.seek(saved?.on ? saved.a : 0);
    },

    /** Dragging the playhead: silent on the way, then on from there if it was playing. */
    scrub(t: number, done: boolean): void {
      if (!engine) return;
      if (engine.playing) {
        playAfterScrub.current = true;
        engine.pause();
      }
      engine.seek(t);
      setScrubbing(!done);
      if (!done) return;
      if (playAfterScrub.current) void engine.play();
      playAfterScrub.current = false;
    },

    /** Stops at the start of a loop that is on, so practice stays inside it. */
    back(): void {
      const now = position();
      const start = saved?.on && inside(now) ? saved.a : 0;
      engine?.seek(Math.max(start, now - BACK_SECONDS));
    },

    /** A new range, being dragged out or, with `done`, chosen. */
    select(range: Range, done: boolean): void {
      const next = selectRange(range.a, range.b, grid);
      if (!done) {
        setPreview(next);
        return;
      }
      setRange(next);
      void hear(next, 'a');
    },

    dragEdge(edge: Edge, t: number, done: boolean): void {
      if (!saved) return;
      const next = moveEdge(saved, edge, t, grid);
      if (done) adjust(next, edge);
      else setPreview(next);
    },

    /** Moves the nearer end, as Shift+click does. */
    extendTo(t: number): void {
      if (!saved) return;
      const edge = nearestEdge(saved, t);
      adjust(moveEdge(saved, edge, t, grid), edge);
    },

    stepEdge(edge: Edge, direction: -1 | 1): void {
      if (saved) adjust(stepEdge(saved, edge, direction, grid), edge);
    },

    /**
     * Without `confirmed`, someone typed a time and went on to something else, perhaps
     * the play button. Starting the music then would make that button stop it.
     */
    typeTime(field: Edge | 'length', seconds: number, confirmed: boolean): void {
      if (!saved) return;
      const edge = field === 'length' ? 'b' : field;
      const next = moveEdge(saved, edge, field === 'length' ? saved.a + seconds : seconds, grid);
      if (confirmed) {
        adjust(next, edge);
        return;
      }
      stopTapping();
      setLoop({ ...next, on: saved.on });
    },

    /** Start here and End here. Starting the loop here leaves the music alone. */
    here(edge: Edge): void {
      if (!engine) return;
      const next = putEdge(saved, edge, engine.position(), grid);
      setRange(next);
      if (edge === 'b' && engine.playing) void hear(next, edge);
    },

    undo(): void {
      stopTapping();
      setPreview(null);
      song.undo();
    },

    /** A drag that turned into something else, such as a pinch. */
    cancelSelect(): void {
      setPreview(null);
    },

    toggleLoop(): void {
      if (!saved) return;
      update({ loop: { ...saved, on: !saved.on } });
      if (!saved.on && !inside(position())) engine?.seek(saved.a);
    },

    /** The first call starts playing just before the range; each later call marks a beat. */
    tap(): void {
      if (!engine || !saved) return;
      if (taps.current) {
        taps.current.push(engine.position());
        return;
      }
      if (!saved.on) update({ loop: { ...saved, on: true } });
      engine.seek(Math.max(0, saved.a - LEAD_IN_SECONDS));
      taps.current = [];
      setTapping(true);
      if (!engine.playing) void engine.play();
    },
  };
}
