import { describe, expect, test } from 'vitest';
import { ClickTrack, Timeline } from './clicks';
import { Stretcher } from './stretcher';
import { centreOfTick, noiseTicks, runBlocks } from './testing';

const SR = 44100;
const BLOCK = 128;

/** Drives clicks and timeline alone, at a steady speed, reading straight through or looping. */
function drive(opts: { beats: number[]; downs?: number[]; speed: number; seconds: number; loop?: [number, number]; from?: number; volume?: number }) {
  const inLat = 2646, outLat = 2646;
  const clicks = new ClickTrack(SR, inLat, outLat);
  const timeline = new Timeline(inLat, outLat);
  clicks.setBeats(Int32Array.from(opts.beats), Uint8Array.from(opts.beats.map((b) => (opts.downs?.includes(b) ? 1 : 0))));
  clicks.setVolume(opts.volume ?? 1);
  const total = Math.floor((opts.seconds * SR) / BLOCK) * BLOCK;
  const out = new Float32Array(total);
  const heard: number[] = [];
  const l = new Float32Array(BLOCK), r = new Float32Array(BLOCK);
  let fed = 0, carry = 0, pos = opts.from ?? 0;
  timeline.reset(pos);
  for (let o = 0; o < total; o += BLOCK) {
    carry += BLOCK * opts.speed;
    const n = Math.floor(carry);
    carry -= n;
    let left = n, at = fed, wrapped = false;
    while (left > 0) {
      const run = opts.loop && pos < opts.loop[1] ? Math.min(left, opts.loop[1] - pos) : left;
      clicks.onRead(pos, run, at);
      timeline.onRead(pos, at, wrapped);
      pos += run; at += run; left -= run;
      wrapped = !!opts.loop && pos === opts.loop[1];
      if (wrapped) pos = opts.loop![0];
    }
    l.fill(0); r.fill(0);
    clicks.render(l, r, fed, fed + n);
    timeline.onRender(BLOCK, fed, fed + n);
    fed += n;
    out.set(l, o);
    heard.push(timeline.heard());
  }
  return { out, heard, wraps: timeline.wraps, inLat, outLat };
}

/** Frames where sound begins after at least 20 ms of silence. */
function starts(out: Float32Array): number[] {
  const found: number[] = [];
  let quiet = SR;
  for (let i = 0; i < out.length; i++) {
    if (Math.abs(out[i]) > 1e-3) {
      if (quiet > SR * 0.02) found.push(i);
      quiet = 0;
    } else quiet++;
  }
  return found;
}

describe('ClickTrack', () => {
  test('clicks land on the slowed music, even across a speed change', async () => {
    const stretcher = await Stretcher.create(SR);
    const every = 22050;
    const beats = Array.from({ length: 20 }, (_, i) => i * every);
    const clicks = new ClickTrack(SR, stretcher.inputLatency, stretcher.outputLatency);
    clicks.setBeats(Int32Array.from(beats), new Uint8Array(20));
    clicks.setVolume(1);
    const clickOut = new Float32Array(8 * SR);
    const l = new Float32Array(BLOCK), r = new Float32Array(BLOCK);
    const speedAt = (o: number) => (o < 3 * SR ? 0.7 : 0.5);
    const { out } = runBlocks(stretcher, noiseTicks(every), speedAt, 8 * SR, ({ out: o, fedBefore, fedAfter }) => {
      clicks.onRead(fedBefore, fedAfter - fedBefore, fedBefore);
      l.fill(0); r.fill(0);
      clicks.render(l, r, fedBefore, fedAfter);
      clickOut.set(l, o);
    });
    const found = starts(clickOut).filter((s) => s > SR && s < 7.5 * SR);
    expect(found.length).toBeGreaterThan(6);
    // A tick is 60 song frames long, so its centre sits 30 song frames after its beat.
    for (const s of found) expect(Math.abs(centreOfTick(out, s) - (s + 30 / speedAt(s))) / SR).toBeLessThan(0.001);
  });

  test('a beat on the loop start clicks once per pass, and one on the loop end never does', () => {
    const { out } = drive({ beats: [10000, 32050], loop: [10000, 32050], from: 10000, speed: 0.7, seconds: 4 });
    const found = starts(out);
    const gaps = found.slice(1).map((s, i) => s - found[i]);
    expect(found.length).toBeGreaterThanOrEqual(5);
    for (const g of gaps) expect(Math.abs(g - 22050 / 0.7)).toBeLessThan(44);
  });

  test('bar starts sound higher than other beats', () => {
    const { out } = drive({ beats: [4410, 26460], downs: [4410], speed: 1, seconds: 1.5 });
    const crossings = (from: number) => {
      let n = 0;
      for (let i = from + 1; i < from + 882; i++) if (out[i] >= 0 !== out[i - 1] >= 0) n++;
      return n;
    };
    const [down, plain] = starts(out);
    expect(crossings(down)).toBeGreaterThan(crossings(plain) * 1.3);
  });

  test('volume 0 is silent', () => {
    const { out } = drive({ beats: [4410, 26460], speed: 1, seconds: 1.5, volume: 0 });
    expect(out.every((v) => v === 0)).toBe(true);
  });

  test('changing volume mid-click ramps smoothly without crackle and keeps beat timing', () => {
    const clicks = new ClickTrack(SR, 0, 0);
    const beat1 = 4410;
    const beat2 = 26460;
    clicks.setBeats(Int32Array.from([beat1, beat2]), Uint8Array.from([1, 0]));
    clicks.setVolume(1);
    const total = Math.floor(SR / BLOCK) * BLOCK;
    const out = new Float32Array(total);
    const l = new Float32Array(BLOCK);
    const r = new Float32Array(BLOCK);
    for (let o = 0; o < total; o += BLOCK) {
      // Drop volume abruptly right in the middle of beat 1 (~5 ms after start), then raise before beat 2.
      if (o === Math.floor((beat1 + 220) / BLOCK) * BLOCK) clicks.setVolume(0);
      if (o === Math.floor((beat2 - 1000) / BLOCK) * BLOCK) clicks.setVolume(0.5);
      clicks.onRead(o, BLOCK, o);
      l.fill(0);
      r.fill(0);
      clicks.render(l, r, o, o + BLOCK);
      out.set(l, o);
    }
    // At the block boundary where volume dropped from 1 to 0, consecutive samples must not step-jump.
    const dropAt = Math.floor((beat1 + 220) / BLOCK) * BLOCK;
    const maxStep = Math.max(
      Math.abs(out[dropAt] - out[dropAt - 1]),
      Math.abs(out[dropAt + 1] - out[dropAt]),
    );
    // An unsmoothed cut from full-scale 1760Hz cosine can jump by > 0.35; smoothed ramp stays below 0.16.
    expect(maxStep).toBeLessThan(0.16);
    // Beat 2 still lands right on schedule at beat2 with the new lower volume.
    const peak2 = Math.max(...Array.from(out.subarray(beat2, beat2 + 200), Math.abs));
    expect(peak2).toBeGreaterThan(0.15);
    expect(peak2).toBeLessThan(0.35);
  });
});

