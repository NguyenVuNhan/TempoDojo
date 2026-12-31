import {
  addUse,
  HALF_LIFE_MS,
  nextSpeed,
  padStep,
  quickSpeeds,
  SPEED_MARKS,
  speedStops,
  snapSpeed,
  trainerFor,
  type SpeedUse,
} from './index';

const NOW = 1_800_000_000_000;
const trainer = (startPercent: number, targetPercent: number, stepPercent: number) => ({
  startPercent,
  targetPercent,
  stepPercent,
  everyPasses: 2,
});

describe('stops and pads', () => {
  it('stops every 5 % or at the marks', () => {
    const fives = Array.from({ length: 21 }, (_, i) => 50 + i * 5);
    expect(speedStops('fine')).toEqual(fives);
    expect(speedStops('five')).toEqual(fives);
    expect(speedStops('listed')).toEqual(SPEED_MARKS);
    expect(SPEED_MARKS).toEqual([50, 75, 100, 125, 150]);
  });

  it('steps the pads by 1, 5 or 25', () => {
    expect([padStep('fine'), padStep('five'), padStep('listed')]).toEqual([1, 5, 25]);
  });
});

describe('snapSpeed', () => {
  it('catches 100 from 96 to 104', () => {
    expect([95.9, 96, 104, 104.1].map((p) => snapSpeed(p, 'fine'))).toEqual([95, 100, 100, 105]);
    expect(snapSpeed(96, 'listed')).toBe(100);
  });

  it('goes to the nearest stop and stays inside 50 to 150', () => {
    expect([snapSpeed(83, 'fine'), snapSpeed(83, 'five'), snapSpeed(83, 'listed')]).toEqual([85, 85, 75]);
    expect([snapSpeed(10, 'five'), snapSpeed(400, 'listed')]).toEqual([50, 150]);
  });
});

describe('nextSpeed', () => {
  it.each([
    [83, 'fine', 84, 82],
    [83, 'five', 85, 80],
    [83, 'listed', 100, 75],
    [100, 'fine', 101, 99],
    [100, 'five', 105, 95],
    [100, 'listed', 125, 75],
    [25, 'fine', 50, 50],
    [25, 'five', 50, 50],
    [25, 'listed', 50, 50],
    [200, 'fine', 150, 150],
    [200, 'five', 150, 150],
    [200, 'listed', 150, 150],
  ] as const)('from %i on %s goes up to %i and down to %i', (now, steps, up, down) => {
    expect([nextSpeed(now, 1, steps), nextSpeed(now, -1, steps)]).toEqual([up, down]);
  });
});

describe('trainerFor', () => {
  it('leaves an old 50/100/25 trainer as it is', () => {
    for (const steps of ['fine', 'five', 'listed'] as const) {
      expect(trainerFor(trainer(50, 100, 25), steps)).toEqual(trainer(50, 100, 25));
    }
  });

  it('rounds 60/100/5 only where the player needs it', () => {
    expect(trainerFor(trainer(60, 100, 5), 'fine')).toEqual(trainer(60, 100, 5));
    expect(trainerFor(trainer(60, 100, 5), 'five')).toEqual(trainer(60, 100, 5));
    expect(trainerFor(trainer(60, 100, 5), 'listed')).toEqual(trainer(50, 100, 25));
  });

  it('rounds to steps of 5 and never to a step of nothing', () => {
    expect(trainerFor(trainer(63, 97, 2), 'five')).toEqual(trainer(65, 95, 5));
    expect(trainerFor(trainer(63, 97, 3), 'fine')).toEqual(trainer(63, 97, 3));
  });
});

describe('addUse', () => {
  it('adds up 83 and 87 at 85 without changing what it was given', () => {
    const first = addUse({}, 83, 10, NOW);
    const both = addUse(first, 87, 5, NOW);
    expect(both).toEqual({ '85': { sec: 15, at: NOW } });
    expect(first).toEqual({ '85': { sec: 10, at: NOW } });
  });

  it('halves old time in 14 days', () => {
    expect(HALF_LIFE_MS).toBe(14 * 86_400_000);
    const use = addUse(addUse({}, 70, 100, NOW - HALF_LIFE_MS), 70, 10, NOW);
    expect(use['70']).toEqual({ sec: 60, at: NOW });
  });

  it('ignores 100 and speeds outside 50 to 150', () => {
    for (const percent of [100, 99, 48, 152, 25, 175, NaN]) {
      expect(addUse({}, percent, 10, NOW)).toEqual({});
    }
  });

  it('starts over from a damaged row', () => {
    const damaged = { '80': { sec: NaN, at: NOW } } as SpeedUse;
    expect(addUse(damaged, 80, 10, NOW)).toEqual({ '80': { sec: 10, at: NOW } });
    expect(addUse('nonsense' as unknown as SpeedUse, 80, 10, NOW)).toEqual({ '80': { sec: 10, at: NOW } });
  });
});

describe('quickSpeeds', () => {
  const use = (entries: Record<number, number>): SpeedUse =>
    Object.fromEntries(Object.entries(entries).map(([p, sec]) => [p, { sec, at: NOW }]));

  it('gives 60 70 80 90 to a new user', () => {
    expect(quickSpeeds({}, 'fine', NOW)).toEqual([60, 70, 80, 90]);
  });

  it('fills up in the order 80, 70, 90, 60', () => {
    expect(quickSpeeds(use({ 85: 20 }), 'five', NOW)).toEqual([70, 80, 85, 90]);
  });

  it('takes the four played longest, the slower one first on a tie', () => {
    expect(quickSpeeds(use({ 55: 10, 65: 50, 110: 40, 120: 30, 130: 20, 140: 20 }), 'fine', NOW)).toEqual([
      65, 110, 120, 130,
    ]);
  });

  it('lets old time fade below new time', () => {
    const faded: SpeedUse = {
      ...use({ 55: 100, 65: 100, 75: 100, 120: 60 }),
      '130': { sec: 150, at: NOW - 2 * HALF_LIFE_MS },
    };
    expect(quickSpeeds(faded, 'fine', NOW)).toEqual([55, 65, 75, 120]);
  });

  it('keeps to the marks when only those are played', () => {
    expect(quickSpeeds({}, 'listed', NOW)).toEqual([50, 75, 125, 150]);
    expect(quickSpeeds(use({ 85: 90, 150: 10 }), 'listed', NOW)).toEqual([50, 75, 125, 150]);
  });

  it('never offers 100', () => {
    expect(quickSpeeds(use({ 100: 500 }), 'fine', NOW)).toEqual([60, 70, 80, 90]);
  });

  it('ignores damaged entries and damaged rows', () => {
    const damaged = {
      '55': 'text',
      '65': { sec: 'text', at: NOW },
      '75': { sec: NaN, at: NOW },
      '110': { sec: -5, at: NOW },
      '120': { sec: 10, at: NaN },
      '130': null,
      '85': { sec: 10, at: NOW },
    } as unknown as SpeedUse;
    expect(quickSpeeds(damaged, 'fine', NOW)).toEqual([70, 80, 85, 90]);
    for (const row of ['text', NaN, -1, null, undefined]) {
      expect(quickSpeeds(row as unknown as SpeedUse, 'fine', NOW)).toEqual([60, 70, 80, 90]);
    }
  });
});
