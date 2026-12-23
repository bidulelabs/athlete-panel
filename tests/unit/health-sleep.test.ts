import { describe, expect, it } from 'vitest';
import {
  sleepAverageSeconds,
  sleepNights,
  sleepSentence,
} from '../../plugins/health/sleep-duration';
import { addDays } from '../../packages/ui/src/calendar-dates';
import {
  currentHealthProvider,
  healthProviders,
  mostRecordedHealthProvider,
} from '../../plugins/activity-records/public/shared';
import { health } from '../fixtures/calendar';

const today = '2026-11-02';
const dates = Array.from({ length: 4 }, (_, index) => addDays(today, index - 3));
const hours = (count: number) => count * 3600;
const sleep = (id: number, date: string, seconds: number | null) =>
  health(id, date, 'sleepDurationSeconds', seconds);

describe('one watch at a time', () => {
  const on = (provider: 'garmin' | 'coros', offset: number, value: number | null = hours(7)) => ({
    ...sleep(1, addDays(today, offset), value),
    provider,
  });

  it('lists only the watches with a known value, in a fixed order', () => {
    expect(healthProviders([on('coros', 0), on('garmin', -9)])).toEqual(['garmin', 'coros']);
    expect(healthProviders([on('coros', 0), on('garmin', 0, null)])).toEqual(['coros']);
  });

  it('keeps the first watch through a short gap, and leaves it after seven days without a value', () => {
    expect(currentHealthProvider([on('coros', 0), on('garmin', -6)])).toBe('garmin');
    expect(currentHealthProvider([on('coros', 0), on('garmin', -7)])).toBe('coros');
    expect(currentHealthProvider([on('garmin', 0), on('coros', 0)])).toBe('garmin');
    expect(currentHealthProvider([on('garmin', 0, null)])).toBeNull();
    expect(currentHealthProvider([])).toBeNull();
  });

  it('averages a week from the watch that measured the most days', () => {
    const coros = [on('coros', 0), on('coros', -1)];
    expect(mostRecordedHealthProvider([on('garmin', 0), ...coros])).toBe('coros');
    expect(mostRecordedHealthProvider([on('garmin', 0), on('garmin', -1), ...coros])).toBe(
      'garmin',
    );
    expect(mostRecordedHealthProvider([])).toBeNull();
  });
});

describe('sleep duration', () => {
  it('keeps a night without a measure as not recorded, never zero hours', () => {
    const nights = sleepNights(dates, [sleep(1, dates[0]!, hours(7)), sleep(2, dates[1]!, null)]);
    expect(nights.map((night) => [night.hours, night.missingMark, night.label])).toEqual([
      [7, null, '7h'],
      [null, 0, 'Not recorded'],
      [null, 0, 'Not recorded'],
      [null, 0, 'Not recorded'],
    ]);
  });

  it('keeps a measured zero as a night of zero hours', () => {
    const [night] = sleepNights([today], [sleep(1, today, 0)]);
    expect(night).toMatchObject({ seconds: 0, hours: 0, missingMark: null });
  });

  it('averages only the recorded nights', () => {
    const nights = sleepNights(dates, [
      sleep(1, dates[0]!, hours(6)),
      sleep(2, dates[2]!, hours(8)),
    ]);
    expect(sleepAverageSeconds(nights)).toBe(hours(7));
    expect(sleepAverageSeconds(sleepNights(dates, []))).toBeNull();
  });

  it('counts a night once when two records share its date', () => {
    const nights = sleepNights(dates, [
      sleep(1, dates[0]!, hours(6)),
      sleep(2, dates[0]!, hours(9)),
      sleep(3, dates[1]!, hours(8)),
    ]);
    expect(nights.filter((night) => night.seconds !== null)).toHaveLength(2);
    expect(sleepAverageSeconds(nights)).toBe(hours(7));
  });

  it('compares the last night with the average of the period', () => {
    const nights = sleepNights(dates, [
      sleep(1, dates[0]!, hours(6)),
      sleep(2, dates[3]!, hours(8)),
    ]);
    expect(sleepSentence(nights, today)).toBe('Last night 8h, against a 4-night average of 7h.');
  });

  it('names the date when the period ends before today and says when the last night has no measure', () => {
    const nights = sleepNights(dates, [sleep(1, dates[0]!, hours(7))]);
    expect(sleepSentence(nights, addDays(today, 5))).toBe(
      'Night of 2 Nov not recorded. The 4-night average is 7h.',
    );
    expect(sleepSentence(nights, today)).toBe(
      'Last night not recorded. The 4-night average is 7h.',
    );
  });

  it('has no sentence when no night is recorded', () => {
    expect(sleepSentence(sleepNights(dates, []), today)).toBeNull();
  });
});