describe('ClickTrack over music', () => {
  /** A low hum at `level`, with a click of volume `volume` one second in; gives the sound with and without the hum. */
  function over(level: number, volume = 0.36) {
    const clicks = new ClickTrack(SR, 0, 0);
    clicks.setBeats(Int32Array.from([SR]), new Uint8Array(1));
    clicks.setVolume(volume);
    const blocks = Math.floor((1.2 * SR) / BLOCK);
    const out = new Float32Array(blocks * BLOCK), music = new Float32Array(blocks * BLOCK);
    for (let b = 0; b < blocks; b++) {
      const at = b * BLOCK;
      const l = Float32Array.from({ length: BLOCK }, (_, i) => level * Math.sin((2 * Math.PI * 100 * (at + i)) / SR));
      const r = l.slice();
      music.set(l, at);
      clicks.onRead(at, BLOCK, at);
      clicks.render(l, r, at, at + BLOCK);
      out.set(l, at);
    }
    // The hum crosses zero where the click starts, so this is the click alone.
    return { out, music, click: out[SR] - music[SR] };
  }

  test('gets louder with the music, and keeps its plain loudness over quiet music', () => {
    expect(over(0).click).toBeCloseTo(0.18, 3);
    expect(over(0.04).click).toBeCloseTo(0.18, 3);
    expect(over(0.2).click).toBeGreaterThan(0.5);
  });

  test('never uses more than the room there is', () => {
    expect(over(0.9).click).toBeCloseTo(0.9, 3);
    expect(over(0.9, 1).click).toBeCloseTo(0.9, 3);
  });

  test('the music steps back during the click and is itself again after it', () => {
    const { out, music } = over(0.5);
    const energy = (x: Float32Array, from: number) => x.slice(from, from + 441).reduce((sum, v) => sum + v * v, 0);
    const later = SR + Math.round(SR * 0.05);
    expect(energy(out, later)).toBe(energy(music, later));
    // 20 ms in, the click has mostly died away and the music is still lower.
    const near = SR + Math.round(SR * 0.02);
    expect(energy(out, near)).toBeLessThan(energy(music, near));
  });

  test('leaves the music alone when the click is off', () => {
    const { out, music } = over(0.5, 0);
    expect(out).toEqual(music);
  });

  test('ducks the music at quiet click volumes the same as at louder volumes', () => {
    const quiet = over(0.5, 0.05);
    const ref = over(0.5, 0.1);
    // 10 ms plus a quarter cycle of the 100 Hz hum so the music sits near its peak.
    const at = SR + 441 + 110;
    const t = at - SR;
    const wave = Math.cos((2 * Math.PI * 1100 * t) / SR) * Math.exp((-90 * t) / SR);
    const duckQuiet = (quiet.out[at] - quiet.click * wave) / quiet.music[at];
    const duckRef = (ref.out[at] - ref.click * wave) / ref.music[at];
    expect(duckQuiet).toBeCloseTo(duckRef, 4);
  });
});

describe('Timeline', () => {
  test('reports the song position being heard, not the one being read', () => {
    const { heard, inLat, outLat } = drive({ beats: [], speed: 0.5, seconds: 2, from: 1000 });
    const block = 500;
    const outNow = (block + 1) * BLOCK;
    expect(heard[block]).toBeCloseTo(1000 + (outNow - outLat) * 0.5 - inLat, -1);
    expect(heard[0]).toBe(1000);
  });

  test('follows loops and counts passes once they are heard', () => {
    const { heard, wraps } = drive({ beats: [], loop: [10000, 32050], from: 10000, speed: 1, seconds: 2 });
    for (const h of heard) {
      expect(h).toBeGreaterThanOrEqual(10000);
      expect(h).toBeLessThanOrEqual(32050);
    }
    expect(wraps).toBe(Math.floor((2 * SR - 5292) / 22050));
  });
});
