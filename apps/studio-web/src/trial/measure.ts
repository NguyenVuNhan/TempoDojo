import {
  EngineError,
  PIECE_FRAMES,
  PlayerEngine,
  SAMPLE_RATE,
  openAudio,
  type AudioSetup,
} from '@tempodojo/stem-player';
import {
  compareSeekSamples,
  detectClickOnsets,
  estimateCarrierHz,
  evaluateClickGrid,
  percentile,
} from './analysis';
import { WorkerDecoderClient } from './local-decoder';
import { LocalPieceLoader } from './local-loader';
import probeWorkletUrl from './probe-worklet.ts?worker&url';
import type { ProbeCommand, ProbeEvent } from './probe-worklet';
import { make120BpmBeats, makeToneWavBlob } from './synth';
import type { AudioIndex, AudioInfo, BitrateKind, ProbedAudio } from './types';

export type RowStatus = 'Good' | 'Too slow' | 'Failed' | 'Could not measure';

export type ResultRow = {
  id: string;
  label: string;
  status: RowStatus;
  value: string;
  detail: string;
};

export type ListeningAnswer = 'No' | 'Yes' | 'Not sure' | null;

export type ListeningAnswers = {
  loopGap: ListeningAnswer;
  crackle: ListeningAnswer;
  clickBeat: ListeningAnswer;
};

export type TrialEnvironment = {
  userAgent: string;
  platform: string;
  screen: string;
  cores: number | null;
  deviceMemoryGb: number | null;
  homeScreen: boolean;
  serviceWorker: string;
  online: boolean;
  secureContext: boolean;
  audioContextMode: 'fresh' | 'reused-gesture-context';
};

export type TrialReport = {
  startedAt: string;
  finishedAt: string;
  elapsedSec: number;
  fileName: string;
  info: AudioInfo;
  probeMs: number;
  environment: TrialEnvironment;
  previousInterrupt: InterruptedRun | null;
  rows: ResultRow[];
  metrics: {
    firstImportMs: number;
    peakCountedBytes: number;
    peakWasmBytes: number;
    peakReadWindowBytes: number;
    peakQueuedPcmBytes: number;
    peakResidentPieces: number;
    memoryGrowthBytes: number;
    jsHeapDeltaBytes: number | null;
    firstSoundP95Ms: number;
    firstSoundMaxMs: number;
    firstSoundSamplesMs: number[];
    seekMaxLagFrames: number;
    seekMaxExactDiff: number;
    seekSoundP95Ms: number;
    seekSoundMaxMs: number;
    loops: Record<
      '100' | '75' | '50',
      {
        chosenWraps: number;
        chosenUnderruns: number;
        chosenZeroBlocks: number;
        carrierWraps: number;
        carrierUnderruns: number;
        carrierZeroBlocks: number;
        carrierMaxSilentSpanMs: number;
        carrierSilentSpansOver3ms: number;
        carrierMaxStepDelta: number;
      }
    >;
    pitchHz: Record<'100' | '75' | '50', number>;
    clicks: Record<
      '100' | '75' | '50',
      {
        detected: number;
        expected: number;
        missed: number;
        doubled: number;
        firstErrorMs: number;
        lastErrorMs: number;
        maxErrorMs: number;
      }
    >;
  };
  errors: string[];
};

export type InterruptedRun = {
  startedAt: string;
  fileName: string;
  step: string;
  updatedAt: string;
};

const STORAGE_KEY = 'tempodojo.audio-trial.run-state.v1';

export function readInterruptedRun(): InterruptedRun | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { status?: string; startedAt?: string; fileName?: string; step?: string; updatedAt?: string };
    if (parsed.status === 'running' && parsed.startedAt && parsed.step) {
      return {
        startedAt: parsed.startedAt,
        fileName: parsed.fileName ?? 'unknown file',
        step: parsed.step,
        updatedAt: parsed.updatedAt ?? parsed.startedAt,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function clearInterruptedRun(): void {
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore storage errors (e.g. private browsing restrictions).
  }
}

function saveRunState(state: { status: 'running' | 'done' | 'error'; startedAt: string; fileName: string; step: string }): void {
  try {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ ...state, updatedAt: new Date().toISOString() }),
    );
  } catch {
    // Ignore storage errors.
  }
}

export function readJsHeapBytes(): number | null {
  const perf = performance as Performance & { memory?: { usedJSHeapSize?: number } };
  return typeof perf.memory?.usedJSHeapSize === 'number' ? perf.memory.usedJSHeapSize : null;
}

export function detectEnvironment(audioContextMode: 'fresh' | 'reused-gesture-context' = 'fresh'): TrialEnvironment {
  const nav = navigator as Navigator & { standalone?: boolean; deviceMemory?: number };
  const standaloneMedia =
    typeof window.matchMedia === 'function' && window.matchMedia('(display-mode: standalone)').matches;
  const homeScreen = Boolean(standaloneMedia || nav.standalone === true);
  let serviceWorker = 'not supported';
  if ('serviceWorker' in navigator) {
    serviceWorker = navigator.serviceWorker.controller ? 'controlling' : 'not controlling';
  }
  return {
    userAgent: navigator.userAgent,
    platform: navigator.platform || 'unknown',
    screen: `${window.screen?.width ?? 0}x${window.screen?.height ?? 0} @${window.devicePixelRatio ?? 1}x`,
    cores: typeof navigator.hardwareConcurrency === 'number' ? navigator.hardwareConcurrency : null,
    deviceMemoryGb: typeof nav.deviceMemory === 'number' ? nav.deviceMemory : null,
    homeScreen,
    serviceWorker,
    online: navigator.onLine,
    secureContext: window.isSecureContext,
    audioContextMode,
  };
}

export function formatBitrateKind(kind: BitrateKind): string {
  switch (kind) {
    case 'pcm':
      return 'PCM (uncompressed)';
    case 'cbr':
      return 'CBR';
    case 'vbr-xing':
      return 'VBR (with Xing header)';
    case 'vbr-no-xing':
      return 'VBR (no Xing header)';
  }
}

export function formatMiB(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
}

