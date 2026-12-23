import { describe, expect, it } from 'vitest';
import {
  activitySchema,
  chartsSummaryInputSchema,
  emptyWorkspace,
  periodSchema,
  planSchema,
  workoutSchema,
} from '@athlete-panel/contracts';
import {
  latestRecentNight,
  nightRows,
  nightState,
} from '../../plugins/charts/resting-heart-rate-hrv';
import {
  dailyLoads,
  endLabelsCrowd,
  loadSentence,
  sessionLoad,
  withAverageGap,
  type LoadDay,
} from '../../plugins/charts/training-load';
import { seasonStart } from '../../plugins/charts/season';
import { chartsSummary } from '../../plugins/charts/summary';
import {
  hasSessionsOrTargets,
  volumeHeadline,
  volumePhases,
  volumeWeeks,
} from '../../plugins/charts/volume-and-climbing';
import { addDays, weeklySummary } from '../../plugins/training/public/shared';
import {
  activity,
  chartsWorkspace,
  chartsFirstWeek,
  chartsId,
  chartsToday,
  manuallyCompletedWorkout,
  nightRecord,
  trainingEvent,
} from '../fixtures/charts';

const selection = {
  template: 'volume-and-climbing',
  weekStart: chartsFirstWeek,
  weeks: 14,
} as const;

describe('charts weekly summary', () => {
  it('returns the same planned and recorded duration as each Calendar week', () => {
    const data = chartsWorkspace();
    const summary = chartsSummary(data, selection);
    expect(summary.volume!.buckets).toHaveLength(14);
    summary.volume!.buckets.forEach((week, index) => {
      const calendar = weeklySummary(data, addDays(chartsFirstWeek, index * 7));
      expect(week).toMatchObject({
        startDate: calendar.startDate,
        plannedSeconds: calendar.planned.durationSeconds,
        recordedSeconds: calendar.actual.durationSeconds,
      });
    });
  });

  it('keeps only races inside the selected weeks', () => {
    const data = chartsWorkspace();
    data.events.push(trainingEvent(303, addDays(chartsFirstWeek, 14 * 7), 'Spring marathon'));
    expect(chartsSummary(data, selection).races.map((item) => item.title)).toEqual([
      'Hill 15 km',
      'New Year 10 km',
    ]);
  });

  it('tells a week without sessions from a missing duration, a partial week and an upcoming week', () => {
    const data = chartsWorkspace();
    data.activities.push(activity(400, addDays(chartsFirstWeek, 12 * 7 + 1), 3600));
    const weeks = volumeWeeks(chartsSummary(data, selection), chartsToday, 'metric');
    expect(weeks[2]).toMatchObject({ recordedHours: null, recordedLabel: 'No sessions recorded' });
    expect(weeks[10]).toMatchObject({
      recordedHours: 0.5,
      recordedLabel: '30m (1 of 2 sessions without duration)',
    });
    expect(weeks[11]).toMatchObject({ inProgress: false, recordedHours: 2, recordedLabel: '2h' });
    expect(weeks[12]).toMatchObject({
      inProgress: true,
      recordedHours: 1,
      recordedLabel: '1h',
      plannedLabel: 'No plan',
    });
    expect(weeks[13]).toMatchObject({
      inProgress: false,
      recordedHours: null,
      recordedLabel: 'Upcoming',
      plannedHours: null,
      plannedLabel: 'No plan',
    });
    expect(weeks[5]).toMatchObject({
      plannedHours: 8,
      plannedLabel: '8h',
      races: ['Hill 15 km'],
    });
  });

  it('reports a session measured at zero as 0m, not as a week without sessions', () => {
    const data = chartsWorkspace();
    data.activities.push(activity(401, addDays(chartsFirstWeek, 2 * 7 + 2), 0));
    const weeks = volumeWeeks(chartsSummary(data, selection), chartsToday, 'metric');
    expect(weeks[2]).toMatchObject({ recordedHours: 0, recordedLabel: '0m' });
  });

  it('reports a week where every recorded duration is missing as missing, not zero', () => {
    const data = chartsWorkspace();
    data.activities = [activity(500, addDays(chartsFirstWeek, 1), null)];
    const [week] = volumeWeeks(chartsSummary(data, selection), chartsToday, 'metric');
    expect(week).toMatchObject({ recordedHours: null, recordedLabel: 'Duration missing' });
  });

  it('reports an empty selection as having no training', () => {
    expect(hasSessionsOrTargets(chartsSummary(emptyWorkspace(), selection))).toBe(false);
    expect(hasSessionsOrTargets(chartsSummary(chartsWorkspace(), selection))).toBe(true);
  });

  it('accepts one to 53 weeks', () => {
    for (const weeks of [1, 53])
      expect(chartsSummaryInputSchema.safeParse({ ...selection, weeks }).success).toBe(true);
    for (const weeks of [0, 54, 1.5])
      expect(chartsSummaryInputSchema.safeParse({ ...selection, weeks }).success).toBe(false);
  });
});

