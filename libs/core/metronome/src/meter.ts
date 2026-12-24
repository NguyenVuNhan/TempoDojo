import {
  MAX_BPM,
  MIN_BPM,
  type AccentLevel,
  type BeatUnit,
  type Gap,
  type Meter,
  type MetronomeSettings,
  type SpeedUp,
  type Subdivision,
  type SubdivisionLevel,
} from './types';

export const DEFAULT_SETTINGS: MetronomeSettings = {
  bpm: 120,
  meter: { beatsPerBar: 4, denominator: 4, beatUnit: 'quarter' },
  subdivision: 1,
  accents: ['accent', 'normal', 'normal', 'normal'],
  subdivisionLevel: 'ghost',
  between: null,
  countInBars: 0,
  automator: { speedUp: null, gap: null },
  soundId: 'woodblock',
};

const BEAT_UNIT_BY_DENOMINATOR: Record<2 | 4 | 8, BeatUnit> = {
  2: 'half',
  4: 'quarter',
  8: 'eighth',
};

const NEXT_ACCENT: Record<AccentLevel, AccentLevel> = {
  accent: 'normal',
  normal: 'ghost',
  ghost: 'mute',
  mute: 'accent',
};

export function defaultBeatUnit(denominator: 2 | 4 | 8): BeatUnit {
  return BEAT_UNIT_BY_DENOMINATOR[denominator];
}

export function pulsesPerBar(meter: Meter): number {
  return meter.beatUnit === 'dotted-quarter' ? meter.beatsPerBar / 3 : meter.beatsPerBar;
}

export function pulseSeconds(bpm: number): number {
  return 60 / bpm;
}

export function nextAccent(level: AccentLevel): AccentLevel {
  return NEXT_ACCENT[level];
}

export function resizeAccents(accents: AccentLevel[], length: number): AccentLevel[] {
  if (length <= 0) {
    return [];
  }
  const result = accents.slice(0, length);
  if (result.length === 0) {
    result.push('accent');
  }
  while (result.length < length) {
    result.push('normal');
  }
  return result;
}

export function clickPreset2and4(meter: Meter): AccentLevel[] {
  const count = pulsesPerBar(meter);
  return Array.from({ length: count }, (_, i) => (i % 2 === 1 ? 'accent' : 'mute'));
}

function isAccentLevel(value: unknown): value is AccentLevel {
  return value === 'accent' || value === 'normal' || value === 'ghost' || value === 'mute';
}

function isSubdivisionLevel(value: AccentLevel): value is SubdivisionLevel {
  return value === 'normal' || value === 'ghost' || value === 'mute';
}

export function noteLevel(
  s: Pick<MetronomeSettings, 'accents' | 'between' | 'subdivision' | 'subdivisionLevel'>,
  beat: number,
  sub: number,
): AccentLevel {
  if (sub === 0) {
    return s.accents[beat];
  }
  if (s.between) {
    return s.between[beat * (s.subdivision - 1) + (sub - 1)] ?? s.subdivisionLevel;
  }
  return s.subdivisionLevel;
}

export function cycleNote(
  s: MetronomeSettings,
  beat: number,
  sub: number,
): Partial<MetronomeSettings> {
  if (sub === 0) {
    const accents = s.accents.slice();
    accents[beat] = nextAccent(accents[beat]);
    return { accents };
  }
  const perBeat = s.subdivision - 1;
  if (perBeat <= 0) {
    return {};
  }
  const total = pulsesPerBar(s.meter) * perBeat;
  const between =
    s.between && s.between.length === total
      ? s.between.slice()
      : Array<AccentLevel>(total).fill(s.subdivisionLevel);
  const index = beat * perBeat + (sub - 1);
  between[index] = nextAccent(between[index]);
  return { between };
}

export function withMeter(s: MetronomeSettings, meter: Meter): Partial<MetronomeSettings> {
  const pulses = pulsesPerBar(meter);
  const accents = resizeAccents(s.accents, pulses);
  if (!s.between || s.subdivision <= 1) {
    return { meter, accents };
  }
  const needed = pulses * (s.subdivision - 1);
  const between = s.between.slice(0, needed);
  while (between.length < needed) {
    between.push(s.subdivisionLevel);
  }
  return { meter, accents, between };
}