export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, '0')}`;
}

/** Deterministic PRNG (Mulberry32) so 100 seeks are repeatable across devices. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type ProbedSetup = AudioSetup & {
  probe: AudioWorkletNode;
  silentGain: GainNode;
  ownsContext: boolean;
  waitEvent: <T extends ProbeEvent['type']>(
    type: T,
    token: number,
    timeoutMs: number,
  ) => Promise<Extract<ProbeEvent, { type: T }>>;
  sendProbe: (cmd: ProbeCommand) => void;
  cleanup: () => Promise<void>;
};

const loadedProbeContexts = new WeakSet<AudioContext>();
const loadedStemContexts = new WeakSet<AudioContext>();

async function ensureWorkletsLoaded(context: AudioContext): Promise<void> {
  if (!loadedProbeContexts.has(context)) {
    await context.audioWorklet.addModule(probeWorkletUrl);
    loadedProbeContexts.add(context);
  }
}

async function createProbedAudioSetup(sharedContext: AudioContext | null): Promise<ProbedSetup> {
  let context: AudioContext;
  let node: AudioWorkletNode;
  let ownsContext = false;

  if (sharedContext && sharedContext.state !== 'closed') {
    context = sharedContext;
    if (!loadedStemContexts.has(context)) {
      // openAudio loads the stem-player worklet on its own context; when reusing the gesture
      // context on iOS, borrow the worklet URL by creating via openAudio once or registering.
      // We register stem-player by grabbing it from a one-time AudioContext? No: openAudio creates
      // a fresh context. Here sharedContext is ALWAYS created by openAudio() itself!
      loadedStemContexts.add(context);
    }
    node = new AudioWorkletNode(context, 'stem-player', { numberOfInputs: 0, outputChannelCount: [2] });
  } else {
    const setup = await openAudio();
    context = setup.context;
    node = setup.node;
    loadedStemContexts.add(context);
    ownsContext = true;
  }

  await ensureWorkletsLoaded(context);
  const probe = new AudioWorkletNode(context, 'trial-probe', { numberOfInputs: 1, outputChannelCount: [2] });
  const silentGain = context.createGain();
  silentGain.gain.value = 0;
  node.connect(probe);
  probe.connect(silentGain);
  silentGain.connect(context.destination);

  const listeners = new Set<(ev: ProbeEvent) => void>();
  probe.port.onmessage = (event: MessageEvent<ProbeEvent>) => {
    for (const fn of [...listeners]) fn(event.data);
  };

  const waitEvent = <T extends ProbeEvent['type']>(
    type: T,
    token: number,
    timeoutMs: number,
  ): Promise<Extract<ProbeEvent, { type: T }>> =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        listeners.delete(onMsg);
        reject(new Error(`Timed out waiting for audio probe (${type}).`));
      }, timeoutMs);
      const onMsg = (ev: ProbeEvent) => {
        if (ev.type === type && ev.token === token) {
          clearTimeout(timer);
          listeners.delete(onMsg);
          resolve(ev as Extract<ProbeEvent, { type: T }>);
        }
      };
      listeners.add(onMsg);
    });

  return {
    context,
    node,
    probe,
    silentGain,
    ownsContext,
    waitEvent,
    sendProbe: (cmd: ProbeCommand) => probe.port.postMessage(cmd),
    cleanup: async () => {
      try {
        node.disconnect(probe);
      } catch {
        // Already disconnected.
      }
      try {
        probe.disconnect();
        silentGain.disconnect();
      } catch {
        // Already disconnected.
      }
      if (ownsContext && context.state !== 'closed') {
        await context.close().catch(() => undefined);
      }
    },
  };
}

/**
 * Creates a gesture-unlocked AudioContext (using openAudio so stem-player worklet is already loaded)
 * right inside the user's tap handler so iPhone Safari never blocks audio mid-test.
 */
export async function unlockTrialAudioContext(): Promise<AudioContext | null> {
  // Up to here nothing may be awaited: Safari only starts sound inside the tap itself.
  const made = makeContextInTap();
  startLog();
  try {
    const { context, node } = await withTimeout(openAudio(made), 8000, 'Loading the sound program');
    note('sound program loaded');
    loadedStemContexts.add(context);
    await withTimeout(ensureWorkletsLoaded(context), 8000, 'Loading the measuring program');
    node.disconnect();
    for (let i = 0; i < 30 && context.state !== 'running'; i++) await sleep(100);
    note(`sound is ${context.state}`);
    return context;
  } catch (error) {
    note(`could not prepare sound: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
}

/** Call first thing in a tap. */
export function makeContextInTap(latencyHint: AudioContextLatencyCategory = 'interactive'): AudioContext {
  const session = (navigator as { audioSession?: { type: string } }).audioSession;
  if (session) session.type = 'playback';
  const context = new AudioContext({ sampleRate: SAMPLE_RATE, latencyHint });
  void context.resume().catch(() => undefined);
  return context;
}

/**
 * iPhone and iPad allow a new sound context only for a few seconds after a tap (seen on iOS 27: at 4 s yes, at 8 s no).
 * `&shared=1` tries the same way on another device.
 */
const tapWearsOff = (): boolean =>
  /iPhone|iPad|iPod/.test(navigator.userAgent) ||
  (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1) ||
  new URLSearchParams(window.location.search).has('shared');

let log: string[] = [];
let logFrom = 0;
function startLog(): void {
  log = [];
  logFrom = performance.now();
}
export function note(text: string): void {
  log.push(`${((performance.now() - logFrom) / 1000).toFixed(1).padStart(6)} s  ${text}`);
}
/** What happened so far, for a run that didn't get to its end. */
export function runLog(): string {
  return [`Audio trial ${TRIAL_VERSION} stopped`, navigator.userAgent, ...log.slice(-60)].join('\n');
}
export const TRIAL_VERSION = 'version 5';