describe('charts season', () => {
  const planWithLastDay = (id: number, startDate: string, lastDay: number) => {
    const data = emptyWorkspace();
    data.plans = [
      planSchema.parse({ id: chartsId(id), revision: 1, title: 'Spring trail', startDate }),
    ];
    data.workouts = [
      workoutSchema.parse({
        id: chartsId(id + 1),
        revision: 1,
        title: 'Long run',
        sport: 'running',
        schedule: { kind: 'plan', planId: chartsId(id), day: lastDay },
      }),
    ];
    return data;
  };

  it('starts on the start date of the plan running today', () => {
    expect(seasonStart(planWithLastDay(800, '2029-11-05', 120), chartsToday)).toBe('2029-11-05');
  });

  it('starts on 1 January without a plan', () => {
    expect(seasonStart(emptyWorkspace(), chartsToday)).toBe('2030-01-01');
  });

  it('starts on 1 January when the plan starts later or has already ended', () => {
    expect(seasonStart(planWithLastDay(810, '2030-02-01', 120), chartsToday)).toBe('2030-01-01');
    expect(seasonStart(planWithLastDay(820, '2029-09-03', 60), chartsToday)).toBe('2030-01-01');
  });
});

describe('charts climbing', () => {
  const activityWithMeasures = (
    id: number,
    day: number,
    sport: string,
    measures: {
      durationSeconds?: number;
      distanceMeters: number | null;
      elevationMeters: number | null;
      elevationLossMeters?: number | null;
      averageHeartRateBpm: number | null;
      sportSubgroup?: string;
    },
  ) =>
    activitySchema.parse({
      ...activity(id, addDays(chartsFirstWeek, day), measures.durationSeconds ?? 3600),
      sport,
      sportSubgroup: measures.sportSubgroup ?? null,
      ...measures,
    });
  const climbingData = () => {
    const data = emptyWorkspace();
    data.activities = [
      activityWithMeasures(900, 1, 'running', {
        sportSubgroup: 'trail_running',
        distanceMeters: 10000,
        elevationMeters: 200,
        averageHeartRateBpm: 150,
      }),
      activityWithMeasures(901, 2, 'running', {
        durationSeconds: 1800,
        distanceMeters: 5000,
        elevationMeters: null,
        averageHeartRateBpm: null,
      }),
      activityWithMeasures(902, 3, 'cycling', {
        distanceMeters: 30000,
        elevationMeters: 500,
        averageHeartRateBpm: 130,
      }),
      activityWithMeasures(903, 8, 'running', {
        distanceMeters: 8000,
        elevationMeters: null,
        averageHeartRateBpm: 148,
      }),
      activityWithMeasures(904, 15, 'hiking', {
        distanceMeters: 6000,
        elevationMeters: 0,
        averageHeartRateBpm: null,
      }),
      activityWithMeasures(905, -1, 'running', {
        distanceMeters: 9000,
        elevationMeters: 90,
        averageHeartRateBpm: 151,
      }),
    ];
    return data;
  };

  it('returns elevation per sport and the running climb inputs of each week', () => {
    const summary = chartsSummary(climbingData(), selection);
    expect(summary.volume!.buckets[0]!.recordedElevationMetersBySport.running).toEqual({
      value: 200,
      knownCount: 1,
      missingCount: 1,
    });
    expect(summary.volume!.buckets[0]!.recordedElevationMetersBySport.cycling).toEqual({
      value: 500,
      knownCount: 1,
      missingCount: 0,
    });
    expect(summary.volume!.buckets[0]!.runningClimb).toEqual({
      sessionCount: 2,
      measuredSessionCount: 1,
      elevationMeters: 200,
      distanceMeters: 10000,
    });
  });

  it('adds the elevation gain of a manual run to its week and to the running climb', () => {
    const manualRun = (elevationGainMeters: number | null) => {
      const data = climbingData();
      const performedDate = addDays(chartsFirstWeek, 3);
      const workout = manuallyCompletedWorkout(910, performedDate, performedDate, 2400);
      data.workouts.push({
        ...workout,
        completion: { ...workout.completion!, distanceMeters: 6000, elevationGainMeters },
      });
      return chartsSummary(data, selection).volume!.buckets[0]!;
    };
    const measured = manualRun(300);
    expect(measured.recordedElevationMetersBySport.running).toEqual({
      value: 500,
      knownCount: 2,
      missingCount: 1,
    });
    expect(measured.runningClimb).toEqual({
      sessionCount: 3,
      measuredSessionCount: 2,
      elevationMeters: 500,
      distanceMeters: 16000,
    });
    const unmeasured = manualRun(null);
    expect(unmeasured.recordedElevationMetersBySport.running).toEqual({
      value: 200,
      knownCount: 1,
      missingCount: 2,
    });
    expect(unmeasured.runningClimb.measuredSessionCount).toBe(1);
  });

  it('splits hours and elevation into running and other sports, and keeps their sum equal to the week', () => {
    const summary = chartsSummary(climbingData(), selection);
    const [first, second, third] = volumeWeeks(summary, chartsToday, 'metric');
    expect(first).toMatchObject({
      runningHours: 1.5,
      otherSportsHours: 1,
      recordedHours: 2.5,
      runningElevation: 200,
      otherSportsElevation: 500,
      recordedElevation: 700,
    });
    expect(second).toMatchObject({ runningHours: 1, otherSportsHours: null, recordedHours: 1 });
    expect(third).toMatchObject({
      runningHours: null,
      otherSportsHours: 1,
      otherSportsElevation: 0,
      runningElevation: null,
    });
  });

  it('labels elevation and running climb in metres or feet', () => {
    const summary = chartsSummary(climbingData(), selection);
    const metric = volumeWeeks(summary, chartsToday, 'metric');
    expect(metric[0]).toMatchObject({
      runningElevationLabel: '200 m (1 of 2 sessions without elevation)',
      recordedElevationLabel: '700 m (1 of 3 sessions without elevation)',
      elevationMark: 'partial',
      runningClimb: '20 m/km (partial)',
    });
    expect(metric[1]).toMatchObject({
      runningElevation: null,
      runningElevationLabel: 'Elevation missing',
      elevationMark: 'missing',
      runningClimb: 'Not measured',
    });
    expect(metric[2]).toMatchObject({
      otherSportsElevation: 0,
      runningElevationLabel: 'No sessions recorded',
      runningClimb: 'No running',
    });
    expect(metric[13]).toMatchObject({ runningElevation: null, runningClimb: 'Upcoming' });
    expect(volumeWeeks(summary, chartsToday, 'imperial')[0]).toMatchObject({
      runningElevationLabel: '656 ft (1 of 2 sessions without elevation)',
      runningClimb: '106 ft/mi (partial)',
    });
  });

  describe('descent', () => {
    const lossOf = (elevationLossMeters?: number | null) => ({
      distanceMeters: 10000,
      elevationMeters: 200,
      averageHeartRateBpm: null,
      ...(elevationLossMeters === undefined ? {} : { elevationLossMeters }),
    });
    const firstWeek = (activities: ReturnType<typeof activityWithMeasures>[], units = 'metric') => {
      const data = emptyWorkspace();
      data.activities = activities;
      const summary = chartsSummary(data, selection);
      return {
        bucket: summary.volume!.buckets[0]!,
        week: volumeWeeks(summary, chartsToday, units as 'metric' | 'imperial')[0]!,
      };
    };

    it('adds the descent of every sport and leaves a session without descent out of the total', () => {
      const { bucket, week } = firstWeek([
        activityWithMeasures(920, 1, 'running', lossOf(180)),
        activityWithMeasures(921, 2, 'cycling', lossOf(500)),
        activityWithMeasures(922, 3, 'running', lossOf(null)),
      ]);
      expect(bucket.recordedElevationLossMeters).toEqual({
        value: 680,
        knownCount: 2,
        missingCount: 1,
      });
      expect(week).toMatchObject({
        elevationLoss: 680,
        elevationLossMark: 'partial',
        elevationLossLabel: '680 m (partial)',
      });
    });

    it('reads Not measured when no session has descent, for an Apple Health activity without it too', () => {
      const appleHealthRun = activitySchema.parse({
        ...activityWithMeasures(923, 2, 'running', lossOf()),
        provider: 'apple-health',
        externalId: 'synthetic-apple-health-923',
      });
      const { bucket, week } = firstWeek([
        activityWithMeasures(924, 1, 'running', lossOf(null)),
        appleHealthRun,
      ]);
      expect(bucket.recordedElevationLossMeters).toEqual({
        value: null,
        knownCount: 0,
        missingCount: 2,
      });
      expect(week).toMatchObject({
        elevationLoss: null,
        elevationLossMark: 'missing',
        elevationLossLabel: 'Not measured',
      });
    });

    it('shows a measured zero descent as 0 and not as missing', () => {
      const { bucket, week } = firstWeek([activityWithMeasures(925, 1, 'running', lossOf(0))]);
      expect(bucket.recordedElevationLossMeters).toEqual({
        value: 0,
        knownCount: 1,
        missingCount: 0,
      });
      expect(week).toMatchObject({
        elevationLoss: 0,
        elevationLossMark: null,
        elevationLossLabel: '0 m',
      });
    });

    it('counts a manually logged workout as a session without descent', () => {
      const data = emptyWorkspace();
      data.activities = [activityWithMeasures(926, 1, 'running', lossOf(300))];
      data.workouts = [
        manuallyCompletedWorkout(
          927,
          addDays(chartsFirstWeek, 2),
          addDays(chartsFirstWeek, 2),
          1800,
        ),
      ];
      const summary = chartsSummary(data, selection);
      expect(summary.volume!.buckets[0]!.recordedElevationLossMeters).toEqual({
        value: 300,
        knownCount: 1,
        missingCount: 1,
      });
      expect(volumeWeeks(summary, chartsToday, 'metric')[0]!.elevationLossLabel).toBe(
        '300 m (partial)',
      );
    });

    it('says No sessions recorded for an empty week and Upcoming for a week after today', () => {
      const data = emptyWorkspace();
      data.activities = [activityWithMeasures(928, 1, 'running', lossOf(300))];
      const weeks = volumeWeeks(chartsSummary(data, selection), chartsToday, 'metric');
      expect(weeks[1]).toMatchObject({
        elevationLoss: null,
        elevationLossLabel: 'No sessions recorded',
      });
      expect(weeks[13]).toMatchObject({ elevationLoss: null, elevationLossLabel: 'Upcoming' });
    });

    it('shows descent in feet for imperial units', () => {
      const { week } = firstWeek(
        [activityWithMeasures(929, 1, 'running', lossOf(500))],
        'imperial',
      );
      expect(week).toMatchObject({ elevationLoss: 1640.42, elevationLossLabel: '1,640 ft' });
    });
  });

  it('measures running climb only on runs with both elevation and distance', () => {
    const data = emptyWorkspace();
    data.activities = [
      activityWithMeasures(910, 1, 'running', {
        distanceMeters: null,
        elevationMeters: 200,
        averageHeartRateBpm: null,
      }),
      activityWithMeasures(911, 2, 'running', {
        distanceMeters: 10000,
        elevationMeters: null,
        averageHeartRateBpm: null,
      }),
    ];
    const [unmeasured] = volumeWeeks(chartsSummary(data, selection), chartsToday, 'metric');
    expect(unmeasured!.runningClimb).toBe('Not measured');
    data.activities.push(
      activityWithMeasures(912, 3, 'running', {
        distanceMeters: 5000,
        elevationMeters: 60,
        averageHeartRateBpm: null,
      }),
    );
    const [partial] = volumeWeeks(chartsSummary(data, selection), chartsToday, 'metric');
    expect(partial!.runningClimb).toBe('12 m/km (partial)');
  });

  it('counts a manual run on its performed date and a linked workout once', () => {
    const data = climbingData();
    const completedWorkout = (id: number, completion: Record<string, unknown>) =>
      workoutSchema.parse({
        id: chartsId(id),
        revision: 1,
        title: `Synthetic workout ${id}`,
        sport: 'running',
        schedule: { kind: 'independent', date: addDays(chartsFirstWeek, 4) },
        durationSeconds: 3600,
        completion: {
          status: 'completed',
          durationSeconds: 2700,
          distanceMeters: 8000,
          rpe: null,
          reason: '',
          ...completion,
        },
      });
    data.workouts = [
      completedWorkout(920, {
        source: 'manual',
        activityId: null,
        performedDate: addDays(chartsFirstWeek, 5),
      }),
      completedWorkout(921, {
        source: 'garmin',
        activityId: chartsId(900),
        performedDate: addDays(chartsFirstWeek, 1),
      }),
    ];
    expect(chartsSummary(data, selection).volume!.buckets[0]!.runningClimb).toMatchObject({
      sessionCount: 3,
      measuredSessionCount: 1,
    });
  });
});

