import { it, expect } from 'vitest';
import {
  confidentRideMatch,
  possibleRideMatch,
  uniqueRideMatches,
} from '../../plugins/activity-records/ride-matching';

function ride(provider: 'trainer' | 'garmin', offset = 0, durationSeconds: number | null = 3600) {
  return {
    id: provider,
    provider,
    sport: 'cycling',
    startedAt: new Date(Date.UTC(2026, 1, 1, 23, 59, offset)).toISOString(),
    durationSeconds,
  };
}
const trainer = ride('trainer');
const garmin = ride('garmin');
it.each([
  [300, 3600, true],
  [-300, 3600, true],
  [301, 3600, false],
  [-301, 3600, false],
  [0, 3240, true],
  [0, 3239, false],
  [0, 3960, true],
  [0, 3961, false],
  [0, 0, false],
  [0, null, false],
] as const)(
  'checks a %s second offset and %s second ride across midnight',
  (offset, duration, expected) => {
    expect(confidentRideMatch(trainer, ride('garmin', offset, duration))).toBe(expected);
  },
);
it('uses at least 90% overlap of the shorter duration, including the boundary', () => {
  const short = ride('trainer', 0, 1000);
  expect(confidentRideMatch(short, ride('garmin', 190, 900))).toBe(true);
  expect(confidentRideMatch(short, ride('garmin', 191, 900))).toBe(false);
  expect(possibleRideMatch(short, ride('garmin', 191, 900))).toBe(true);
});
it('requires cycling on both sources and never auto-combines Apple Health', () => {
  expect(confidentRideMatch({ ...trainer, sport: 'running' }, garmin)).toBe(false);
  expect(confidentRideMatch(trainer, { ...garmin, sport: 'running' })).toBe(false);
  expect(confidentRideMatch(trainer, { ...garmin, provider: 'apple-health' })).toBe(false);
});
it('requires exactly one plausible recording in each direction', () => {
  expect(uniqueRideMatches([garmin, trainer])).toEqual([{ trainer, watch: garmin }]);
  for (const source of ['garmin', 'trainer'] as const) {
    const alternate = { ...ride(source, 340), id: 'extra' };
    expect(uniqueRideMatches([trainer, garmin, alternate])).toEqual([]);
    expect(uniqueRideMatches([alternate, garmin, trainer])).toEqual([]);
  }
});
