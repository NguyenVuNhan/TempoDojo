import type { ScoreInfo } from '@tempodojo/core-songlab';

export function pickDrumTrack(tracks: { staves: { isPercussion: boolean }[] }[]): number {
  const index = tracks.findIndex((track) => track.staves.some((staff) => staff.isPercussion));
  return index === -1 ? 0 : index;
}

interface NoteHeads {
  noteHeadDefault: number;
  noteHeadHalf: number;
  noteHeadWhole: number;
}

/** alphaTab's "draw nothing", and the ordinary filled, half and whole heads of its music font (SMuFL). */
const NO_HEAD = -1;
const PLAIN_HEADS: NoteHeads = { noteHeadDefault: 0xe0a4, noteHeadHalf: 0xe0a3, noteHeadWhole: 0xe0a2 };

/**
 * MusicXML may leave `<notehead>` out for an ordinary head. alphaTab then has none for a drum the file declares,
 * and draws a stem with nothing on it.
 */
export function giveDrumsNoteHeads(tracks: { percussionArticulations: NoteHeads[] }[]): void {
  for (const { percussionArticulations } of tracks) {
    for (const drum of percussionArticulations) {
      if (drum.noteHeadDefault === NO_HEAD) Object.assign(drum, PLAIN_HEADS);
    }
  }
}

export function barRangeToTicks(
  masterBars: { start: number; calculateDuration(): number }[],
  startBar: number,
  endBar: number,
): { startTick: number; endTick: number } {
  if (masterBars.length === 0) {
    return { startTick: 0, endTick: 0 };
  }
  const maxBar = masterBars.length;
  const clampedStart = Math.max(1, Math.min(maxBar, startBar));
  const clampedEnd = Math.max(clampedStart, Math.min(maxBar, endBar));
  const first = masterBars[clampedStart - 1];
  const last = masterBars[clampedEnd - 1];
  return {
    startTick: first.start,
    endTick: last.start + last.calculateDuration(),
  };
}

interface EnvelopeStaff {
  bars: { voices: { beats: { playbackStart: number; isRest: boolean; notes: { accentuated: number }[] }[] }[] }[];
}

/**
 * How busy each slice of each bar is, 0–1: notes struck in the slice, accents counting half again.
 * Read from the score, so the picture lines up with the bars exactly.
 */
export function noteEnvelope(
  staves: EnvelopeStaff[],
  masterBars: { calculateDuration(): number }[],
  slicesPerBar: number,
): number[] {
  const out = new Array<number>(masterBars.length * slicesPerBar).fill(0);
  masterBars.forEach((master, barIndex) => {
    const duration = master.calculateDuration();
    if (duration <= 0) return;
    for (const staff of staves) {
      for (const voice of staff.bars[barIndex]?.voices ?? []) {
        for (const beat of voice.beats) {
          if (beat.isRest) continue;
          const slice = Math.min(slicesPerBar - 1, Math.max(0, Math.floor((beat.playbackStart / duration) * slicesPerBar)));
          for (const note of beat.notes) out[barIndex * slicesPerBar + slice] += note.accentuated ? 1.5 : 1;
        }
      }
    }
  });
  const peak = Math.max(...out, 0);
  return peak > 0 ? out.map((v) => v / peak) : out;
}

/** Collapses whitespace, including the non-breaking spaces some imports produce, so titles can wrap. */
function clean(text: string): string {
  return text.replace(/\s+/gu, ' ').trim();
}

export function scoreInfoFrom(score: {
  title: string;
  tempo: number;
  masterBars: { section: { text: string; marker?: string } | null }[];
}): ScoreInfo {
  const markers: { bar: number; name: string }[] = [];
  score.masterBars.forEach((bar, index) => {
    // GP sections carry a name in text; MusicXML rehearsal marks can arrive with only the marker.
    const name = bar.section ? clean(bar.section.text) || clean(bar.section.marker ?? '') : '';
    if (name.length > 0) {
      markers.push({ bar: index + 1, name });
    }
  });
  return {
    title: clean(score.title),
    barCount: score.masterBars.length,
    tempo: score.tempo,
    markers,
  };
}
