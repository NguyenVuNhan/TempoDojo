import { useCallback, useEffect, useRef } from 'react';
import { addUse, quickSpeeds, USE_AFTER_SEC, type SpeedSteps, type SpeedUse } from '@tempodojo/core-songlab';
import type { KvRepository } from '@tempodojo/storage';

const KEY = 'speed-use';
const TICK_MS = 1_000;
const WRITE_EVERY_MS = 10_000;
/** A background tab may tick only once a minute; a longer gap is sleep, not playing. */
const MAX_GAP_MS = 60_000 + TICK_MS;

/** Remembers how long each speed was played, for the quick speeds of all songs. */
export function useSpeedUse(
  kv: KvRepository | undefined,
  now: {
    /** Sounding: false during a count-in, loading or holding the handle. */
    playing: boolean;
    /** What really plays. */
    percent: number;
    /** False while the trainer or "correct by ear" sets the speed. */
    counts: boolean;
  },
): { quick: (steps: SpeedSteps) => number[] } {
  const { playing, percent, counts } = now;
  const use = useRef<SpeedUse>({});
  /** The time at the speed now, and how much of it is not written yet. */
  const stay = useRef({ percent, ms: 0, unwrittenMs: 0, wroteAt: -Infinity });
  /** Reads and writes one after another, so none overwrites the one before. */
  const queue = useRef(Promise.resolve());

  useEffect(() => {
    queue.current = queue.current
      .then(async () => {
        use.current = (await kv?.get<SpeedUse>(KEY)) ?? {};
      })
      // Storage that fails never disturbs playing.
      .catch(() => undefined);
  }, [kv]);

  useEffect(() => {
    const s = stay.current;
    if (s.percent !== percent) Object.assign(s, { percent, ms: 0 });
    if (!kv || !playing || !counts) return;

    const write = () => {
      const sec = s.unwrittenMs / 1000;
      if (sec <= 0) return;
      s.unwrittenMs = 0;
      s.wroteAt = Date.now();
      queue.current = queue.current
        .then(async () => {
          // Read again: another tab may have written since.
          const old = (await kv.get<SpeedUse>(KEY)) ?? {};
          const next = addUse(old, percent, sec, Date.now());
          // 100 % and speeds off the track are not kept.
          if (next === old) return;
          await kv.set(KEY, next);
          use.current = next;
        })
        .catch(() => undefined);
    };
    let last = Date.now();
    const count = () => {
      const gap = Date.now() - last;
      last += gap;
      const passed = Math.min(gap, MAX_GAP_MS);
      const before = s.ms;
      s.ms += passed;
      const after = USE_AFTER_SEC * 1000;
      if (s.ms >= after) s.unwrittenMs += before < after ? s.ms : passed;
    };
    const timer = setInterval(() => {
      count();
      if (Date.now() - s.wroteAt >= WRITE_EVERY_MS) write();
    }, TICK_MS);

    return () => {
      clearInterval(timer);
      count();
      write();
    };
  }, [kv, playing, percent, counts]);

  const quick = useCallback((steps: SpeedSteps) => quickSpeeds(use.current, steps, Date.now()), []);
  return { quick };
}
