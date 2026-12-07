import { describe, expect, it } from 'vitest';
import {
  sleepAverageSeconds,
  sleepNights,
  sleepSentence,
} from '../../plugins/health/sleep-duration';
import { addDays } from '../../packages/ui/src/calendar-dates';
import { health } from '../fixtures/calendar';

const today = '2026-11-02';
const dates = Array.from({ length: 4 }, (_, index) => addDays(today, index - 3));
const hours = (count: number) => count * 3600;
const sleep = (id: number, date: string, seconds: number | null) =>
  health(id, date, 'sleepDurationSeconds', seconds);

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