function clamp(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, value));
}

function normalizeSpeedUp(speedUp: SpeedUp | null): SpeedUp | null {
  if (!speedUp) {
    return null;
  }
  if (!Number.isFinite(speedUp.stepBpm) || speedUp.stepBpm <= 0) {
    return null;
  }
  if (!Number.isFinite(speedUp.everyBars) || speedUp.everyBars < 1) {
    return null;
  }
  return {
    startBpm: clamp(speedUp.startBpm, MIN_BPM, MAX_BPM, DEFAULT_SETTINGS.bpm),
    targetBpm: clamp(speedUp.targetBpm, MIN_BPM, MAX_BPM, DEFAULT_SETTINGS.bpm),
    stepBpm: speedUp.stepBpm,
    everyBars: speedUp.everyBars,
    pyramid: Boolean(speedUp.pyramid),
  };
}

function normalizeGap(gap: Gap | null): Gap | null {
  if (!gap) {
    return null;
  }
  if (!Number.isFinite(gap.barsOn) || gap.barsOn < 1) {
    return null;
  }
  if (!Number.isFinite(gap.barsOff) || gap.barsOff < 0) {
    return null;
  }
  return {
    barsOn: gap.barsOn,
    barsOff: gap.barsOff,
  };
}

export function normalizeSettings(s: MetronomeSettings): MetronomeSettings {
  const bpm = clamp(s.bpm, MIN_BPM, MAX_BPM, DEFAULT_SETTINGS.bpm);
  const beatsPerBar = Math.round(clamp(s.meter.beatsPerBar, 1, 16, DEFAULT_SETTINGS.meter.beatsPerBar));
  const denominator: 2 | 4 | 8 =
    s.meter.denominator === 2 || s.meter.denominator === 4 || s.meter.denominator === 8
      ? s.meter.denominator
      : DEFAULT_SETTINGS.meter.denominator;

  let beatUnit: BeatUnit;
  if (s.meter.beatUnit === 'dotted-quarter') {
    beatUnit = denominator === 8 && beatsPerBar % 3 === 0 ? 'dotted-quarter' : defaultBeatUnit(denominator);
  } else if (
    s.meter.beatUnit === 'half' ||
    s.meter.beatUnit === 'quarter' ||
    s.meter.beatUnit === 'eighth'
  ) {
    beatUnit = s.meter.beatUnit;
  } else {
    beatUnit = defaultBeatUnit(denominator);
  }

  const meter: Meter = { beatsPerBar, denominator, beatUnit };
  const accents = resizeAccents(
    Array.isArray(s.accents) ? s.accents.map((level) => (isAccentLevel(level) ? level : 'normal')) : [],
    pulsesPerBar(meter),
  );
  const subdivision = Math.round(clamp(s.subdivision, 1, 6, DEFAULT_SETTINGS.subdivision)) as Subdivision;
  const countInBars = Math.round(clamp(s.countInBars, 0, 2, DEFAULT_SETTINGS.countInBars)) as 0 | 1 | 2;

  const expectedBetween = pulsesPerBar(meter) * (subdivision - 1);
  let subdivisionLevel: SubdivisionLevel = isAccentLevel(s.subdivisionLevel) && isSubdivisionLevel(s.subdivisionLevel) ? s.subdivisionLevel : DEFAULT_SETTINGS.subdivisionLevel;
  let between: AccentLevel[] | null = null;
  if (
    expectedBetween > 0 &&
    Array.isArray(s.between) &&
    s.between.length === expectedBetween &&
    s.between.every(isAccentLevel)
  ) {
    const first = s.between[0];
    if (s.between.every((level) => level === first) && isSubdivisionLevel(first)) {
      subdivisionLevel = first;
    } else {
      between = s.between.slice();
    }
  }

  return {
    bpm,
    meter,
    subdivision,
    accents,
    subdivisionLevel,
    between,
    countInBars,
    automator: {
      speedUp: normalizeSpeedUp(s.automator?.speedUp ?? null),
      gap: normalizeGap(s.automator?.gap ?? null),
    },
    soundId: s.soundId,
  };
}