describe('charts volume headline and phases', () => {
  const weeksOf = (
    data: ReturnType<typeof chartsWorkspace>,
    weeks: number,
    firstWeek = chartsFirstWeek,
  ) =>
    volumeWeeks(
      chartsSummary(data, { template: 'volume-and-climbing', weekStart: firstWeek, weeks }),
      chartsToday,
      'metric',
    );

  it('compares last week and the week in progress with their plan', () => {
    const data = chartsWorkspace();
    data.activities.push(activity(400, addDays(chartsFirstWeek, 12 * 7 + 1), 3600));
    expect(volumeHeadline(weeksOf(data, 14))).toBe(
      'Last week 2h recorded against 7h planned. This week so far: 1h recorded, no plan.',
    );
  });

  it('tells a missing plan, a missing duration and an upcoming week in words', () => {
    const data = chartsWorkspace();
    data.activities = [activity(500, addDays(chartsFirstWeek, 12 * 7 - 6), null)];
    expect(volumeHeadline(weeksOf(data, 14))).toBe(
      'Last week: duration missing, 7h planned. This week so far: no sessions recorded, no plan.',
    );
  });

  it('sums the period when it does not reach the current week', () => {
    const headline = volumeHeadline(weeksOf(chartsWorkspace(), 3));
    expect(headline).toBe('Over these 3 weeks: 11h recorded, 17h 30m planned.');
  });

  it('tells a past period of sessions without duration from an empty period, in the weeks and in the headline', () => {
    const data = emptyWorkspace();
    data.plans = [
      planSchema.parse({
        id: chartsId(600),
        revision: 1,
        title: 'Spring trail',
        startDate: chartsFirstWeek,
      }),
    ];
    data.workouts = [
      workoutSchema.parse({
        id: chartsId(601),
        revision: 1,
        title: 'Long run',
        sport: 'running',
        schedule: { kind: 'plan', planId: chartsId(600), day: 2 },
      }),
    ];
    data.activities = [activity(602, addDays(chartsFirstWeek, 1), null)];
    const weeks = weeksOf(data, 3);
    expect(weeks[0]).toMatchObject({
      recordedLabel: 'Duration missing',
      plannedLabel: 'Duration missing',
    });
    expect(volumeHeadline(weeks)).toBe(
      'Over these 3 weeks: recorded sessions without duration, planned sessions without duration.',
    );
    expect(volumeHeadline(weeksOf(emptyWorkspace(), 3))).toBe(
      'Over these 3 weeks: no sessions recorded, no plan.',
    );
  });

  it('draws each phase over the weeks it holds, by their first day, with the range of its target', () => {
    const phase = (
      id: number,
      name: string,
      firstWeek: number,
      lastWeek: number,
      target: boolean,
    ) =>
      periodSchema.parse({
        id: chartsId(id),
        revision: 1,
        name,
        role: 'build',
        startDate: addDays(chartsFirstWeek, firstWeek * 7),
        endDate: addDays(chartsFirstWeek, lastWeek * 7 + 6),
        ...(target && {
          weeklyDurationSeconds: {
            firstWeek: { min: 8 * 3600, max: 9 * 3600 },
            lastWeek: { min: 10 * 3600, max: 11 * 3600 },
          },
        }),
      });
    const data = chartsWorkspace();
    data.periods = [phase(700, 'Build', 1, 5, true), phase(701, 'Taper', 6, 7, false)];
    const summary = chartsSummary(data, selection);
    expect(volumePhases(data.periods, weeksOf(data, 14), summary.volume!.buckets)).toEqual([
      { name: 'Build', firstIndex: 1, lastIndex: 5, targetText: '8 to 11 h/week' },
      { name: 'Taper', firstIndex: 6, lastIndex: 7, targetText: '' },
    ]);
    expect(volumePhases([], weeksOf(data, 14), summary.volume!.buckets)).toEqual([]);
  });
});

