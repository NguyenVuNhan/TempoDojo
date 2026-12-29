import { useCallback, useEffect, useRef, useState } from 'react';
import { openAudio, PlayerEngine } from '@tempodojo/stem-player';
import { WorkerDecoderClient } from './local-decoder';
import { LocalPieceLoader } from './local-loader';
import { attachManualErrorListener, makeContextInTap, TRIAL_VERSION } from './measure';
import type { ProbedAudio } from './types';

const PLAY_SEC = 20;
/** From here on the sound plays at 75 %. */
const SLOW_FROM_SEC = 10;

type Way = { key: number; what: string; split?: boolean; latency?: AudioContextLatencyCategory; native?: boolean };
/** What each sound is stays out of the page, so the ear decides; the copied text says it. */
const WAYS: Way[] = [
  { key: 1, what: 'as now', split: false, latency: 'interactive' },
  { key: 2, what: 'even work', split: true, latency: 'interactive' },
  { key: 3, what: 'even work, larger buffer', split: true, latency: 'playback' },
  { key: 4, what: "the browser's own player", native: true },
];
const CHOICES = ['No', 'Yes', 'Not sure'] as const;
type Playing = { key: number; stop: () => void };

/** Four ways to play the same 20 seconds, to find out which of them crackles on this phone. */
export function CrackleCompare({ disabled, beforePlay }: { disabled: boolean; beforePlay: () => void }) {
  const song = useRef<{ file: File; probed: ProbedAudio } | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [active, setActive] = useState<number | null>(null);
  const [answers, setAnswers] = useState<Record<number, string>>({});
  const [facts, setFacts] = useState<Record<number, string>>({});
  const [copied, setCopied] = useState(false);
  const current = useRef<Playing | null>(null);

  useEffect(() => {
    let gone = false;
    let client: WorkerDecoderClient | null = null;
    void (async () => {
      try {
        const answer = await fetch('/trial/test-sound-5-minutes.mp3');
        if (!answer.ok) throw new Error(String(answer.status));
        const file = new File([await answer.blob()], 'test-sound-5-minutes.mp3', { type: 'audio/mpeg' });
        if (gone) return;
        client = new WorkerDecoderClient();
        const probed = await client.inspect(file);
        if (gone) return;
        song.current = { file, probed };
        setReady(true);
      } catch {
        if (!gone) setError("The test sound couldn't be loaded. Check your connection and reload the page.");
      } finally {
        client?.terminate();
      }
    })();
    return () => {
      gone = true;
      client?.terminate();
    };
  }, []);

  const stop = useCallback(() => {
    current.current?.stop();
    current.current = null;
    setActive(null);
  }, []);
  useEffect(() => stop, [stop]);
  useEffect(() => {
    if (disabled) stop();
  }, [disabled, stop]);

  const play = async (way: Way) => {
    const chosen = song.current;
    if (!chosen) return;
    stop();
    beforePlay();
    setError(null);
    setCopied(false);
    setActive(way.key);

    const cleanups: Array<() => void> = [];
    const mine: Playing = {
      key: way.key,
      stop: () => {
        for (const clean of cleanups.splice(0).reverse()) clean();
      },
    };
    current.current = mine;
    /** Runs `clean` now when another sound was started meanwhile. */
    const keep = (clean: () => void): boolean => {
      if (current.current === mine) cleanups.push(clean);
      else clean();
      return current.current === mine;
    };
    const finish = () => {
      if (current.current === mine) stop();
    };
    const schedule = (slower: () => void) => {
      const slow = window.setTimeout(slower, SLOW_FROM_SEC * 1000);
      const end = window.setTimeout(finish, PLAY_SEC * 1000);
      keep(() => {
        window.clearTimeout(slow);
        window.clearTimeout(end);
      });
    };

    try {
      // Nothing may be awaited before the sound is asked for: Safari only starts it inside the tap itself.
      if (way.native) {
        const url = URL.createObjectURL(chosen.file);
        const audio = new Audio(url);
        keep(() => {
          audio.pause();
          audio.removeAttribute('src');
          audio.load();
          URL.revokeObjectURL(url);
        });
        await audio.play();
        if (current.current !== mine) return;
        schedule(() => {
          audio.playbackRate = 0.75;
        });
        setFacts((all) => ({ ...all, [way.key]: 'played' }));
        return;
      }

      const context = makeContextInTap(way.latency);
      let engine: PlayerEngine | null = null;
      keep(() => {
        if (engine) engine.dispose();
        else void context.close().catch(() => undefined);
      });
      const client = new WorkerDecoderClient();
      if (!keep(() => client.terminate())) return;
      const { info, index } = chosen.probed;
      const handle = await client.open(chosen.file, index, info);
      if (current.current !== mine) return;
      const made = await PlayerEngine.createLocal(
        {
          frames: info.frames,
          split: way.split,
          createLoader: (callbacks) => new LocalPieceLoader(info.frames, (i, sig) => handle.readPiece(i, sig), callbacks),
        },
        () => openAudio(context),
      );
      if (current.current !== mine) {
        made.dispose();
        return;
      }
      engine = made;
      keep(attachManualErrorListener(made, setError));
      await made.play();
      if (current.current !== mine) return;
      if (!made.playing) throw new Error(`The sound didn't start (it is ${context.state}).`);
      schedule(() => {
        made.setSpeed(75);
        const ms = (sec: number | undefined) => (sec === undefined ? 'unknown' : `${(sec * 1000).toFixed(1)} ms`);
        setFacts((all) => ({
          ...all,
          [way.key]: `${context.sampleRate} Hz, base ${ms(context.baseLatency)}, output ${ms(context.outputLatency)}`,
        }));
      });
    } catch (problem) {
      if (current.current !== mine) return;
      stop();
      setError(problem instanceof Error ? problem.message : 'Could not play this sound.');
    }
  };

  const text = [
    `TempoDojo crackle comparison (${TRIAL_VERSION})`,
    navigator.userAgent,
    ...WAYS.map((way) => `Sound ${way.key} (${way.what}): crackle ${answers[way.key] ?? 'not answered'}; ${facts[way.key] ?? 'not played to the slower part'}`),
  ].join('\n');

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      setError('Copying was refused. Select the text below and copy it yourself.');
    }
  };

  return (
    <section className="trial-card" data-testid="crackle-compare">
      <h2 className="trial-card-title">Which sound is clean?</h2>
      <p className="trial-hint">
        Play the four sounds one by one. Each lasts 20 seconds and gets slower halfway. Then say whether it crackled.
      </p>
      {WAYS.map((way) => (
        <div className="trial-question" key={way.key}>
          <button
            type="button"
            className={`trial-button ${active === way.key ? 'trial-button--active' : ''}`}
            disabled={!ready || disabled}
            onClick={() => (active === way.key ? stop() : void play(way))}
          >
            {!ready ? 'Loading...' : active === way.key ? `Stop sound ${way.key}` : `Play sound ${way.key}`}
          </button>
          <div className="trial-controls-grid" role="group" aria-label={`Did sound ${way.key} crackle?`} style={{ marginTop: 10 }}>
            {CHOICES.map((choice) => (
              <button
                key={choice}
                type="button"
                className={`trial-button trial-button--small ${answers[way.key] === choice ? 'trial-button--active' : ''}`}
                aria-pressed={answers[way.key] === choice}
                onClick={() => {
                  setAnswers((all) => ({ ...all, [way.key]: choice }));
                  setCopied(false);
                }}
              >
                {choice === 'No' ? 'Clean' : choice === 'Yes' ? 'Crackled' : choice}
              </button>
            ))}
          </div>
        </div>
      ))}
      {error && (
        <p className="trial-error" role="alert">
          {error}
        </p>
      )}
      <button type="button" className="trial-button trial-button--amber" onClick={() => void copy()}>
        {copied ? 'Copied!' : 'Copy these answers'}
      </button>
      <textarea className="trial-copy-area" readOnly aria-label="Crackle answers" value={text} />
    </section>
  );
}
