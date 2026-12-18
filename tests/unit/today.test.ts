import { describe, expect, it } from 'vitest';
import { emptyWorkspace, workoutSchema } from '@athlete-panel/contracts';
import { chartsSummary } from '../../plugins/charts/summary';
import { overnightHeartRateSentences, trainingLoadFact } from '../../plugins/charts/today-facts';
import { nextRace, nextRaceSentence } from '../../plugins/race-analysis/next-race';
import { sleepNights, sleepTodayText } from '../../plugins/health/sleep-duration';
import { todayHeadline } from '../../plugins/today/headline';
import { addDays } from '../../packages/ui/src/calendar-dates';
import {
  chartsId,
  chartsToday,
  nightRecord,
  nightsWorkspace,
  plannedWorkout,
  trainingEvent,
  trainingLoadWorkspace,
} from '../fixtures/charts';
import { health } from '../fixtures/calendar';

const mondayOfToday = '2030-01-14';
const nightsRequest = {
  template: 'resting-heart-rate-hrv',
  weekStart: addDays(mondayOfToday, -77),
  weeks: 12,
} as const;
const loadRequest = {
  template: 'estimated-training-load',
  weekStart: mondayOfToday,
  weeks: 1,
} as const;
const heartRates = { restingHeartRateBpm: 47, maxHeartRateBpm: 196 };

describe('overnight heart rate on Today', () => {
  it('gives the Charts sentence for resting heart rate and for HRV', () => {
    const summary = chartsSummary(nightsWorkspace(), nightsRequest);
    expect(overnightHeartRateSentences(summary, chartsToday)).toEqual([
      {
        title: 'Resting heart rate',
        sentence: 'Last 7 nights average 49 bpm, inside your usual range of 47 to 51 bpm.',
      },
      {
        title: 'Heart rate variability (HRV)',
        sentence: 'Last 7 nights average 58 ms, inside your usual range of 53 to 60 ms.',
      },
    ]);
  });

  it('says there are not enough nights for a usual range, as Charts does', () => {
    const state = emptyWorkspace();
    for (let day = 0; day < 10; day++)
      state.health.push(
        nightRecord(10 + day, addDays(chartsToday, -day), 'hrvMilliseconds', 60 + day),
      );
    const summary = chartsSummary(state, nightsRequest);
    expect(overnightHeartRateSentences(summary, chartsToday)).toEqual([
      {
        title: 'Heart rate variability (HRV)',
        sentence: 'Last 7 nights average 63 ms; there are not enough nights yet for a usual range.',
      },
    ]);
  });

  it('says there are not enough measured nights for an average, as Charts does', () => {
    const state = emptyWorkspace();
    state.health.push(nightRecord(10, chartsToday, 'restingHeartRateBpm', 50));
    const summary = chartsSummary(state, nightsRequest);
    expect(overnightHeartRateSentences(summary, chartsToday)).toEqual([
      {
        title: 'Resting heart rate',
        sentence: 'Last 7 nights: not enough measured nights for an average.',
      },
    ]);
  });

  it('gives no sentence when no night was measured', () => {
    const summary = chartsSummary(emptyWorkspace(), nightsRequest);
    expect(overnightHeartRateSentences(summary, chartsToday)).toEqual([]);
  });
});

describe('training load on Today', () => {
  it('gives the Charts load sentence', () => {
    const summary = chartsSummary(trainingLoadWorkspace(), loadRequest);
    expect(trainingLoadFact(summary, heartRates, chartsToday)).toEqual({
      kind: 'sentence',
      sentence: 'Last 7 days average 73 a day, above your 42-day average of 66.',
    });
  });

  it('asks for the resting and maximum heart rate when either is missing', () => {
    const summary = chartsSummary(trainingLoadWorkspace(), loadRequest);
    expect(trainingLoadFact(summary, {}, chartsToday)).toEqual({ kind: 'heart-rates-missing' });
    expect(
      trainingLoadFact(summary, { restingHeartRateBpm: 47, maxHeartRateBpm: null }, chartsToday),
    ).toEqual({ kind: 'heart-rates-missing' });
  });

  it('says no training was recorded instead of a load of zero', () => {
    const summary = chartsSummary(emptyWorkspace(), loadRequest);
    expect(trainingLoadFact(summary, heartRates, chartsToday)).toEqual({
      kind: 'no-training',
      sentence: 'No training recorded in the last 42 days.',
    });
  });

  it('says there are not enough days for a 42-day average, as Charts does', () => {
    const state = trainingLoadWorkspace();
    state.activities = state.activities.map((item) =>
      item.localDate < '2030-01-10' ? { ...item, averageHeartRateBpm: null } : item,
    );
    const summary = chartsSummary(state, loadRequest);
    expect(trainingLoadFact(summary, heartRates, chartsToday)).toEqual({
      kind: 'sentence',
      sentence: 'Last 7 days average 73 a day; there are not enough days yet for a 42-day average.',
    });
  });
});