describe('charts resting heart rate and HRV', () => {
  const hrvRecords = (values: (number | null)[], lastNight: string) =>
    values.map((value, index) =>
      nightRecord(
        1500 + index,
        addDays(lastNight, index - values.length + 1),
        'hrvMilliseconds',
        value,
      ),
    );

  it('returns each night from 60 days before the period, both metrics on one night', () => {
    const data = emptyWorkspace();
    data.health = [
      nightRecord(1400, addDays(chartsFirstWeek, -60), 'hrvMilliseconds', 52),
      nightRecord(1401, addDays(chartsFirstWeek, -61), 'hrvMilliseconds', 50),
      nightRecord(1402, chartsFirstWeek, 'hrvMilliseconds', 55),
      nightRecord(1403, chartsFirstWeek, 'restingHeartRateBpm', 48, true),
      nightRecord(1404, addDays(chartsFirstWeek, 1), 'hrvMilliseconds', null),
      nightRecord(1405, addDays(chartsFirstWeek, 14 * 7), 'hrvMilliseconds', 60),
    ];
    expect(chartsSummary(data, selection).nights).toEqual([
      {
        date: addDays(chartsFirstWeek, -60),
        restingHeartRateBpm: null,
        restingHeartRateMayBeMinimum: false,
        hrvMilliseconds: 52,
      },
      {
        date: chartsFirstWeek,
        restingHeartRateBpm: 48,
        restingHeartRateMayBeMinimum: true,
        hrvMilliseconds: 55,
      },
    ]);
  });

  it('reads each measure from one watch for the whole range, and names the one left out', () => {
    const data = emptyWorkspace();
    const coros = (record: ReturnType<typeof nightRecord>) => ({
      ...record,
      provider: 'coros' as const,
    });
    const second = addDays(chartsFirstWeek, 1);
    data.health = [
      nightRecord(1410, addDays(chartsFirstWeek, -30), 'hrvMilliseconds', 52),
      nightRecord(1411, chartsFirstWeek, 'hrvMilliseconds', 55),
      coros(nightRecord(1412, chartsFirstWeek, 'hrvMilliseconds', 90)),
      coros(nightRecord(1413, second, 'hrvMilliseconds', 91)),
      coros(nightRecord(1414, second, 'restingHeartRateBpm', 47)),
    ];
    const { nights, nightSources } = chartsSummary(data, selection);
    expect(nightSources).toEqual({
      restingHeartRateBpm: { provider: 'coros', leftOut: [] },
      hrvMilliseconds: { provider: 'garmin', leftOut: ['coros'] },
    });
    expect(
      nights.map((night) => [night.date, night.hrvMilliseconds, night.restingHeartRateBpm]),
    ).toEqual([
      [addDays(chartsFirstWeek, -30), 52, null],
      [chartsFirstWeek, 55, null],
      [second, null, 47],
    ]);
  });

  it('averages the last 7 nights only from 4 measured nights', () => {
    const data = emptyWorkspace();
    data.health = hrvRecords([60, null, null, 65, null, 70, 85], addDays(chartsFirstWeek, 1));
    const [first, second] = nightRows(
      chartsSummary(data, selection),
      'hrvMilliseconds',
      chartsToday,
    );
    expect(first).toMatchObject({ value: 70, average: null, averageLabel: 'Not enough nights' });
    expect(second).toMatchObject({ value: 85, average: 70, averageLabel: '70 ms (4 of 7 nights)' });
  });

  it('keeps a night without a value with its 7-night average and usual range, and later nights as Upcoming', () => {
    const data = emptyWorkspace();
    data.health = hrvRecords(
      [
        ...Array.from({ length: 60 }, (_, index) => (index % 2 ? 60 : 50)),
        60,
        60,
        60,
        60,
        60,
        60,
        null,
      ],
      addDays(chartsFirstWeek, 6),
    );
    const rows = nightRows(chartsSummary(data, selection), 'hrvMilliseconds', chartsToday);
    expect(rows).toHaveLength(98);
    expect(rows[6]).toMatchObject({
      date: addDays(chartsFirstWeek, 6),
      value: null,
      valueLabel: 'No measure',
      average: 60,
      averageLabel: '60 ms (6 of 7 nights)',
      usualRangeLabel: expect.stringMatching(/^\d+ to \d+ ms$/),
    });
    expect(rows.find((row) => row.date === addDays(chartsToday, 1))).toMatchObject({
      average: null,
      usualRange: null,
      valueLabel: 'Upcoming',
      averageLabel: 'Upcoming',
      usualRangeLabel: 'Upcoming',
    });
  });

  it('shows a usual range only from 30 nights in the previous 60', () => {
    const data = emptyWorkspace();
    data.health = hrvRecords(
      Array.from({ length: 30 }, (_, index) => (index % 2 ? 60 : 50)),
      addDays(chartsFirstWeek, -1),
    );
    const rows = nightRows(chartsSummary(data, selection), 'hrvMilliseconds', chartsToday);
    expect(rows[0]).toMatchObject({ usualRange: [51.25, 58.75], usualRangeLabel: '51 to 59 ms' });
    data.health.shift();
    expect(
      nightRows(chartsSummary(data, selection), 'hrvMilliseconds', chartsToday)[0],
    ).toMatchObject({
      usualRange: null,
      usualRangeLabel: 'Not enough nights',
    });
  });

  describe('night state sentence', () => {
    const usualNights = Array.from({ length: 60 }, (_, index) => (index % 2 ? 60 : 50));
    const stateAfter = (values: (number | null)[]) => {
      const data = emptyWorkspace();
      data.health = hrvRecords(values, chartsToday);
      return nightState(
        nightRows(chartsSummary(data, selection), 'hrvMilliseconds', chartsToday),
        'hrvMilliseconds',
        chartsToday,
      );
    };

    it('says the average is inside the usual range', () => {
      expect(stateAfter([...usualNights, 55, 55, 55, 55, 55, 55, 55])).toEqual({
        side: 'inside',
        averageText: '55',
        sentence: 'Last 7 nights average 55 ms, inside your usual range of 51 to 59 ms.',
      });
    });

    it('counts the nights the average stayed below the usual range', () => {
      const state = stateAfter([...usualNights, 40, 40, 40, 40, 40, 40, 40]);
      expect(state.side).toBe('below');
      expect(state.sentence).toBe(
        'Last 7 nights average 40 ms, below your usual range of 49 to 58 ms for 5 nights.',
      );
    });

    it('says the average is above the usual range', () => {
      const state = stateAfter([...usualNights, 55, 55, 55, 55, 55, 55, 100, 100, 100, 100]);
      expect(state.side).toBe('above');
      expect(state.sentence).toMatch(/above your usual range of \d+ to \d+ ms/);
    });

    it('circles the latest night with a value among the last 7, not an empty tonight', () => {
      const data = emptyWorkspace();
      data.health = hrvRecords([60, 61, 62, null], chartsToday);
      const rows = nightRows(chartsSummary(data, selection), 'hrvMilliseconds', chartsToday);
      expect(latestRecentNight(rows, chartsToday)).toMatchObject({
        date: addDays(chartsToday, -1),
        value: 62,
      });
      data.health = hrvRecords([60], addDays(chartsToday, -8));
      expect(
        latestRecentNight(
          nightRows(chartsSummary(data, selection), 'hrvMilliseconds', chartsToday),
          chartsToday,
        ),
      ).toBeUndefined();
    });

    it('says what is missing instead of a side', () => {
      expect(stateAfter([60, 60, 60])).toEqual({
        side: null,
        averageText: null,
        sentence: 'Last 7 nights: not enough measured nights for an average.',
      });
      expect(stateAfter([60, 60, 60, 60, 60])).toEqual({
        side: null,
        averageText: '60',
        sentence: 'Last 7 nights average 60 ms; there are not enough nights yet for a usual range.',
      });
    });
  });

  it('marks a resting heart rate that Garmin may have taken as the daily minimum as a possible daily minimum', () => {
    const data = emptyWorkspace();
    data.health = [
      nightRecord(1600, chartsFirstWeek, 'restingHeartRateBpm', 47, true),
      nightRecord(1601, addDays(chartsFirstWeek, 1), 'restingHeartRateBpm', 49),
    ];
    const rows = nightRows(chartsSummary(data, selection), 'restingHeartRateBpm', chartsToday);
    expect(rows.slice(0, 3).map((row) => row.valueLabel)).toEqual([
      '47 bpm (possible daily minimum)',
      '49 bpm',
      'No measure',
    ]);
  });
});

