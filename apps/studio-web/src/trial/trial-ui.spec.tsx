import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { formatReportText, readInterruptedRun, type TrialReport } from './measure';
import { isAudioTrialSearch } from './route';
import { TrialScreen } from './TrialScreen';

const STORAGE_KEY = 'tempodojo.audio-trial.run-state.v1';

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  vi.restoreAllMocks();
});

describe('trial routing and lazy loading', () => {
  test('normal app does not load the trial without ?audio-trial=1', async () => {
    expect(isAudioTrialSearch('')).toBe(false);
    expect(isAudioTrialSearch('?foo=bar')).toBe(false);
    expect(isAudioTrialSearch('?audio-trial=0')).toBe(false);
    expect(isAudioTrialSearch('?audio-trial=true')).toBe(false);
    expect(isAudioTrialSearch('?audio-trial=1')).toBe(true);
    expect(isAudioTrialSearch('?x=1&audio-trial=1')).toBe(true);

    // Verify main.tsx mounts App and never imports ./trial/mount when search has no audio-trial=1.
    const rootEl = document.createElement('div');
    rootEl.id = 'root';
    document.body.appendChild(rootEl);
    window.history.replaceState({}, '', '/');

    const mountSpy = vi.fn();
    vi.resetModules();
    vi.doMock('./mount', () => ({ mountAudioTrial: mountSpy }));
    vi.doMock('../app/app', () => ({ default: () => <div data-testid="normal-app">Normal App</div> }));
    vi.doMock('@tempodojo/storage', () => ({ requestPersistentStorage: vi.fn(() => Promise.resolve()) }));

    await import('../main');
    await vi.waitFor(() => expect(screen.getByTestId('normal-app')).toBeInTheDocument());
    expect(mountSpy).not.toHaveBeenCalled();

    rootEl.remove();
  });
});

describe('TrialScreen UI and persistence', () => {
  test('shows an interruption notice when a previous run was killed mid-test', () => {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        status: 'running',
        startedAt: '2026-12-29T10:00:00.000Z',
        updatedAt: '2026-12-29T10:00:30.000Z',
        fileName: 'song.mp3',
        step: 'Looping your song at 75% speed (40 / 100 turns)...',
      }),
    );

    expect(readInterruptedRun()?.step).toContain('75%');

    render(<TrialScreen />);
    const banner = screen.getByTestId('interrupted-banner');
    expect(banner).toHaveTextContent(/stopped before it finished/i);
    expect(banner).toHaveTextContent(/75%/);

    fireEvent.click(screen.getByRole('button', { name: /dismiss notice/i }));
    expect(screen.queryByTestId('interrupted-banner')).not.toBeInTheDocument();
    expect(readInterruptedRun()).toBeNull();
  });

  test('renders plain-English controls and includes listening answers in formatted report text', () => {
    render(<TrialScreen />);
    expect(screen.getByRole('button', { name: 'Choose a song' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Play' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Run the test' })).toBeDisabled();
    expect(screen.getByText('Did you hear a gap when the loop starts again?')).toBeInTheDocument();
    expect(screen.getByText('Did it crackle?')).toBeInTheDocument();
    expect(screen.getByText('Did the click stay with the beat?')).toBeInTheDocument();

    const sampleReport: TrialReport = {
      startedAt: '2026-12-29T10:00:00.000Z',
      finishedAt: '2026-12-29T10:01:25.000Z',
      elapsedSec: 85.2,
      fileName: 'test-song.mp3',
      info: {
        format: 'mp3',
        bitrateKind: 'vbr-xing',
        channels: 2,
        sampleRate: 44100,
        srcFrames: 13230000,
        frames: 13230000,
        durationSec: 300,
        sizeBytes: 5_000_000,
      },
      probeMs: 320,
      environment: {
        userAgent: 'TestAgent/1.0',
        platform: 'iPhone',
        screen: '390x844 @3x',
        cores: 6,
        deviceMemoryGb: null,
        homeScreen: true,
        serviceWorker: 'controlling',
        online: false,
        secureContext: true,
        audioContextMode: 'reused-gesture-context',
      },
      previousInterrupt: null,
      rows: [
        { id: 'first-sound', label: 'Time to first sound', status: 'Good', value: 'p95 140 ms', detail: '10 cold opens' },
      ],
      metrics: {
        firstImportMs: 320,
        peakCountedBytes: 10_000_000,
        peakWasmBytes: 2_097_152,
        peakReadWindowBytes: 262_144,
        peakQueuedPcmBytes: 7_056_000,
        peakResidentPieces: 8,
        memoryGrowthBytes: 0,
        jsHeapDeltaBytes: null,
        firstSoundP95Ms: 140,
        firstSoundMaxMs: 180,
        firstSoundSamplesMs: [140],
        seekMaxLagFrames: 0,
        seekMaxExactDiff: 0,
        seekSoundP95Ms: 90,
        seekSoundMaxMs: 110,
        loops: {
          '100': { chosenWraps: 100, chosenUnderruns: 0, chosenZeroBlocks: 0, carrierWraps: 100, carrierUnderruns: 0, carrierZeroBlocks: 0, carrierMaxSilentSpanMs: 0, carrierSilentSpansOver3ms: 0, carrierMaxStepDelta: 0.05 },
          '75': { chosenWraps: 100, chosenUnderruns: 0, chosenZeroBlocks: 0, carrierWraps: 100, carrierUnderruns: 0, carrierZeroBlocks: 0, carrierMaxSilentSpanMs: 0, carrierSilentSpansOver3ms: 0, carrierMaxStepDelta: 0.05 },
          '50': { chosenWraps: 100, chosenUnderruns: 0, chosenZeroBlocks: 0, carrierWraps: 100, carrierUnderruns: 0, carrierZeroBlocks: 0, carrierMaxSilentSpanMs: 0, carrierSilentSpansOver3ms: 0, carrierMaxStepDelta: 0.05 },
        },
        pitchHz: { '100': 440, '75': 440, '50': 440 },
        clicks: {
          '100': { detected: 6, expected: 6, missed: 0, doubled: 0, firstErrorMs: 0.5, lastErrorMs: 0.5, maxErrorMs: 0.5 },
          '75': { detected: 6, expected: 6, missed: 0, doubled: 0, firstErrorMs: 0.6, lastErrorMs: 0.6, maxErrorMs: 0.6 },
          '50': { detected: 6, expected: 6, missed: 0, doubled: 0, firstErrorMs: 0.7, lastErrorMs: 0.7, maxErrorMs: 0.7 },
        },
      },
      errors: [],
    };

    const text = formatReportText(sampleReport, { loopGap: 'No', crackle: 'No', clickBeat: 'Yes' });
    expect(text).toContain('Opened from Home Screen: Yes');
    expect(text).toContain('Type: MP3 | Bitrate kind: VBR (with Xing header)');
    expect(text).toContain('Did you hear a gap when the loop starts again? No');
    expect(text).toContain('Did it crackle? No');
    expect(text).toContain('Did the click stay with the beat? Yes');
    expect(text).toContain('Time to first sound: Good');
  });
});
