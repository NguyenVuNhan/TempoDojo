import { useEffect, useRef, useState } from 'react';
import { tempoAt } from '../beats';
import type { Beat } from '../types';

const POLL_MS = 100;

function roundBpm(raw: number | null): number | null {
  return raw === null ? null : Math.round(raw);
}

export function Tempo({
  beats,
  speed,
  position,
}: {
  beats: Beat[];
  speed: number;
  position: () => number;
}) {
  const propsRef = useRef({ beats, position });
  propsRef.current = { beats, position };

  // Keep the reading in state so polling only re-renders when the rounded unslowed BPM changes.
  const [raw, setRaw] = useState<number | null>(() => tempoAt(beats, position()));
  const lastBeatsRef = useRef(beats);

  useEffect(() => {
    if (lastBeatsRef.current === beats) return;
    lastBeatsRef.current = beats;
    const next = tempoAt(beats, propsRef.current.position());
    setRaw((prev) => (prev === next ? prev : next));
  }, [beats]);

  useEffect(() => {
    const id = setInterval(() => {
      const next = tempoAt(propsRef.current.beats, propsRef.current.position());
      setRaw((prev) => (roundBpm(prev) === roundBpm(next) ? prev : next));
    }, POLL_MS);
    return () => clearInterval(id);
  }, []);

  const rounded = roundBpm(raw);
  const text = raw === null ? '\u2013 BPM' : `${Math.round((raw * speed) / 100)} BPM`;
  const title =
    rounded === null
      ? 'No steady beat here'
      : speed === 100
        ? 'Tempo now'
        : `Song tempo ${rounded} BPM at full speed`;

  return (
    <span className="tempo" title={title}>
      {text}
    </span>
  );
}
