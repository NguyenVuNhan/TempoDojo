import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { openAudio, PlayerEngine } from '@tempodojo/stem-player';
import { CrackleCompare } from './CrackleCompare';
import { WorkerDecoderClient, type LocalDecoderHandle } from './local-decoder';
import { LocalPieceLoader } from './local-loader';
import {
  attachManualErrorListener,
  clearInterruptedRun,
  formatBitrateKind,
  formatDuration,
  formatReportText,
  makeContextInTap,
  readInterruptedRun,
  runLog,
  runPhoneTrial,
  TRIAL_VERSION,
  unlockTrialAudioContext,
  type InterruptedRun,
  type ListeningAnswer,
  type ListeningAnswers,
  type RowStatus,
  type TrialReport,
} from './measure';
import { make120BpmBeats } from './synth';
import type { ProbedAudio } from './types';
import './trial.css';

const SPEEDS = [50, 75, 100] as const;
const ANSWER_CHOICES: Array<Exclude<ListeningAnswer, null>> = ['No', 'Yes', 'Not sure'];

function badgeClass(status: RowStatus): string {
  switch (status) {
    case 'Good':
      return 'trial-badge trial-badge--good';
    case 'Too slow':
      return 'trial-badge trial-badge--slow';
    case 'Failed':
      return 'trial-badge trial-badge--failed';
    case 'Could not measure':
      return 'trial-badge trial-badge--na';
  }
}