describe('sleep on Today', () => {
  const today = '2026-11-02';
  const dates = Array.from({ length: 30 }, (_, index) => addDays(today, index - 29));
  const sleep = (id: number, date: string, seconds: number | null) =>
    health(id, date, 'sleepDurationSeconds', seconds);

  it('compares last night with the 30-night average', () => {
    const records = dates.map((date, index) => sleep(index, date, 7 * 3600));
    records[29] = sleep(99, today, 8 * 3600);
    expect(sleepTodayText(sleepNights(dates, records), today)).toBe(
      'Last night 8h, against a 30-night average of 7h 2m.',
    );
  });

  it('says last night is not recorded when only earlier nights are', () => {
    const records = dates.slice(0, 29).map((date, index) => sleep(index, date, 7 * 3600));
    expect(sleepTodayText(sleepNights(dates, records), today)).toBe(
      'Last night not recorded. The 30-night average is 7h.',
    );
  });

  it('says no sleep was recorded when the 30 nights are empty', () => {
    expect(sleepTodayText(sleepNights(dates, []), today)).toBe(
      'No sleep duration recorded in the last 30 nights.',
    );
  });
});

describe('next race on Today', () => {
  const today = '2030-01-16';
  const races = [
    trainingEvent(1, '2030-03-10', 'Spring trail'),
    trainingEvent(2, '2030-02-04', 'Winter 10 km'),
    trainingEvent(3, '2030-01-10', 'Past race'),
    trainingEvent(4, '2030-01-20', 'Club dinner', 'other'),
  ];

  it('picks the earliest race that has not happened, ignoring other events', () => {
    expect(nextRace(races, today)?.title).toBe('Winter 10 km');
  });

  it('keeps a race that is today', () => {
    expect(nextRace([...races, trainingEvent(5, today, 'Local 5 km')], today)?.title).toBe(
      'Local 5 km',
    );
  });

  it('has no next race when none is ahead', () => {
    expect(nextRace(races.slice(2), today)).toBeUndefined();
    expect(nextRace([], today)).toBeUndefined();
  });

  it('words the countdown as the Races page does', () => {
    const sentence = (date: string) => nextRaceSentence({ title: 'Winter 10 km', date }, today);
    expect(sentence('2030-02-04')).toBe('Winter 10 km, 4 February: 2 weeks to go.');
    expect(sentence('2030-01-25')).toBe('Winter 10 km, 25 January: 9 days to go.');
    expect(sentence('2030-01-17')).toBe('Winter 10 km, 17 January: 1 day to go.');
    expect(sentence(today)).toBe('Winter 10 km, 16 January: Race day.');
  });
});

describe('Today headline', () => {
  const today = '2030-01-16';
  const workouts = [plannedWorkout(1, today, 3600), plannedWorkout(2, today, 1800)];
  const restDay = workoutSchema.parse({
    id: chartsId(3),
    revision: 1,
    title: 'Rest',
    kind: 'rest',
    sport: null,
    schedule: { kind: 'independent', date: today },
  });

  it('names the day and counts the workouts', () => {
    expect(todayHeadline(today, [])).toBe('Wednesday 16 January: no workout planned.');
    expect(todayHeadline(today, workouts.slice(0, 1))).toBe(
      'Wednesday 16 January: 1 workout planned.',
    );
    expect(todayHeadline(today, workouts)).toBe('Wednesday 16 January: 2 workouts planned.');
  });

  it('does not count a rest day as a workout', () => {
    expect(todayHeadline(today, [restDay])).toBe('Wednesday 16 January: no workout planned.');
    expect(todayHeadline(today, [restDay, ...workouts.slice(0, 1)])).toBe(
      'Wednesday 16 January: 1 workout planned.',
    );
  });
});