describe('estimated training load', () => {
  const limits = { restingHeartRateBpm: 47, maxHeartRateBpm: 196 };
  const load = (averageHeartRateBpm: number | null, durationSeconds: number | null) =>
    sessionLoad({ date: chartsFirstWeek, averageHeartRateBpm, durationSeconds }, limits);
  const run = (id: number, date: string, averageHeartRateBpm: number | null) =>
    activitySchema.parse({ ...activity(id, date, 3600), averageHeartRateBpm });
  const loadSelection = {
    template: 'estimated-training-load',
    weekStart: chartsFirstWeek,
    weeks: 1,
  } as const;
  const days = (data: ReturnType<typeof emptyWorkspace>, today = chartsToday) =>
    dailyLoads(chartsSummary(data, loadSelection), limits, today);

  it('weighs minutes by heart rate reserve with the Banister formula, between rest and max', () => {
    expect(load(150, 3600)).toBeCloseTo(100.1, 1);
    expect(load(40, 3600)).toBe(0);
    expect(load(210, 3600)).toBeCloseTo(261.9, 1);
    expect(load(null, 3600)).toBeNull();
    expect(load(150, null)).toBeNull();
  });

  it('tells a day without sessions from a day without heart rate and a partial day', () => {
    const data = emptyWorkspace();
    data.activities = [
      run(800, '2029-10-22', 150),
      run(801, '2029-10-24', null),
      run(802, '2029-10-25', 150),
      run(803, '2029-10-25', null),
    ];
    const [monday, tuesday, wednesday, thursday, , , sunday] = days(data);
    expect(monday).toMatchObject({ loadLabel: '100', hasSessionWithoutHeartRate: false });
    expect(monday!.load).toBeCloseTo(100.1, 1);
    expect(tuesday).toMatchObject({ load: null, loadLabel: 'No sessions recorded' });
    expect(wednesday).toMatchObject({
      load: null,
      loadLabel: 'No heart rate',
      hasSessionWithoutHeartRate: true,
    });
    expect(thursday).toMatchObject({
      loadLabel: '100 (1 of 2 sessions without heart rate)',
      hasSessionWithoutHeartRate: true,
    });
    expect(sunday!.shortAverage).toBeCloseTo(100.1 / 5, 1);
    expect(sunday!.shortAverageLabel).toBe('20 (5 of 7 days)');
  });

  it('tells a session without duration from a session without heart rate', () => {
    const data = emptyWorkspace();
    const untimed = (id: number, date: string) =>
      activitySchema.parse({
        ...activity(id, date, 3600),
        durationSeconds: null,
        averageHeartRateBpm: 150,
      });
    data.activities = [
      untimed(840, '2029-10-22'),
      run(841, '2029-10-23', 150),
      untimed(842, '2029-10-23'),
      run(843, '2029-10-24', null),
      untimed(844, '2029-10-24'),
      run(845, '2029-10-25', 150),
      run(846, '2029-10-25', null),
      untimed(847, '2029-10-25'),
    ];
    const [monday, tuesday, wednesday, thursday] = days(data);
    expect(monday).toMatchObject({
      load: null,
      loadLabel: 'Duration missing',
      hasSessionWithoutHeartRate: false,
      hasSessionWithoutDuration: true,
    });
    expect(tuesday!.loadLabel).toBe('100 (1 of 2 sessions without duration)');
    expect(wednesday).toMatchObject({ load: null, loadLabel: 'No heart rate or duration' });
    expect(thursday!.loadLabel).toBe(
      '100 (1 of 3 sessions without heart rate, 1 without duration)',
    );
  });

  it('keeps the averages of earlier sessions through a rest week', () => {
    const data = emptyWorkspace();
    data.activities = [run(850, addDays(chartsFirstWeek, -1), 150)];
    const [monday] = days(data);
    expect(monday).toMatchObject({ load: null, loadLabel: 'No sessions recorded' });
    expect(monday!.shortAverage).toBeCloseTo(100.09187 / 7, 2);
    expect(monday!.longAverage).toBeCloseTo(100.09187 / 42, 2);
    expect(monday).toMatchObject({ shortAverageLabel: '14', longAverageLabel: '2' });
  });

  it('counts a manually logged workout as a session without heart rate', () => {
    const data = emptyWorkspace();
    data.workouts = [
      workoutSchema.parse({
        id: chartsId(830),
        revision: 1,
        title: 'Synthetic manual run',
        sport: 'running',
        schedule: { kind: 'independent', date: addDays(chartsFirstWeek, 1) },
        durationSeconds: 3600,
        completion: {
          status: 'completed',
          source: 'manual',
          activityId: null,
          performedDate: addDays(chartsFirstWeek, 2),
          durationSeconds: 3000,
          distanceMeters: null,
          rpe: null,
          reason: '',
        },
      }),
    ];
    const [, tuesday, wednesday] = days(data);
    expect(tuesday!.loadLabel).toBe('No sessions recorded');
    expect(wednesday).toMatchObject({
      load: null,
      loadLabel: 'No heart rate',
      hasSessionWithoutHeartRate: true,
    });
  });

  it('reads the 42-day average from sessions up to 41 days before the period', () => {
    const data = emptyWorkspace();
    data.activities = [
      run(810, addDays(chartsFirstWeek, -42), 150),
      run(811, addDays(chartsFirstWeek, -41), 150),
      run(812, chartsFirstWeek, 150),
    ];
    const summary = chartsSummary(data, loadSelection);
    expect(
      chartsSummary(data, { ...loadSelection, template: 'volume-and-climbing' })
        .trainingLoadSessions,
    ).toEqual([]);
    expect(summary.trainingLoadSessions.map((session) => session.date)).toEqual([
      addDays(chartsFirstWeek, -41),
      chartsFirstWeek,
    ]);
    const [monday] = dailyLoads(summary, limits, chartsToday);
    expect(monday!.longAverage).toBeCloseTo((2 * 100.1) / 42, 1);
    expect(monday!.shortAverage).toBeCloseTo(100.1 / 7, 1);
  });

  it('shows no average below 4 of 7 or 24 of 42 days without missing heart rate', () => {
    const data = emptyWorkspace();
    data.activities = [0, 1, 2, 3].map((day) =>
      run(820 + day, addDays(chartsFirstWeek, day), null),
    );
    const week = days(data);
    expect(week[5]).toMatchObject({ shortAverage: null, shortAverageLabel: 'Not enough days' });
    expect(week[2]!.shortAverage).toBe(0);
    data.activities = Array.from({ length: 19 }, (_, day) =>
      run(830 + day, addDays(chartsFirstWeek, day - 18), null),
    );
    expect(days(data)[0]).toMatchObject({ longAverage: null, longAverageLabel: 'Not enough days' });
    data.activities.pop();
    expect(days(data)[0]!.longAverage).toBe(0);
  });

  it('labels days after today Upcoming', () => {
    const week = days(emptyWorkspace(), '2029-10-27');
    expect(week[5]!.loadLabel).toBe('No sessions recorded');
    expect(week[6]).toMatchObject({ load: null, loadLabel: 'Upcoming', shortAverage: null });
  });
});

