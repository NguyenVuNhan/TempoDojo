/**
 * Trial-only AudioWorkletProcessor that inspects frames leaving the stem-player
 * worklet in real time (used on phones where audio output cannot be recorded).
 */

declare const sampleRate: number;
declare const currentTime: number;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}
declare function registerProcessor(name: string, processor: new () => AudioWorkletProcessor): void;

export type ProbeCommand =
  | { type: 'armFirstSound'; token: number }
  | { type: 'startContinuity'; token: number; carrierExpected: boolean }
  | { type: 'stopContinuity' }
  | { type: 'startCapture'; token: number; skipFrames: number; captureFrames: number };

export type ProbeEvent =
  | { type: 'firstSound'; token: number; contextTime: number; frameIndex: number; peak: number }
  | {
      type: 'continuityStats';
      token: number;
      totalFrames: number;
      zeroBlocks: number;
      maxSilentSpanMs: number;
      silentSpansOver3ms: number;
      maxStepDelta: number;
    }
  | { type: 'captureDone'; token: number; samples: Float32Array; sampleRate: number; startContextTime: number };

const SILENCE_THRESHOLD = 1e-4;
const ENVELOPE_WINDOW = 66; // ~1.5 ms at 44.1 kHz (> half cycle of 440 Hz sine)
const CARRIER_SILENCE_ENV = 0.015;
const SILENT_SPAN_LIMIT_FRAMES = 132; // ~3.0 ms at 44.1 kHz

class TrialProbeProcessor extends AudioWorkletProcessor {
  private totalFrames = 0;

  // First-sound detector
  private firstSoundArmed = false;
  private firstSoundToken = 0;

  // Continuity detector
  private continuityActive = false;
  private continuityToken = 0;
  private continuityCarrier = false;
  private continuityFrames = 0;
  private continuityZeroBlocks = 0;
  private continuityStartedAudio = false;
  private envRing = new Float32Array(ENVELOPE_WINDOW);
  private envPos = 0;
  private silentRun = 0;
  private maxSilentRun = 0;
  private silentSpansOver3ms = 0;
  private prevSample = 0;
  private hasPrevSample = false;
  private maxStepDelta = 0;

  // Bounded capture (used for 1 s pitch check or short click-alignment capture)
  private captureActive = false;
  private captureToken = 0;
  private captureSkip = 0;
  private captureBuf: Float32Array | null = null;
  private captureWritten = 0;
  private captureStartContextTime = 0;

  constructor() {
    super();
    this.port.onmessage = (event: MessageEvent<ProbeCommand>) => this.onCommand(event.data);
  }

  private onCommand(cmd: ProbeCommand): void {
    switch (cmd.type) {
      case 'armFirstSound':
        this.firstSoundArmed = true;
        this.firstSoundToken = cmd.token;
        break;
      case 'startContinuity':
        this.continuityActive = true;
        this.continuityToken = cmd.token;
        this.continuityCarrier = cmd.carrierExpected;
        this.continuityFrames = 0;
        this.continuityZeroBlocks = 0;
        this.continuityStartedAudio = false;
        this.envRing.fill(0);
        this.envPos = 0;
        this.silentRun = 0;
        this.maxSilentRun = 0;
        this.silentSpansOver3ms = 0;
        this.hasPrevSample = false;
        this.maxStepDelta = 0;
        break;
      case 'stopContinuity':
        if (this.continuityActive) {
          this.continuityActive = false;
          this.port.postMessage({
            type: 'continuityStats',
            token: this.continuityToken,
            totalFrames: this.continuityFrames,
            zeroBlocks: this.continuityZeroBlocks,
            maxSilentSpanMs: (this.maxSilentRun / sampleRate) * 1000,
            silentSpansOver3ms: this.silentSpansOver3ms,
            maxStepDelta: this.maxStepDelta,
          } satisfies ProbeEvent);
        }
        break;
      case 'startCapture':
        this.captureActive = true;
        this.captureToken = cmd.token;
        this.captureSkip = Math.max(0, cmd.skipFrames);
        this.captureBuf = new Float32Array(Math.max(1, cmd.captureFrames));
        this.captureWritten = 0;
        this.captureStartContextTime = 0;
        break;
    }
  }

  process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const input = inputs[0];
    const output = outputs[0];
    const left = input && input[0];
    const right = input && input[1];
    const n = left ? left.length : output && output[0] ? output[0].length : 128;

    // Keep silent pass-through so destination stays silent (this node is a tap).
    if (output) {
      for (let c = 0; c < output.length; c++) output[c].fill(0);
    }

    if (!left) {
      this.totalFrames += n;
      return true;
    }

    let blockPeak = 0;
    for (let i = 0; i < n; i++) {
      const l = left[i];
      const r = right ? right[i] : l;
      const a = Math.max(Math.abs(l), Math.abs(r));
      if (a > blockPeak) blockPeak = a;

      if (this.firstSoundArmed && a > SILENCE_THRESHOLD) {
        this.firstSoundArmed = false;
        this.port.postMessage({
          type: 'firstSound',
          token: this.firstSoundToken,
          contextTime: currentTime + i / sampleRate,
          frameIndex: this.totalFrames + i,
          peak: a,
        } satisfies ProbeEvent);
      }

      if (this.continuityActive) {
        this.continuityFrames++;
        const mono = 0.5 * (l + r);
        this.envRing[this.envPos] = Math.abs(mono);
        this.envPos = (this.envPos + 1) % ENVELOPE_WINDOW;

        if (!this.continuityStartedAudio && a > CARRIER_SILENCE_ENV) {
          this.continuityStartedAudio = true;
        }
        if (this.continuityStartedAudio) {
          if (this.hasPrevSample) {
            const delta = Math.abs(mono - this.prevSample);
            if (delta > this.maxStepDelta) this.maxStepDelta = delta;
          }
          this.prevSample = mono;
          this.hasPrevSample = true;

          if (this.continuityCarrier) {
            let envPeak = 0;
            for (let k = 0; k < ENVELOPE_WINDOW; k++) {
              if (this.envRing[k] > envPeak) envPeak = this.envRing[k];
            }
            if (envPeak < CARRIER_SILENCE_ENV) {
              this.silentRun++;
              if (this.silentRun > this.maxSilentRun) this.maxSilentRun = this.silentRun;
              if (this.silentRun === SILENT_SPAN_LIMIT_FRAMES) {
                this.silentSpansOver3ms++;
              }
            } else {
              this.silentRun = 0;
            }
          }
        }
      }

      if (this.captureActive && this.captureBuf) {
        if (this.captureSkip > 0) {
          this.captureSkip--;
        } else {
          if (this.captureWritten === 0) {
            this.captureStartContextTime = currentTime + i / sampleRate;
          }
          this.captureBuf[this.captureWritten++] = 0.5 * (l + r);
          if (this.captureWritten >= this.captureBuf.length) {
            const doneBuf = this.captureBuf;
            this.captureActive = false;
            this.captureBuf = null;
            this.port.postMessage(
              {
                type: 'captureDone',
                token: this.captureToken,
                samples: doneBuf,
                sampleRate,
                startContextTime: this.captureStartContextTime,
              } satisfies ProbeEvent,
              [doneBuf.buffer],
            );
          }
        }
      }
    }

    if (this.continuityActive && this.continuityStartedAudio && blockPeak < 1e-6) {
      this.continuityZeroBlocks++;
    }

    this.totalFrames += n;
    return true;
  }
}

registerProcessor('trial-probe', TrialProbeProcessor);
