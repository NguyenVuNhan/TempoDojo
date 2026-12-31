import { audioBeats, type AudioIndex, type AudioSong, type GridBeat } from '@tempodojo/core-songlab';
import type { VideoPlayer } from '@tempodojo/youtube';
import { PlayerEngine } from './audio/engine';
import type { AudioSource } from './local-decoder';
import type { LocalSoundEngine } from './sound-engine';
import { SAMPLE_RATE, type Range } from './types';

export interface AudioPlayer extends VideoPlayer {
  setLoop(range: Range | null): void;
  onLoopPass(cb: () => void): () => void;
  setGrid(beats: GridBeat[], bpm: number | null, countIn: boolean): void;
  /** 0–100, like the split player's click. */
  setClick(level: number): void;
  onCount(cb: (digit: number | null) => void): () => void;
  /** `notLoaded`: a file of the player itself is missing. */
  onError(cb: (notLoaded?: boolean) => void): () => void;
}

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
const percent = (rate: number) => clamp(Math.round(rate * 100), 25, 200);
const gain = (level: number) => (clamp(level, 0, 100) / 100) ** 2;

function listeners<T extends (...args: never[]) => void>() {
  const callbacks = new Set<T>();
  return {
    subscribe(cb: T) {
      callbacks.add(cb);
      return () => callbacks.delete(cb);
    },
    emit(...args: Parameters<T>) {
      for (const cb of callbacks) cb(...args);
    },
    clear: () => callbacks.clear(),
  };
}

/** Controls work immediately. Only the first Play tap may open the sound device. */
export function openLocal(song: AudioSong, source: AudioSource, index: AudioIndex): AudioPlayer {
  const duration = song.audio.frames / SAMPLE_RATE;
  let engine: LocalSoundEngine | undefined;
  let opening = false;
  let wanted = false;
  let destroyed = false;
  let reported = false;
  let position = 0;
  let start = 0;
  let speed = percent(song.lastPercent / 100);
  let beats = audioBeats(song);
  let bpm = song.audio.countIn ? song.bpm : null;
  let click = song.mix?.click ? gain(song.mix.clickLevel) : 0;
  let loop: Range | null = song.loop?.kind === 'time' ? { a: song.loop.startSec, b: song.loop.endSec } : null;
  const playing = listeners<(value: boolean) => void>();
  const ended = listeners<() => void>();
  const errors = listeners<(notLoaded?: boolean) => void>();
  const passes = listeners<() => void>();
  const counts = listeners<(digit: number | null) => void>();

  function report() {
    const value = !!engine?.playing;
    if (reported === value) return;
    reported = value;
    if (!value) wanted = false;
    playing.emit(value);
  }

  function fail(error?: unknown) {
    if (destroyed) return;
    wanted = false;
    engine?.pause();
    // Fetching the worklet's script fails with an AbortError.
    errors.emit(['PartNotLoaded', 'AbortError'].includes((error as Error | undefined)?.name ?? ''));
  }

  function attach(sound: LocalSoundEngine) {
    opening = false;
    if (destroyed) {
      sound.dispose();
      return;
    }
    engine = sound;
    sound.addEventListener('change', report);
    sound.addEventListener('error', () => fail());
    sound.addEventListener('ended', () => {
      start = 0;
      ended.emit();
    });
    sound.addEventListener('wrapped', () => {
      if (!loop) return;
      const full = start <= loop.a;
      start = loop.a;
      if (full) passes.emit();
    });
    sound.addEventListener('count', event => counts.emit((event as CustomEvent<number | null>).detail));
    sound.setSpeed(speed);
    sound.setBeats(beats);
    sound.setCountIn(bpm);
    sound.setClick(click);
    if (loop) sound.setLoop(loop);
    if (position) sound.seek(position);
    if (wanted) void sound.play(true).catch(fail);
  }

  return {
    ready: Promise.resolve(),
    play() {
      if (destroyed) return;
      wanted = true;
      if (engine) void engine.play().catch(fail);
      else if (!opening) {
        opening = true;
        void PlayerEngine.createLocal(song, source, index).then(attach, (error) => {
          opening = false;
          fail(error);
        });
      }
    },
    pause() {
      wanted = false;
      engine?.pause();
    },
    seek(sec) {
      if (!Number.isFinite(sec)) return;
      start = position = clamp(sec, 0, (song.audio.frames - 1) / SAMPLE_RATE);
      engine?.seek(position);
    },
    time: () => engine?.position() ?? position,
    duration: () => duration,
    rates: () => Array.from({ length: 176 }, (_, i) => (25 + i) / 100),
    setRate(rate) {
      if (!Number.isFinite(rate)) return;
      speed = percent(rate);
      engine?.setSpeed(speed);
    },
    setLoop(range) {
      const a = Math.max(0, range?.a ?? 0);
      const b = Math.min(duration, range?.b ?? 0);
      const next = b > a ? { a, b } : null;
      if (next?.a === loop?.a && next?.b === loop?.b) return;
      loop = next;
      start = engine?.position() ?? position;
      engine?.setLoop(loop);
    },
    setGrid(grid, tempo, countIn) {
      beats = grid;
      bpm = countIn && tempo && Number.isFinite(tempo) && tempo > 0 ? tempo : null;
      engine?.setBeats(beats);
      engine?.setCountIn(bpm);
    },
    setClick(level) {
      click = Number.isFinite(level) ? gain(level) : 0;
      engine?.setClick(click);
    },
    onPlaying: playing.subscribe,
    onEnded: ended.subscribe,
    onError: errors.subscribe,
    onLoopPass: passes.subscribe,
    onCount: counts.subscribe,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      wanted = false;
      engine?.dispose();
      for (const group of [playing, ended, errors, passes, counts]) group.clear();
    },
  };
}