describe('training load sentence and average gap', () => {
  const loadDay = (
    date: string,
    shortAverage: number | null,
    longAverage: number | null,
  ): LoadDay => ({
    date,
    load: null,
    shortAverage,
    longAverage,
    hasSessionWithoutHeartRate: false,
    hasSessionWithoutDuration: false,
    loadLabel: '',
    shortAverageLabel: '',
    longAverageLabel: '',
  });

  it('compares the 7-day average of today with the 42-day average, in words and without a ratio', () => {
    const today = chartsToday;
    expect(loadSentence([loadDay(today, 120.4, 69.2)], today)).toBe(
      'Last 7 days average 120 a day, above your 42-day average of 69.',
    );
    expect(loadSentence([loadDay(today, 40.2, 69.2)], today)).toBe(
      'Last 7 days average 40 a day, below your 42-day average of 69.',
    );
    expect(loadSentence([loadDay(today, 100.4, 99.6)], today)).toBe(
      'Last 7 days average 100 a day, the same as your 42-day average of 100.',
    );
  });

  it('says what is missing when an average has too few days', () => {
    const today = chartsToday;
    expect(loadSentence([loadDay(today, 80, null)], today)).toBe(
      'Last 7 days average 80 a day; there are not enough days yet for a 42-day average.',
    );
    expect(loadSentence([loadDay(today, null, null)], today)).toBe(
      'Last 7 days: not enough days with a measured load for an average.',
    );
  });

  it('reads the last day up to today, and says its date when the period ends earlier', () => {
    const days = [
      loadDay('2030-01-14', 90, 60),
      loadDay('2030-01-15', 110, 60),
      loadDay('2030-01-17', null, null),
    ];
    expect(loadSentence(days, '2030-01-16')).toBe(
      '7 days to 15 Jan average 110 a day, above your 42-day average of 60.',
    );
    expect(loadSentence([loadDay('2030-01-20', null, null)], '2030-01-16')).toBeNull();
  });

  it('fills between the averages only on days that have both, above or below the long one', () => {
    const [above, equal, below, short, long] = withAverageGap([
      loadDay('2030-01-01', 120, 70),
      loadDay('2030-01-02', 70, 70),
      loadDay('2030-01-03', 40, 70),
      loadDay('2030-01-04', 40, null),
      loadDay('2030-01-05', null, 70),
    ]);
    expect(above).toMatchObject({
      gainOverLongAverage: [70, 120],
      shortfallUnderLongAverage: null,
    });
    expect(equal).toMatchObject({ gainOverLongAverage: [70, 70], shortfallUnderLongAverage: null });
    expect(below).toMatchObject({ gainOverLongAverage: null, shortfallUnderLongAverage: [40, 70] });
    for (const day of [short, long])
      expect(day).toMatchObject({ gainOverLongAverage: null, shortfallUnderLongAverage: null });
  });

  it('moves the two end labels apart only when both averages exist and sit within 8% of the peak', () => {
    expect(endLabelsCrowd(100, 105, 200)).toBe(true);
    expect(endLabelsCrowd(100, 120, 200)).toBe(false);
    expect(endLabelsCrowd(100, null, 200)).toBe(false);
    expect(endLabelsCrowd(null, 100, 200)).toBe(false);
  });
});