export function TrialScreen() {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const manualClientRef = useRef<WorkerDecoderClient | null>(null);
  const manualHandleRef = useRef<LocalDecoderHandle | null>(null);
  const manualEngineRef = useRef<PlayerEngine | null>(null);
  const removeErrorListenerRef = useRef<(() => void) | null>(null);

  const [interrupted, setInterrupted] = useState<InterruptedRun | null>(() => readInterruptedRun());
  const [file, setFile] = useState<File | null>(null);
  const [probed, setProbed] = useState<ProbedAudio | null>(null);
  const [loadingFile, setLoadingFile] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);

  // Manual listening state
  const [playing, setPlaying] = useState(false);
  const [positionSec, setPositionSec] = useState(0);
  const [loopOn, setLoopOn] = useState(false);
  const [speedPct, setSpeedPct] = useState<50 | 75 | 100>(100);
  const [clickOn, setClickOn] = useState(false);
  const [playError, setPlayError] = useState<string | null>(null);

  // Automated test state
  const [running, setRunning] = useState(false);
  const [progressPct, setProgressPct] = useState(0);
  const [progressText, setProgressText] = useState('');
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    if (!running) return;
    setSeconds(0);
    const timer = window.setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => window.clearInterval(timer);
  }, [running]);
  const [runError, setRunError] = useState<string | null>(null);
  const [report, setReport] = useState<TrialReport | null>(null);
  const [copied, setCopied] = useState(false);

  // Three listening questions
  const [answers, setAnswers] = useState<ListeningAnswers>({
    loopGap: null,
    crackle: null,
    clickBeat: null,
  });

  const loopRange = useMemo(() => {
    if (!probed) return null;
    const dur = probed.info.durationSec;
    if (dur >= 10) return { a: 3, b: 9 }; // Crosses the 5 s piece border
    if (dur >= 5.5) return { a: 3.5, b: Math.min(dur, 6.5) };
    if (dur >= 1.5) return { a: 0.2, b: Math.max(1.2, dur - 0.2) };
    return { a: 0, b: dur };
  }, [probed]);

  const disposeManualPlayer = useCallback(async () => {
    removeErrorListenerRef.current?.();
    removeErrorListenerRef.current = null;
    if (manualEngineRef.current) {
      manualEngineRef.current.dispose();
      manualEngineRef.current = null;
    }
    if (manualHandleRef.current) {
      await manualHandleRef.current.close().catch(() => undefined);
      manualHandleRef.current = null;
    }
    if (manualClientRef.current) {
      manualClientRef.current.terminate();
      manualClientRef.current = null;
    }
    setPlaying(false);
  }, []);

  useEffect(() => {
    return () => {
      void disposeManualPlayer();
    };
  }, [disposeManualPlayer]);

  // Smooth playhead update while listening manually
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const tick = () => {
      const eng = manualEngineRef.current;
      if (eng) setPositionSec(eng.position());
      raf = window.requestAnimationFrame(tick);
    };
    raf = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(raf);
  }, [playing]);

  const ensureManualEngine = useCallback(async (): Promise<PlayerEngine | null> => {
    if (manualEngineRef.current) return manualEngineRef.current;
    if (!file || !probed) return null;

    const made = makeContextInTap();

    const client = new WorkerDecoderClient();
    const handle = await client.open(file, probed.index, probed.info);
    const engine = await PlayerEngine.createLocal({
      frames: probed.info.frames,
      createLoader: (callbacks) =>
        new LocalPieceLoader(probed.info.frames, (idx, sig) => handle.readPiece(idx, sig), callbacks),
    }, () => openAudio(made));

    engine.setSpeed(speedPct);
    engine.setBeats(make120BpmBeats(probed.info.durationSec));
    engine.setClick(clickOn ? 0.8 : 0);
    engine.setLoop(loopOn && loopRange ? loopRange : null);
    if (positionSec > 0) engine.seek(positionSec);

    engine.addEventListener('change', () => setPlaying(engine.playing));
    engine.addEventListener('ended', () => {
      setPlaying(false);
      setPositionSec(0);
    });
    removeErrorListenerRef.current = attachManualErrorListener(engine, (msg) => setPlayError(msg));

    manualClientRef.current = client;
    manualHandleRef.current = handle;
    manualEngineRef.current = engine;
    return engine;
  }, [clickOn, file, loopOn, loopRange, positionSec, probed, speedPct]);

  const onFileSelected = async (chosen: File | null) => {
    if (!chosen) return;
    await disposeManualPlayer();
    setFile(chosen);
    setProbed(null);
    setFileError(null);
    setPlayError(null);
    setRunError(null);
    setReport(null);
    setPositionSec(0);
    setLoadingFile(true);

    const client = new WorkerDecoderClient();
    try {
      const result = await client.inspect(chosen);
      setProbed(result);
    } catch (error) {
      setFileError(error instanceof Error ? error.message : 'Could not open this file.');
    } finally {
      client.terminate();
      setLoadingFile(false);
    }
  };

  const handleTogglePlay = async () => {
    if (!probed || running) return;
    setPlayError(null);
    try {
      const engine = await ensureManualEngine();
      if (!engine) return;
      if (engine.playing) {
        engine.pause();
        setPlaying(false);
      } else {
        await engine.play();
        setPlaying(engine.playing);
      }
    } catch (error) {
      setPlayError(error instanceof Error ? error.message : 'Could not start audio playback.');
    }
  };

  const handleSeek = (sec: number) => {
    setPositionSec(sec);
    manualEngineRef.current?.seek(sec);
  };

  const handleToggleLoop = () => {
    const next = !loopOn;
    setLoopOn(next);
    const engine = manualEngineRef.current;
    if (engine) {
      engine.setLoop(next && loopRange ? loopRange : null);
      if (next && loopRange) {
        engine.seek(loopRange.a);
        setPositionSec(loopRange.a);
      }
    }
  };

  const handleSpeed = (pct: 50 | 75 | 100) => {
    setSpeedPct(pct);
    manualEngineRef.current?.setSpeed(pct);
  };

  /** Tones with a beat at 120 BPM, for a phone without a long song on it. */
  const openTestSound = async () => {
    try {
      const answer = await fetch('/trial/test-sound-5-minutes.mp3');
      if (!answer.ok) throw new Error(String(answer.status));
      await onFileSelected(new File([await answer.blob()], 'test-sound-5-minutes.mp3', { type: 'audio/mpeg' }));
    } catch {
      setFileError("The test sound couldn't be loaded. Check your connection.");
    }
  };

  const handleToggleClick = () => {
    const next = !clickOn;
    setClickOn(next);
    manualEngineRef.current?.setClick(next ? 0.8 : 0);
  };

  const handleRunTest = async () => {
    if (!file || !probed || running) return;
    setRunning(true);
    setRunError(null);
    setReport(null);
    setCopied(false);
    setProgressPct(1);
    setProgressText('Starting audio...');

    // Unlock an AudioContext right inside the user tap so iPhone Safari stays unlocked.
    const unlockedContext = await unlockTrialAudioContext();
    await disposeManualPlayer();

    try {
      const res = await runPhoneTrial({
        file,
        fileName: file.name,
        probed,
        unlockedContext,
        previousInterrupt: interrupted,
        onProgress: (pct, msg) => {
          setProgressPct(pct);
          setProgressText(msg);
        },
      });
      setReport(res);
      setInterrupted(null);
      // Expose report on window for automated Playwright collection on PC.
      (window as unknown as { __AUDIO_TRIAL_REPORT__?: TrialReport }).__AUDIO_TRIAL_REPORT__ = res;
    } catch (error) {
      setRunError(error instanceof Error ? error.message : String(error));
    } finally {
      if (unlockedContext && unlockedContext.state !== 'closed') {
        await unlockedContext.close().catch(() => undefined);
      }
      setRunning(false);
    }
  };

  const reportText = useMemo(() => (report ? formatReportText(report, answers) : ''), [report, answers]);

  const handleCopy = async () => {
    if (!reportText) return;
    try {
      await navigator.clipboard.writeText(reportText);
      setCopied(true);
    } catch {
      // Fallback for Safari/older browsers where clipboard API needs selection.
      const area = document.getElementById('trial-report-text') as HTMLTextAreaElement | null;
      if (area) {
        area.focus();
        area.select();
        document.execCommand?.('copy');
        setCopied(true);
      }
    }
  };

  const setAnswer = (key: keyof ListeningAnswers, value: Exclude<ListeningAnswer, null>) => {
    setAnswers((prev) => ({ ...prev, [key]: value }));
    setCopied(false);
  };

  return (
    <main className="trial-page" data-testid="audio-trial-page">
      <header className="trial-header">
        <h1 className="trial-title">Audio Phone Trial</h1>
        <p className="trial-subtitle">
          Test local MP3 and WAV playback, seeking, looping and clicks directly on this device. This is {TRIAL_VERSION}.
        </p>
      </header>

      {interrupted && (
        <section className="trial-banner" role="alert" data-testid="interrupted-banner">
          <p>
            The previous test stopped before it finished (the page was reloaded or closed by the phone).
          </p>
          <p>
            Last step: {interrupted.step} ({interrupted.fileName})
          </p>
          <button
            type="button"
            className="trial-button trial-button--amber trial-button--small"
            onClick={() => {
              clearInterruptedRun();
              setInterrupted(null);
            }}
          >
            Dismiss notice
          </button>
        </section>
      )}

      <CrackleCompare disabled={running || playing} beforePlay={() => manualEngineRef.current?.pause()} />

      {/* 1. Choose a song */}
      <section className="trial-card">
        <h2 className="trial-card-title">1. Choose a song</h2>
        <input
          ref={fileInputRef}
          id="trial-file-input"
          className="trial-file-input"
          type="file"
          accept=".mp3,.wav,audio/mpeg,audio/wav,audio/x-wav,audio/wave"
          disabled={loadingFile || running}
          onChange={(e) => {
            const chosen = e.target.files?.[0] ?? null;
            void onFileSelected(chosen);
            e.target.value = '';
          }}
        />
        <button
          type="button"
          className="trial-button trial-button--primary"
          disabled={loadingFile || running}
          onClick={() => fileInputRef.current?.click()}
        >
          {loadingFile ? 'Opening song...' : 'Choose a song'}
        </button>
        <button
          type="button"
          className="trial-button"
          style={{ marginTop: 10 }}
          disabled={loadingFile || running}
          onClick={() => void openTestSound()}
        >
          Or use our 5 minute test sound
        </button>

        {fileError && (
          <p className="trial-error" role="alert" data-testid="file-error">
            {fileError}
          </p>
        )}

        {file && probed && (
          <div className="trial-file-meta" data-testid="file-meta">
            <div>{file.name}</div>
            <span>
              Length: {formatDuration(probed.info.durationSec)} ({probed.info.durationSec.toFixed(1)} s) • Ready in{' '}
              {(probed.probeMs / 1000).toFixed(2)} s
            </span>
            <span>
              {probed.info.format.toUpperCase()} • {formatBitrateKind(probed.info.bitrateKind)} •{' '}
              {(probed.info.sampleRate / 1000).toFixed(1)} kHz •{' '}
              {probed.info.channels === 1 ? 'Mono' : `${probed.info.channels} ch`}
            </span>
          </div>
        )}
      </section>

      {/* 2. Listen yourself */}
      <section className="trial-card">
        <h2 className="trial-card-title">2. Listen yourself</h2>
        <button
          type="button"
          className={`trial-button ${playing ? 'trial-button--active' : ''}`}
          disabled={!probed || running}
          onClick={() => void handleTogglePlay()}
        >
          {playing ? 'Pause' : 'Play'}
        </button>

        <div className="trial-seek-row">
          <div className="trial-seek-times">
            <span>{formatDuration(positionSec)}</span>
            <span>{probed ? formatDuration(probed.info.durationSec) : '0:00'}</span>
          </div>
          <input
            type="range"
            className="trial-range"
            aria-label="Song position"
            min={0}
            max={probed ? probed.info.durationSec : 1}
            step={0.05}
            value={Math.min(positionSec, probed ? probed.info.durationSec : 0)}
            disabled={!probed || running}
            onChange={(e) => handleSeek(Number(e.target.value))}
          />
        </div>

        <div className="trial-controls-grid trial-controls-grid--two">
          <button
            type="button"
            className={`trial-button ${loopOn ? 'trial-button--active' : ''}`}
            aria-pressed={loopOn}
            disabled={!probed || running}
            onClick={handleToggleLoop}
          >
            {loopOn && loopRange ? `Loop ${loopRange.a.toFixed(0)}–${loopRange.b.toFixed(0)}s` : 'Loop'}
          </button>
          <button
            type="button"
            className={`trial-button ${clickOn ? 'trial-button--active' : ''}`}
            aria-pressed={clickOn}
            disabled={!probed || running}
            onClick={handleToggleClick}
          >
            Click {clickOn ? 'On' : 'Off'}
          </button>
        </div>

        <div className="trial-controls-grid" role="group" aria-label="Playback speed">
          {SPEEDS.map((pct) => (
            <button
              key={pct}
              type="button"
              className={`trial-button ${speedPct === pct ? 'trial-button--active' : ''}`}
              aria-pressed={speedPct === pct}
              disabled={!probed || running}
              onClick={() => handleSpeed(pct)}
            >
              {pct}%
            </button>
          ))}
        </div>

        {playError && (
          <p className="trial-error" role="alert">
            {playError}
          </p>
        )}
      </section>

      {/* 3. Run the test */}
      <section className="trial-card">
        <h2 className="trial-card-title">3. Run the test</h2>
        <p className="trial-hint">
          Runs by itself in about 4 minutes using your song plus short tones made on this device.
        </p>

        <button
          type="button"
          className="trial-button trial-button--primary"
          disabled={!probed || running}
          onClick={() => void handleRunTest()}
          data-testid="run-test-button"
        >
          {running ? 'Running test...' : 'Run the test'}
        </button>

        {running && (
          <div className="trial-progress-box" data-testid="progress-box">
            <p className="trial-keep-open">Keep this page open and the screen on</p>
            <p className="trial-progress-line">{progressText} ({seconds} s)</p>
            <div className="trial-progress-track" role="progressbar" aria-valuenow={progressPct} aria-valuemin={0} aria-valuemax={100}>
              <div className="trial-progress-fill" style={{ width: `${progressPct}%` }} />
            </div>
          </div>
        )}

        {runError && (
          <p className="trial-error" role="alert" data-testid="run-error">
            {runError}
          </p>
        )}
        {runError && (
          <>
            <button
              type="button"
              className="trial-button trial-button--amber"
              onClick={() => void navigator.clipboard.writeText(runLog()).catch(() => undefined)}
            >
              Copy where it stopped
            </button>
            <textarea className="trial-copy-area" readOnly aria-label="Where the test stopped" value={runLog()} />
          </>
        )}

        {report && (
          <>
            <table className="trial-table" data-testid="results-table">
              <thead>
                <tr>
                  <th>Check</th>
                  <th>Result</th>
                  <th>Number</th>
                </tr>
              </thead>
              <tbody>
                {report.rows.map((row) => (
                  <tr key={row.id} data-row-id={row.id} data-row-status={row.status}>
                    <td>
                      {row.label}
                      <span className="trial-row-detail">{row.detail}</span>
                    </td>
                    <td>
                      <span className={badgeClass(row.status)}>{row.status}</span>
                    </td>
                    <td>{row.value}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            <button
              type="button"
              className="trial-button trial-button--amber"
              onClick={() => void handleCopy()}
              data-testid="copy-result-button"
            >
              {copied ? 'Copied!' : 'Copy the result'}
            </button>

            <textarea
              id="trial-report-text"
              className="trial-copy-area"
              readOnly
              aria-label="Full test result text"
              value={reportText}
            />
          </>
        )}
      </section>

      {/* 4. Listening questions */}
      <section className="trial-card">
        <h2 className="trial-card-title">4. What did you hear?</h2>
        <p className="trial-hint">Your answers are included in the copied result.</p>

        <div className="trial-question">
          <p className="trial-question-text">Did you hear a gap when the loop starts again?</p>
          <div className="trial-controls-grid">
            {ANSWER_CHOICES.map((choice) => (
              <button
                key={choice}
                type="button"
                className={`trial-button trial-button--small ${answers.loopGap === choice ? 'trial-button--active' : ''}`}
                aria-pressed={answers.loopGap === choice}
                onClick={() => setAnswer('loopGap', choice)}
              >
                {choice}
              </button>
            ))}
          </div>
        </div>

        <div className="trial-question">
          <p className="trial-question-text">Did it crackle?</p>
          <div className="trial-controls-grid">
            {ANSWER_CHOICES.map((choice) => (
              <button
                key={choice}
                type="button"
                className={`trial-button trial-button--small ${answers.crackle === choice ? 'trial-button--active' : ''}`}
                aria-pressed={answers.crackle === choice}
                onClick={() => setAnswer('crackle', choice)}
              >
                {choice}
              </button>
            ))}
          </div>
        </div>

        <div className="trial-question">
          <p className="trial-question-text">Did the click stay with the beat?</p>
          <div className="trial-controls-grid">
            {ANSWER_CHOICES.map((choice) => (
              <button
                key={choice}
                type="button"
                className={`trial-button trial-button--small ${answers.clickBeat === choice ? 'trial-button--active' : ''}`}
                aria-pressed={answers.clickBeat === choice}
                onClick={() => setAnswer('clickBeat', choice)}
              >
                {choice}
              </button>
            ))}
          </div>
        </div>
      </section>
    </main>
  );
}
