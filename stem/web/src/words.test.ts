import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { dayOf, playsOf, sizeOf } from './words';

const at = (text: string) => new Date(text).getTime() / 1000;

beforeEach(() => vi.useFakeTimers({ now: new Date('2026-12-25T00:30:00') }));
afterEach(() => vi.useRealTimers());

test.each([
  [null, 'never'],
  [at('2026-12-25T00:10:00'), 'today'],
  [at('2026-12-24T23:50:00'), 'yesterday'],
  [at('2026-12-23T23:59:00'), '23 Dec 2026'],
  [at('2025-01-02T12:00:00'), '2 Jan 2025'],
])('%s is %s', (seconds, words) => {
  expect(dayOf(seconds)).toBe(words);
});

test.each([
  [0, '0 MB'],
  [400_000, 'Under 1 MB'],
  [59_400_000, '59 MB'],
  [999_600_000, '1.0 GB'],
  [12_340_000_000, '12.3 GB'],
])('%s bytes are %s', (bytes, words) => {
  expect(sizeOf(bytes)).toBe(words);
});

test('plays', () => {
  expect([0, 1, 12].map(playsOf)).toEqual(['0 plays', '1 play', '12 plays']);
});