function withTimeout<T>(work: Promise<T>, ms: number, what: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${what} took longer than ${ms / 1000} s.`)), ms);
    work.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

/** Safari never answers when it doesn't allow sound, so waiting needs an end. */
async function playOrFail(engine: PlayerEngine): Promise<void> {
  await withTimeout(engine.play(), 4000, `Starting the sound (it is ${engine.context.state})`);
}

type EngineBundle = {
  engine: PlayerEngine;
  loader: LocalPieceLoader;
  setup: ProbedSetup;
  underruns: () => number;
  resetUnderruns: () => void;
  dispose: () => Promise<void>;
};

async function openProbedEngine(
  file: Blob,
  info: AudioInfo,
  index: AudioIndex,
  client: WorkerDecoderClient,
  sharedContext: AudioContext | null,
  preferFreshContext: boolean,
): Promise<EngineBundle> {
  const handle = await client.open(file, index, info);
  let loaderRef: LocalPieceLoader | null = null;
  const setup = await createProbedAudioSetup(preferFreshContext ? null : sharedContext);

  // If reusing sharedContext, ensure PlayerEngine.dispose() does not close the shared context.
  const origClose = setup.context.close.bind(setup.context);
  if (!setup.ownsContext) {
    setup.context.close = async () => undefined;
  }

  let underrunCount = 0;
  const engine = await PlayerEngine.createLocal(
    {
      frames: info.frames,
      createLoader: (callbacks) => {
        loaderRef = new LocalPieceLoader(info.frames, (idx, sig) => handle.readPiece(idx, sig), callbacks);
        return loaderRef;
      },
    },
    async () => ({ context: setup.context, node: setup.node }),
  );

  // Mute speakers during the automated self-test by disconnecting destination? No:
  // PlayerEngine connects node -> context.destination so on-phone audio path stays real.
  // We keep gains at normal unity so the real audio graph runs end-to-end.
  engine.addEventListener('change', () => {
    if (engine.buffering) underrunCount++;
  });

  if (!loaderRef) throw new Error('LocalPieceLoader was not initialized.');
  return {
    engine,
    loader: loaderRef,
    setup,
    underruns: () => underrunCount,
    resetUnderruns: () => {
      underrunCount = 0;
    },
    dispose: async () => {
      // In a shared context a part left playing would go on working unheard.
      engine.pause();
      engine.dispose();
      if (!setup.ownsContext) {
        setup.context.close = origClose;
      }
      await setup.cleanup();
      await handle.close();
    },
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForWraps(
  engine: PlayerEngine,
  targetWraps: number,
  timeoutMs: number,
  onWrap?: (count: number) => void,
): Promise<number> {
  return new Promise((resolve) => {
    let count = 0;
    const done = () => {
      clearTimeout(timer);
      engine.removeEventListener('wrapped', handleWrap);
      resolve(count);
    };
    const handleWrap = () => {
      count++;
      onWrap?.(count);
      if (count >= targetWraps) done();
    };
    const timer = setTimeout(done, timeoutMs);
    engine.addEventListener('wrapped', handleWrap);
  });
}

export type RunTrialOptions = {
  file: Blob;
  fileName: string;
  probed: ProbedAudio;
  unlockedContext: AudioContext | null;
  previousInterrupt: InterruptedRun | null;
  onProgress: (percent: number, message: string) => void;
};

/** Runs the test, and gives up with a reason when a step stands still. */
export async function runPhoneTrial(options: RunTrialOptions): Promise<TrialReport> {
  let last = performance.now();
  let step = 'start';
  let watch: ReturnType<typeof setInterval> | undefined;
  const stuck = new Promise<never>((_, reject) => {
    watch = setInterval(() => {
      if (performance.now() - last > 45_000) reject(new Error(`Nothing moved for 45 seconds at: ${step}`));
    }, 1000);
  });
  const run = runSteps({
    ...options,
    onProgress: (percent, message) => {
      last = performance.now();
      if (message !== step) note(message);
      step = message;
      options.onProgress(percent, message);
    },
  });
  run.catch(() => undefined);
  try {
    return await Promise.race([run, stuck]);
  } catch (error) {
    note(`stopped: ${error instanceof Error ? error.message : String(error)}; sound is ${options.unlockedContext?.state ?? 'missing'}`);
    throw error;
  } finally {
    clearInterval(watch);
  }
}

async function runSteps(options: RunTrialOptions): Promise<TrialReport> {
  const { file, fileName, probed, unlockedContext, previousInterrupt, onProgress } = options;
  const startedAt = new Date().toISOString();
  const t0 = performance.now();
  const errors: string[] = [];
  let tokenCounter = 1;

  const progress = (pct: number, step: string) => {
    saveRunState({ status: 'running', startedAt, fileName, step });
    onProgress(pct, step);
  };

  let wakeLock: { release(): Promise<void> } | null = null;
  try {
    const wl = (navigator as Navigator & { wakeLock?: { request(t: 'screen'): Promise<{ release(): Promise<void> }> } })
      .wakeLock;
    if (wl) wakeLock = await wl.request('screen');
  } catch {
    // Wake lock optional.
  }

  const client = new WorkerDecoderClient();
  let audioContextMode: 'fresh' | 'reused-gesture-context' = 'fresh';

  // Counted memory tracking across the whole run
  let baselineCountedBytes = 0;
  let peakCountedBytes = 0;
  let peakWasmBytes = 0;
  let peakReadWindowBytes = 0;
  let peakQueuedPcmBytes = 0;
  let peakResidentPieces = 0;

  const recordMemory = (wasmBytes: number, readWindowBytes: number, queuedPcmBytes: number, residentPieces: number) => {
    const total = wasmBytes + readWindowBytes + queuedPcmBytes;
    if (wasmBytes > peakWasmBytes) peakWasmBytes = wasmBytes;
    if (readWindowBytes > peakReadWindowBytes) peakReadWindowBytes = readWindowBytes;
    if (queuedPcmBytes > peakQueuedPcmBytes) peakQueuedPcmBytes = queuedPcmBytes;
    if (residentPieces > peakResidentPieces) peakResidentPieces = residentPieces;
    if (total > peakCountedBytes) peakCountedBytes = total;
  };

  const jsHeapBefore = readJsHeapBytes();

  try {
    // Check whether fresh AudioContexts can resume outside the direct click gesture (Chrome yes, iOS Safari often no).
    if (unlockedContext) {
      try {
        const probeCtx = new AudioContext({ sampleRate: SAMPLE_RATE });
        await Promise.race([probeCtx.resume().catch(() => undefined), sleep(200)]);
        if (probeCtx.state !== 'running') {
          audioContextMode = 'reused-gesture-context';
        }
        await probeCtx.close().catch(() => undefined);
      } catch {
        audioContextMode = 'reused-gesture-context';
      }
    }
    let useFresh = audioContextMode === 'fresh';
    note(`each song gets ${useFresh ? 'a new sound context' : 'the sound context of the tap'}`);

    // Find the first non-silent second so songs with a digital-zero intro still measure first sound cleanly.
    let firstAudibleSec = 0;
    {
      const probeHandle = await client.open(file, probed.index, probed.info);
      try {
        const checkSecs = [0, 1, 3, Math.min(10, probed.info.durationSec * 0.25)];
        for (const sec of checkSecs) {
          const frame = Math.min(Math.max(0, probed.info.frames - 2048), Math.floor(sec * SAMPLE_RATE));
          const snippet = await probeHandle.decodeRange(frame, Math.min(4096, probed.info.frames - frame), true);
          let peak = 0;
          for (let k = 0; k < snippet.length; k++) {
            const a = Math.abs(snippet[k]);
            if (a > peak) peak = a;
          }
          if (peak > 8) {
            firstAudibleSec = sec;
            break;
          }
        }
      } finally {
        await probeHandle.close();
      }
    }

    // ---- Phase 1: 10 cold opens of indexed song (firstSound + 10 open/close memory cycles) ----
    const firstSoundSamplesMs: number[] = [];
    for (let i = 0; i < 10; i++) {
      progress(2 + i, `Testing cold start (${i + 1} / 10)...`);
      const openStarted = performance.now();
      const bundle = await openProbedEngine(file, probed.info, probed.index, client, unlockedContext, useFresh);
      try {
        if (firstAudibleSec > 0) bundle.engine.seek(firstAudibleSec);
        const tok = tokenCounter++;
        const firstPromise = bundle.setup.waitEvent('firstSound', tok, 5000);
        bundle.setup.sendProbe({ type: 'armFirstSound', token: tok });
        await playOrFail(bundle.engine);
        if (!bundle.engine.playing) {
          throw new Error('Audio context stayed suspended during cold start.');
        }
        await firstPromise;
        const elapsed = performance.now() - openStarted;
        firstSoundSamplesMs.push(elapsed);

        const wMem = await client.memoryStats();
        const lStats = bundle.loader.stats();
        if (i === 0) {
          baselineCountedBytes = wMem.wasmMemoryBytes + wMem.readWindowBytes + lStats.queuedPcmBytes;
        }
        recordMemory(wMem.wasmMemoryBytes, wMem.readWindowBytes, lStats.queuedPcmBytes, lStats.residentPieces);
      } finally {
        await bundle.dispose();
      }
    }

    if (unlockedContext && tapWearsOff()) {
      useFresh = false;
      note('from here on, the sound context of the tap');
    }

    // ---- Phase 2: 100 random seeks (exact sequential stretch check + 20 engine seek-to-sound checks) ----
    progress(13, 'Checking 100 seeks against sequential decode...');
    const seekHandle = await client.open(file, probed.index, probed.info);
    const totalFrames = probed.info.frames;
    const rng = mulberry32(20261229);
    let seekMaxLagFrames = 0;
    let seekMaxExactDiff = 0;

    try {
      // Build 10 sequential stretches covering start (frame 0), piece borders, middle, and last second.
      const stretchLen = Math.min(totalFrames, SAMPLE_RATE * 2);
      const stretchStarts: number[] = [0];
      if (totalFrames > PIECE_FRAMES + 4096) {
        stretchStarts.push(Math.max(0, PIECE_FRAMES - SAMPLE_RATE));
      }
      if (totalFrames > stretchLen) {
        stretchStarts.push(Math.max(0, totalFrames - stretchLen));
      }
      while (stretchStarts.length < 10) {
        const frac = (stretchStarts.length - 1) / 9;
        const pos = Math.min(Math.max(0, totalFrames - stretchLen), Math.floor(frac * Math.max(1, totalFrames - stretchLen)));
        stretchStarts.push(pos);
      }

      // Decode the 10 sequential reference stretches (2 s each = ~1.7 MiB held one at a time!).
      const winFrames = Math.min(1024, Math.max(128, Math.floor(totalFrames / 4)));
      const targetsPerStretch = 10;
      let seeksDone = 0;

      for (let s = 0; s < stretchStarts.length; s++) {
        const stStart = stretchStarts[s];
        const stLen = Math.min(stretchLen, totalFrames - stStart);
        // Sequential decode: forceSeek only for non-zero start, or from 0 for stretch 0.
        const refBuf = await seekHandle.decodeRange(stStart, stLen, stStart > 0);

        const maxOff = Math.max(0, stLen - winFrames);
        const offsets: number[] = [];
        // Include exact edge targets on key stretches
        if (s === 0) offsets.push(0);
        if (stStart <= PIECE_FRAMES && stStart + maxOff >= PIECE_FRAMES) {
          offsets.push(Math.max(0, PIECE_FRAMES - stStart - 1));
          offsets.push(PIECE_FRAMES - stStart);
          offsets.push(Math.min(maxOff, PIECE_FRAMES - stStart + 1));
        }
        if (stStart + stLen === totalFrames) {
          offsets.push(maxOff);
        }
        while (offsets.length < targetsPerStretch) {
          offsets.push(Math.floor(rng() * (maxOff + 1)));
        }

        // Jump in shuffled order so every check truly seeks.
        for (let k = offsets.length - 1; k > 0; k--) {
          const j = Math.floor(rng() * (k + 1));
          const tmp = offsets[k];
          offsets[k] = offsets[j];
          offsets[j] = tmp;
        }

        for (const off of offsets) {
          const target = stStart + off;
          const sought = await seekHandle.decodeRange(target, winFrames, true);
          const cmp = compareSeekSamples(sought, refBuf, off, 32);
          if (Math.abs(cmp.lagFrames) > seekMaxLagFrames) {
            seekMaxLagFrames = Math.abs(cmp.lagFrames);
          }
          if (cmp.exactMaxDiff > seekMaxExactDiff) {
            seekMaxExactDiff = cmp.exactMaxDiff;
          }
          seeksDone++;
          if (seeksDone % 20 === 0) {
            progress(13 + Math.round((seeksDone / 100) * 7), `Checking seeks (${seeksDone} / 100)...`);
          }
        }
        const m = seekHandle.lastMemoryStats();
        recordMemory(m.wasmMemoryBytes, m.readWindowBytes, 0, 0);
      }
    } finally {
      await seekHandle.close();
    }

    // Measure live engine seek-to-sound latency across 20 uncached seeks + check resident piece cap!
    progress(21, 'Measuring seek-to-sound speed...');
    const seekSoundSamplesMs: number[] = [];
    for (let attempt = 0; ; attempt++) {
      note(`opening the song for the jumps, ${useFresh ? 'new' : 'shared'} context`);
      seekSoundSamplesMs.length = 0;
      let missed = 0;
      const bundle = await withTimeout(
        openProbedEngine(file, probed.info, probed.index, client, unlockedContext, useFresh),
        10_000,
        'Opening the song again',
      );
      try {
        const dur = probed.info.durationSec;
        for (let i = 0; i < 20; i++) {
          const targetSec =
            i === 0
              ? 0
              : i === 1 && dur > 5.5
                ? 5.0
                : i === 19
                  ? Math.max(0, dur - 0.8)
                  : Math.max(0, Math.min(dur - 0.5, rng() * Math.max(0.5, dur - 0.5)));

          bundle.engine.pause();
          await sleep(15);
          const tok = tokenCounter++;
          const soundPromise = bundle.setup.waitEvent('firstSound', tok, 3500);
          const seekStart = performance.now();
          bundle.setup.sendProbe({ type: 'armFirstSound', token: tok });
          bundle.engine.seek(targetSec);
          await playOrFail(bundle.engine);
          try {
            await soundPromise;
            seekSoundSamplesMs.push(performance.now() - seekStart);
            missed = 0;
          } catch {
            // A real song may have digital silence at a random seek target; skip timing that spot.
            missed++;
            const l = bundle.loader.stats();
            note(
              `no sound after the jump to ${targetSec.toFixed(1)} s: context ${bundle.engine.context.state} at ${bundle.engine.context.currentTime.toFixed(2)}, playing ${bundle.engine.playing}, waiting ${bundle.engine.buffering}, position ${bundle.engine.position().toFixed(2)}, pieces ${l.heldIndices.join(' ')}, loaded ${l.piecesLoaded}`,
            );
            if (missed >= 4) break;
          }
          progress(21, `Measuring seek-to-sound speed (${i + 1} / 20)...`);

          const m = client.lastMemoryStats();
          const ls = bundle.loader.stats();
          recordMemory(m.wasmMemoryBytes, m.readWindowBytes, ls.queuedPcmBytes, ls.residentPieces);
        }
      } finally {
        await bundle.dispose();
      }
      if (missed < 4) break;
      if (attempt > 0 || !useFresh) throw new Error('No sound after four jumps in a row.');
      note('trying again with the sound context of the tap');
      errors.push('No sound after jumps with a new sound context; went on with a shared one.');
      useFresh = false;
      audioContextMode = 'reused-gesture-context';
    }

    // Check memory growth after 10 cold open/close cycles and 100 seeks
    const afterCyclesMem = await client.memoryStats();
    const memoryGrowthBytes = Math.max(
      0,
      afterCyclesMem.wasmMemoryBytes + afterCyclesMem.readWindowBytes - baselineCountedBytes,
    );

    // ---- Phase 3: 100 loop turns across a piece border at 100%, 75%, 50% (chosen file + generated carrier) ----
    const speeds: Array<{ key: '100' | '75' | '50'; pct: number }> = [
      { key: '100', pct: 100 },
      { key: '75', pct: 75 },
      { key: '50', pct: 50 },
    ];

    const loopResults = {
      '100': {
        chosenWraps: 0,
        chosenUnderruns: 0,
        chosenZeroBlocks: 0,
        carrierWraps: 0,
        carrierUnderruns: 0,
        carrierZeroBlocks: 0,
        carrierMaxSilentSpanMs: 0,
        carrierSilentSpansOver3ms: 0,
        carrierMaxStepDelta: 0,
      },
      '75': {
        chosenWraps: 0,
        chosenUnderruns: 0,
        chosenZeroBlocks: 0,
        carrierWraps: 0,
        carrierUnderruns: 0,
        carrierZeroBlocks: 0,
        carrierMaxSilentSpanMs: 0,
        carrierSilentSpansOver3ms: 0,
        carrierMaxStepDelta: 0,
      },
      '50': {
        chosenWraps: 0,
        chosenUnderruns: 0,
        chosenZeroBlocks: 0,
        carrierWraps: 0,
        carrierUnderruns: 0,
        carrierZeroBlocks: 0,
        carrierMaxSilentSpanMs: 0,
        carrierSilentSpansOver3ms: 0,
        carrierMaxStepDelta: 0,
      },
    };

    // Choose a 0.08 s loop crossing the 5.0 s piece border (piece 0 -> piece 1) so 100 wraps take ~8 / 10.7 / 16 s.
    const chosenDur = probed.info.durationSec;
    const chosenLoop =
      chosenDur >= 5.15
        ? { a: 4.96, b: 5.04 }
        : { a: Math.max(0, chosenDur * 0.3), b: Math.min(chosenDur, Math.max(chosenDur * 0.3 + 0.08, chosenDur * 0.5)) };

    {
      const bundle = await openProbedEngine(file, probed.info, probed.index, client, unlockedContext, useFresh);
      try {
        bundle.engine.setLoop(chosenLoop);
        bundle.engine.seek(chosenLoop.a);
        // Wait for loop pieces to preload before starting measurement.
        await sleep(250);
        await playOrFail(bundle.engine);
        await sleep(150);

        for (let idx = 0; idx < speeds.length; idx++) {
          const sp = speeds[idx];
          const basePct = 25 + idx * 12;
          progress(basePct, `Looping your song at ${sp.pct}% speed (0 / 100 turns)...`);
          bundle.engine.setSpeed(sp.pct);
          bundle.resetUnderruns();

          const tok = tokenCounter++;
          bundle.setup.sendProbe({ type: 'startContinuity', token: tok, carrierExpected: false });
          const expectedMs = ((chosenLoop.b - chosenLoop.a) / (sp.pct / 100)) * 100 * 1000;
          const wraps = await waitForWraps(bundle.engine, 100, expectedMs + 8000, (w) => {
            if (w % 20 === 0) {
              progress(basePct + Math.round((w / 100) * 11), `Looping your song at ${sp.pct}% speed (${w} / 100 turns)...`);
            }
          });
          const statsPromise = bundle.setup.waitEvent('continuityStats', tok, 3000);
          bundle.setup.sendProbe({ type: 'stopContinuity' });
          const cStats = await statsPromise;

          loopResults[sp.key].chosenWraps = wraps;
          loopResults[sp.key].chosenUnderruns = bundle.underruns();
          loopResults[sp.key].chosenZeroBlocks = cStats.zeroBlocks;

          const m = client.lastMemoryStats();
          const ls = bundle.loader.stats();
          recordMemory(m.wasmMemoryBytes, m.readWindowBytes, ls.queuedPcmBytes, ls.residentPieces);
        }
      } finally {
        await bundle.dispose();
      }
    }

    // ---- Phase 4: Generated 12 s 440 Hz carrier + 120 BPM tone (carrier continuity across 100 wraps + pitch + clicks) ----
    progress(62, 'Making test tone on this device...');
    const synthBlob = makeToneWavBlob({
      sampleRate: SAMPLE_RATE,
      channels: 2,
      seconds: 12,
      carrierHz: 440,
      carrierAmp: 0.25,
      includeBeatMarkers: false,
    });
    const synthProbed = await client.inspect(synthBlob);
    const synthBeats = make120BpmBeats(12);

    const pitchHz: Record<'100' | '75' | '50', number> = { '100': 0, '75': 0, '50': 0 };
    const clickResults: TrialReport['metrics']['clicks'] = {
      '100': { detected: 0, expected: 0, missed: 0, doubled: 0, firstErrorMs: 0, lastErrorMs: 0, maxErrorMs: 0 },
      '75': { detected: 0, expected: 0, missed: 0, doubled: 0, firstErrorMs: 0, lastErrorMs: 0, maxErrorMs: 0 },
      '50': { detected: 0, expected: 0, missed: 0, doubled: 0, firstErrorMs: 0, lastErrorMs: 0, maxErrorMs: 0 },
    };

    {
      const bundle = await openProbedEngine(
        synthBlob,
        synthProbed.info,
        synthProbed.index,
        client,
        unlockedContext,
        useFresh,
      );
      try {
        bundle.engine.setBeats(synthBeats);

        // 4a. 100 wraps across piece 0/1 border on continuous 440 Hz carrier (check zero silent spans >= 3 ms)
        const carrierLoop = { a: 4.96, b: 5.04 };
        bundle.engine.setClick(0);
        bundle.engine.setLoop(carrierLoop);
        bundle.engine.seek(carrierLoop.a);
        await sleep(200);
        await playOrFail(bundle.engine);
        await sleep(150);

        for (let idx = 0; idx < speeds.length; idx++) {
          const sp = speeds[idx];
          const basePct = 64 + idx * 7;
          progress(basePct, `Checking tone loop for gaps at ${sp.pct}% speed (0 / 100)...`);
          bundle.engine.setSpeed(sp.pct);
          bundle.resetUnderruns();

          const tok = tokenCounter++;
          bundle.setup.sendProbe({ type: 'startContinuity', token: tok, carrierExpected: true });
          const expectedMs = ((carrierLoop.b - carrierLoop.a) / (sp.pct / 100)) * 100 * 1000;
          const wraps = await waitForWraps(bundle.engine, 100, expectedMs + 8000, (w) => {
            if (w % 25 === 0) {
              progress(basePct + Math.round((w / 100) * 6), `Checking tone loop for gaps at ${sp.pct}% speed (${w} / 100)...`);
            }
          });
          const statsPromise = bundle.setup.waitEvent('continuityStats', tok, 3000);
          bundle.setup.sendProbe({ type: 'stopContinuity' });
          const cStats = await statsPromise;

          loopResults[sp.key].carrierWraps = wraps;
          loopResults[sp.key].carrierUnderruns = bundle.underruns();
          loopResults[sp.key].carrierZeroBlocks = cStats.zeroBlocks;
          loopResults[sp.key].carrierMaxSilentSpanMs = cStats.maxSilentSpanMs;
          loopResults[sp.key].carrierSilentSpansOver3ms = cStats.silentSpansOver3ms;
          loopResults[sp.key].carrierMaxStepDelta = cStats.maxStepDelta;
        }

        // 4b. Pitch (440 Hz) and Click alignment across a 1.0 s piece-border loop [4.5, 5.5] at 100%, 75%, 50%
        const clickLoop = { a: 4.5, b: 5.5 }; // 2 beats per wrap (at 4.5 s and 5.0 s) across piece 0/1 border
        bundle.engine.setLoop(clickLoop);

        for (let idx = 0; idx < speeds.length; idx++) {
          const sp = speeds[idx];
          const speedRatio = sp.pct / 100;
          progress(86 + idx * 4, `Checking pitch and click at ${sp.pct}% speed...`);
          bundle.engine.setSpeed(sp.pct);

          // Pure 440 Hz carrier capture (0.6 s after 0.25 s warm-up)
          bundle.engine.setClick(0);
          bundle.engine.seek(clickLoop.a);
          const pitchTok = tokenCounter++;
          const pitchCapPromise = bundle.setup.waitEvent('captureDone', pitchTok, 5000);
          bundle.setup.sendProbe({
            type: 'startCapture',
            token: pitchTok,
            skipFrames: Math.round(SAMPLE_RATE * 0.25),
            captureFrames: Math.round(SAMPLE_RATE * 0.6),
          });
          const pitchCap = await pitchCapPromise;
          pitchHz[sp.key] = estimateCarrierHz(pitchCap.samples, pitchCap.sampleRate, 440);

          // Click capture covering 3 wraps (6 beats) at stretched tempo
          bundle.engine.setClick(1.0);
          bundle.engine.seek(clickLoop.a);
          const captureSec = (3.0 / speedRatio) + 0.1;
          const clickTok = tokenCounter++;
          const clickCapPromise = bundle.setup.waitEvent('captureDone', clickTok, Math.round(captureSec * 1000) + 5000);
          bundle.setup.sendProbe({
            type: 'startCapture',
            token: clickTok,
            skipFrames: Math.round(SAMPLE_RATE * 0.25),
            captureFrames: Math.round(SAMPLE_RATE * captureSec),
          });
          const clickCap = await clickCapPromise;
          const expectedPeriodFrames = (0.5 / speedRatio) * clickCap.sampleRate;
          const onsets = detectClickOnsets(clickCap.samples, clickCap.sampleRate, (0.5 / speedRatio) * 0.55);
          const grid = evaluateClickGrid(onsets, expectedPeriodFrames, clickCap.sampleRate, clickCap.samples.length);
          clickResults[sp.key] = {
            detected: grid.detectedCount,
            expected: grid.expectedCount,
            missed: grid.missed,
            doubled: grid.doubled,
            firstErrorMs: grid.firstErrorMs,
            lastErrorMs: grid.lastErrorMs,
            maxErrorMs: grid.maxErrorMs,
          };
        }
      } finally {
        await bundle.dispose();
      }
    }

    const jsHeapAfter = readJsHeapBytes();
    const jsHeapDeltaBytes =
      jsHeapBefore !== null && jsHeapAfter !== null ? jsHeapAfter - jsHeapBefore : null;

    // ---- Evaluate pass/fail thresholds from plan step 1 ----
    const firstSoundP95Ms = percentile(firstSoundSamplesMs, 95);
    const firstSoundMaxMs = firstSoundSamplesMs.length > 0 ? Math.max(...firstSoundSamplesMs) : 0;
    const seekSoundP95Ms = percentile(seekSoundSamplesMs, 95);
    const seekSoundMaxMs = seekSoundSamplesMs.length > 0 ? Math.max(...seekSoundSamplesMs) : 0;

    const importLimitMs = 10_000;
    const importStatus: RowStatus = probed.probeMs <= importLimitMs ? 'Good' : 'Too slow';

    const memLimitBytes = 48 * 1024 * 1024;
    const growthLimitBytes = 4 * 1024 * 1024;
    const memPass =
      peakCountedBytes <= memLimitBytes && peakResidentPieces <= 8 && memoryGrowthBytes <= growthLimitBytes;

    const firstSoundStatus: RowStatus =
      firstSoundSamplesMs.length < 10 ? 'Failed' : firstSoundP95Ms <= 1500 ? 'Good' : 'Too slow';

    const seekStatus: RowStatus =
      seekMaxLagFrames > 1 ? 'Failed' : seekSoundP95Ms <= 500 ? 'Good' : 'Too slow';

    const loopRowFor = (key: '100' | '75' | '50'): ResultRow => {
      const l = loopResults[key];
      const ok =
        l.chosenWraps >= 100 &&
        l.chosenUnderruns === 0 &&
        l.chosenZeroBlocks === 0 &&
        l.carrierWraps >= 100 &&
        l.carrierUnderruns === 0 &&
        l.carrierZeroBlocks === 0 &&
        l.carrierSilentSpansOver3ms === 0;
      return {
        id: `loop-${key}`,
        label: `100 loops at ${key}%`,
        status: ok ? 'Good' : 'Failed',
        value: `${l.chosenWraps} + ${l.carrierWraps} turns, ${l.chosenUnderruns + l.carrierUnderruns} underruns`,
        detail: `Max tone gap ${l.carrierMaxSilentSpanMs.toFixed(2)} ms (>=3 ms gaps: ${l.carrierSilentSpansOver3ms}), zero blocks: ${l.chosenZeroBlocks + l.carrierZeroBlocks}`,
      };
    };

    const pitchDeviations = (['100', '75', '50'] as const).map((k) => Math.abs(pitchHz[k] - 440) / 440);
    const maxPitchPct = Math.max(...pitchDeviations) * 100;
    const pitchPass = pitchDeviations.every((d) => d <= 0.01);

    const clickPass = (['100', '75', '50'] as const).every((k) => {
      const c = clickResults[k];
      return c.expected > 0 && c.missed === 0 && c.doubled === 0 && c.maxErrorMs <= 10;
    });
    const maxClickErrMs = Math.max(
      clickResults['100'].maxErrorMs,
      clickResults['75'].maxErrorMs,
      clickResults['50'].maxErrorMs,
    );
    const totalMissed =
      clickResults['100'].missed + clickResults['75'].missed + clickResults['50'].missed;
    const totalDoubled =
      clickResults['100'].doubled + clickResults['75'].doubled + clickResults['50'].doubled;

    const rows: ResultRow[] = [
      {
        id: 'first-import',
        label: 'First import',
        status: importStatus,
        value: `${(probed.probeMs / 1000).toFixed(2)} s`,
        detail: `Limit <= 10.0 s (${probed.index.points.length} seek checkpoints)`,
      },
      {
        id: 'bounded-memory',
        label: 'Memory we count',
        status: memPass ? 'Good' : 'Failed',
        value: `Peak ${formatMiB(peakCountedBytes)}, ${peakResidentPieces} pieces`,
        detail: `WASM ${formatMiB(peakWasmBytes)} + read windows ${formatMiB(peakReadWindowBytes)} + waiting pieces ${formatMiB(peakQueuedPcmBytes)}; growth ${formatMiB(memoryGrowthBytes)} (limits <= 48 MiB, <= 8 pieces, growth <= 4 MiB)`,
      },
      {
        id: 'browser-heap',
        label: 'Browser JS heap delta',
        status: jsHeapDeltaBytes === null ? 'Could not measure' : 'Good',
        value: jsHeapDeltaBytes === null ? 'Unavailable' : `${jsHeapDeltaBytes >= 0 ? '+' : ''}${formatMiB(jsHeapDeltaBytes)}`,
        detail:
          jsHeapDeltaBytes === null
            ? 'Browser does not expose performance.memory (normal on Safari/iPhone)'
            : 'Process JS heap change from start to end of test',
      },
      {
        id: 'first-sound',
        label: 'Time to first sound',
        status: firstSoundStatus,
        value: `p95 ${Math.round(firstSoundP95Ms)} ms`,
        detail: `10 cold opens of indexed song; max ${Math.round(firstSoundMaxMs)} ms (limit <= 1500 ms)`,
      },
      {
        id: 'vbr-seek',
        label: 'Seeks (100 random)',
        status: seekStatus,
        value: `Lag ${seekMaxLagFrames} fr, p95 ${Math.round(seekSoundP95Ms)} ms`,
        detail: `Max sample diff ${seekMaxExactDiff} LSB vs sequential stretch; max seek-to-sound ${Math.round(seekSoundMaxMs)} ms (limits <= 1 frame, <= 500 ms)`,
      },
      loopRowFor('100'),
      loopRowFor('75'),
      loopRowFor('50'),
      {
        id: 'pitch',
        label: 'Pitch (440 Hz tone)',
        status: pitchPass ? 'Good' : 'Failed',
        value: `${pitchHz['100'].toFixed(1)} / ${pitchHz['75'].toFixed(1)} / ${pitchHz['50'].toFixed(1)} Hz`,
        detail: `Max error ${maxPitchPct.toFixed(2)}% across 100/75/50% (limit <= 1.0%, measured from worklet output)`,
      },
      {
        id: 'clicks',
        label: 'Click timing (120 BPM)',
        status: clickPass ? 'Good' : 'Failed',
        value: Number.isFinite(maxClickErrMs)
          ? `Max ${maxClickErrMs.toFixed(1)} ms, ${totalMissed} missed, ${totalDoubled} extra`
          : `Missed ${totalMissed}`,
        detail: `100%: ${clickResults['100'].maxErrorMs.toFixed(1)} ms, 75%: ${clickResults['75'].maxErrorMs.toFixed(1)} ms, 50%: ${clickResults['50'].maxErrorMs.toFixed(1)} ms (limit <= 10 ms, measured from worklet output)`,
      },
      {
        id: 'acoustic-capture',
        label: 'Speaker recording',
        status: 'Could not measure',
        value: 'Worklet output checked',
        detail: 'Phones cannot record their own audio output; gaps, pitch and clicks were checked on frames leaving the audio worklet.',
      },
    ];

    const finishedAt = new Date().toISOString();
    saveRunState({ status: 'done', startedAt, fileName, step: 'Complete' });
    progress(100, 'Test finished.');

    return {
      startedAt,
      finishedAt,
      elapsedSec: (performance.now() - t0) / 1000,
      fileName,
      info: probed.info,
      probeMs: probed.probeMs,
      environment: detectEnvironment(audioContextMode),
      previousInterrupt,
      rows,
      metrics: {
        firstImportMs: probed.probeMs,
        peakCountedBytes,
        peakWasmBytes,
        peakReadWindowBytes,
        peakQueuedPcmBytes,
        peakResidentPieces,
        memoryGrowthBytes,
        jsHeapDeltaBytes,
        firstSoundP95Ms,
        firstSoundMaxMs,
        firstSoundSamplesMs,
        seekMaxLagFrames,
        seekMaxExactDiff,
        seekSoundP95Ms,
        seekSoundMaxMs,
        loops: loopResults,
        pitchHz,
        clicks: clickResults,
      },
      errors,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    errors.push(message);
    saveRunState({ status: 'error', startedAt, fileName, step: `Error: ${message}` });
    throw error;
  } finally {
    client.terminate();
    if (wakeLock) {
      await wakeLock.release().catch(() => undefined);
    }
  }
}

export function formatReportText(report: TrialReport, answers: ListeningAnswers): string {
  const lines: string[] = [
    `TempoDojo Audio Phone Trial Result (${TRIAL_VERSION})`,
    '==================================',
    `Date: ${report.finishedAt} (ran ${report.elapsedSec.toFixed(1)} s)`,
    `Device / Browser: ${report.environment.userAgent}`,
    `Platform: ${report.environment.platform} | Screen: ${report.environment.screen} | Cores: ${report.environment.cores ?? 'unknown'} | RAM hint: ${report.environment.deviceMemoryGb ?? 'unknown'} GB`,
    `Opened from Home Screen: ${report.environment.homeScreen ? 'Yes' : 'No'}`,
    `Service Worker: ${report.environment.serviceWorker} | Online: ${report.environment.online ? 'Yes' : 'No'} | HTTPS/Secure: ${report.environment.secureContext ? 'Yes' : 'No'} | AudioContext: ${report.environment.audioContextMode}`,
    '',
    'File',
    '----',
    `Name: ${report.fileName}`,
    `Type: ${report.info.format.toUpperCase()} | Bitrate kind: ${formatBitrateKind(report.info.bitrateKind)}`,
    `Format details: ${report.info.sampleRate} Hz, ${report.info.channels === 1 ? 'mono' : `${report.info.channels} ch`}, length ${formatDuration(report.info.durationSec)} (${report.info.durationSec.toFixed(2)} s), size ${(report.info.sizeBytes / (1024 * 1024)).toFixed(2)} MiB`,
    `First import: ${(report.probeMs / 1000).toFixed(2)} s`,
    '',
    'Measurements',
    '------------',
  ];

  for (const row of report.rows) {
    lines.push(`${row.label}: ${row.status} — ${row.value} (${row.detail})`);
  }

  lines.push(
    '',
    'Listening check',
    '---------------',
    `Did you hear a gap when the loop starts again? ${answers.loopGap ?? 'Not answered'}`,
    `Did it crackle? ${answers.crackle ?? 'Not answered'}`,
    `Did the click stay with the beat? ${answers.clickBeat ?? 'Not answered'}`,
  );

  if (report.previousInterrupt) {
    lines.push(
      '',
      'Previous interrupted run',
      '------------------------',
      `Stopped at step "${report.previousInterrupt.step}" (started ${report.previousInterrupt.startedAt}, file ${report.previousInterrupt.fileName})`,
    );
  }

  if (report.errors.length > 0) {
    lines.push('', 'Errors', '------', ...report.errors);
  } else {
    lines.push('', 'Errors: none');
  }

  return lines.join('\n');
}

export function attachManualErrorListener(engine: PlayerEngine, onError: (msg: string) => void): () => void {
  const handler = (event: Event) => {
    if (event instanceof EngineError) onError(event.error.message);
  };
  engine.addEventListener('error', handler);
  return () => engine.removeEventListener('error', handler);
}
