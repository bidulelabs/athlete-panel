import { describe, expect, it } from 'vitest';
import { raceReviewSchema, type Activity, type RaceReview } from '@athlete-panel/contracts';
import { reviewComparison } from '../../plugins/race-analysis/race-review-comparison';
import {
  instantAtLocalTime,
  isRepeatedLocalTime,
  isSkippedLocalTime,
  localSecondsAfterMidnight,
} from '../../plugins/race-analysis/local-time';

const stationId = (number: number) => `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`;
const activityId = '00000000-0000-4000-8000-0000000000c1';
const hours = (hour: number, minute = 0) => hour * 3600 + minute * 60;
const range = (centre: number, spread: number) => ({
  seconds: centre,
  lowSeconds: centre - spread,
  highSeconds: centre + spread,
});
const plannedStation = (
  number: number,
  distanceMeters: number,
  arrival: number | null,
  values: Record<string, unknown> = {},
) => ({
  id: stationId(number),
  name: `Synthetic station ${number}`,
  distanceMeters,
  cutoff: null,
  stopSeconds: 300,
  beyondCourse: false,
  arrival: arrival === null ? null : range(arrival, 600),
  ...values,
});
const planned = (values: Record<string, unknown> = {}) => ({
  frozenAt: '2026-08-30T08:00:00.000Z',
  planRevision: 1,
  courseId: '00000000-0000-4000-8000-0000000000a3',
  startTime: '07:00',
  finishCutoff: { dayOffset: 0, time: '14:00' },
  effortPercent: 0,
  weatherPercent: 0,
  estimate: { seconds: 18000, lowSeconds: 16000, highSeconds: 20000 },
  finish: range(hours(12), 1800),
  stations: [
    plannedStation(1, 9000, hours(8)),
    plannedStation(2, 19000, hours(9)),
    plannedStation(3, 28000, hours(10), { cutoff: { dayOffset: 0, time: '10:30' } }),
    plannedStation(4, 35000, hours(11)),
  ],
  fueling: [],
  ...values,
});
const review = (values: Record<string, unknown> = {}): RaceReview =>
  raceReviewSchema.parse({
    id: '00000000-0000-4000-8000-0000000000b1',
    revision: 1,
    eventId: '00000000-0000-4000-8000-0000000000a2',
    raceDate: '2026-08-30',
    timezone: 'Europe/Paris',
    planned: planned(),
    activity: null,
    outcome: null,
    outcomeStationId: null,
    startedAt: null,
    finishedAt: null,
    stations: [],
    fueling: [],
    explanation: '',
    lessons: [],
    ...values,
  });
const entered = (number: number, time: string, stopSeconds: number | null = null) => ({
  stationId: stationId(number),
  arrivedAt: { dayOffset: 0, time },
  stopSeconds,
});
const activity = (values: Record<string, unknown> = {}) =>
  ({
    id: activityId,
    startedAt: '2026-08-30T05:00:00.000Z',
    durationSeconds: 5 * 3600,
    distanceMeters: 42000,
    elevationGainMeters: 2000,
    averageHeartRate: 150,
    ...values,
  }) as NonNullable<RaceReview['activity']>;
const liveActivity = (values: Record<string, unknown> = {}) => {
  const saved = activity(values);
  return {
    id: saved.id,
    startedAt: saved.startedAt,
    durationSeconds: saved.durationSeconds,
    distanceMeters: saved.distanceMeters,
    elevationMeters: saved.elevationGainMeters,
    averageHeartRateBpm: saved.averageHeartRate,
  } as Activity;
};
const compare = (value: RaceReview, activities: Activity[] = [], zone = 'Europe/Paris') =>
  reviewComparison({ ...value, timezone: zone }, activities);

describe('local time to an instant', () => {
  it('reads a wall-clock time in the zone, on both sides of the clocks going forward', () => {
    expect(
      new Date(instantAtLocalTime('2026-03-28', hours(12), 'Europe/Paris')).toISOString(),
    ).toBe('2026-03-28T11:00:00.000Z');
    expect(
      new Date(instantAtLocalTime('2026-03-29', hours(12), 'Europe/Paris')).toISOString(),
    ).toBe('2026-03-29T10:00:00.000Z');
  });

  it('reads a time past midnight as the next day, and goes back to the wall clock', () => {
    const instant = instantAtLocalTime('2026-08-30', hours(24, 30), 'Europe/Paris');
    expect(new Date(instant).toISOString()).toBe('2026-08-30T22:30:00.000Z');
    expect(localSecondsAfterMidnight(instant, '2026-08-30', 'Europe/Paris')).toBe(hours(24, 30));
  });
});

describe('a local time that the clocks show twice', () => {
  const repeated = (date: string, time: number, zone: string) =>
    isRepeatedLocalTime(date, time, zone);

  it('is the hour that happens twice in Paris, and nothing around it', () => {
    expect([
      repeated('2026-10-25', hours(1, 59), 'Europe/Paris'),
      repeated('2026-10-25', hours(2), 'Europe/Paris'),
      repeated('2026-10-25', hours(2, 59), 'Europe/Paris'),
      repeated('2026-10-25', hours(3), 'Europe/Paris'),
      repeated('2026-10-24', hours(2, 30), 'Europe/Paris'),
    ]).toEqual([false, true, true, false, false]);
  });

  it('is the half hour that happens twice in Lord Howe, whose clocks change by 30 minutes', () => {
    expect([
      repeated('2026-04-05', hours(1, 15), 'Australia/Lord_Howe'),
      repeated('2026-04-05', hours(1, 30), 'Australia/Lord_Howe'),
      repeated('2026-04-05', hours(1, 45), 'Australia/Lord_Howe'),
      repeated('2026-04-05', hours(2), 'Australia/Lord_Howe'),
    ]).toEqual([false, true, true, false]);
  });

  it('is nothing in a zone without a clock change', () => {
    expect(repeated('2026-10-25', hours(2, 30), 'Asia/Tokyo')).toBe(false);
  });
});

describe('comparing a review with its plan', () => {
  it('shows every time unknown when nothing was entered, and spreads nothing', () => {
    const result = compare(review());
    expect(result.stations.map((row) => [row.arrivedSeconds, row.differenceSeconds])).toEqual(
      Array(4).fill([null, null]),
    );
    expect(result.finish).toMatchObject({ finishedSeconds: null, differenceSeconds: null });
    expect(result.elapsedSeconds).toBeNull();
    expect(result.stops).toMatchObject({ knownSeconds: 0, knownCount: 0, stationCount: 4 });
    expect(result.points).toEqual([]);
    expect(result.legs).toEqual([]);
  });

  it('reads the times in the timezone kept in the review, not the current profile', () => {
    const kept = (timezone: string) =>
      reviewComparison(
        review({
          timezone,
          raceDate: '2026-11-01',
          outcome: 'finished',
          startedAt: '00:30',
          finishedAt: { dayOffset: 0, time: '01:30' },
        }),
        [],
      );
    expect(kept('Europe/Paris')).toMatchObject({ timezone: 'Europe/Paris', elapsedSeconds: 3600 });
    expect(kept('America/New_York')).toMatchObject({
      timezone: 'America/New_York',
      elapsedSeconds: null,
    });
  });

  it('compares each station with the plan, in minutes, from the arrival before the stop', () => {
    const result = compare(review({ stations: [entered(1, '07:57'), entered(2, '09:06')] }));
    expect(result.stations.map((row) => row.differenceSeconds)).toEqual([-180, 360, null, null]);
    expect(result.stations[0]!.planned).toEqual(range(hours(8), 600));
  });

  it('compares only the finish, with the range and the margin to the cutoff', () => {
    const result = compare(
      review({ outcome: 'finished', finishedAt: { dayOffset: 0, time: '12:27' } }),
    );
    expect(result.finish).toMatchObject({
      differenceSeconds: 27 * 60,
      insidePlannedRange: true,
      actualCutoffMarginSeconds: hours(1, 33),
      plannedCutoffMarginSeconds: hours(1, 30),
    });
    expect(result.points.map((point) => point.name)).toEqual(['Finish']);
    expect(result.legs).toEqual([]);
  });

  it('says a finish outside the range is outside it, on both sides', () => {
    const finishAt = (time: string) =>
      compare(review({ outcome: 'finished', finishedAt: { dayOffset: 0, time } })).finish
        .insidePlannedRange;
    expect([finishAt('11:29'), finishAt('11:30'), finishAt('12:30'), finishAt('12:31')]).toEqual([
      false,
      true,
      true,
      false,
    ]);
  });

  it('keeps a station without a time in the middle unknown and tells which stretch cannot be placed', () => {
    const result = compare(
      review({ stations: [entered(1, '08:01', 240), entered(3, '10:12', 360)] }),
    );
    expect(result.stations[1]!.differenceSeconds).toBeNull();
    expect(result.legs).toHaveLength(1);
    expect(result.legs[0]).toMatchObject({
      from: 'Synthetic station 1',
      to: 'Synthetic station 3',
      lostSeconds: 11 * 60,
      unplacedStations: ['Synthetic station 2'],
    });
  });

  it('counts the stops of a stretch from its first time up to the station before its last, never the last', () => {
    const result = compare(
      review({
        stations: [entered(1, '08:00', 900), entered(2, '09:20', 700), entered(3, '10:00', 5000)],
      }),
    );
    expect(
      result.legs.map(({ to, actualStopSeconds, plannedStopSeconds }) => [
        to,
        actualStopSeconds,
        plannedStopSeconds,
      ]),
    ).toEqual([
      ['Synthetic station 2', 900, 300],
      ['Synthetic station 3', 700, 300],
    ]);
  });

  it('marks a stretch "at least" when one of its stops was not entered', () => {
    const result = compare(
      review({
        stations: [entered(1, '08:00', 900), entered(2, '09:00', null), entered(3, '10:00')],
      }),
    );
    expect(result.legs.map((leg) => leg.stopsAreAtLeast)).toEqual([false, true]);
    expect(result.legs[1]).toMatchObject({ actualStopSeconds: 0, plannedStopSeconds: 300 });
  });

  it('keeps the planned stop of a stretch when the actual stop was not entered, and shows it unknown', () => {
    const result = compare(review({ stations: [entered(1, '08:00'), entered(3, '10:00')] }));
    expect(result.legs[0]).toMatchObject({
      actualStopSeconds: 0,
      plannedStopSeconds: 600,
      stopsAreAtLeast: true,
    });
    const withStop = compare(
      review({ stations: [entered(1, '08:00', 200), entered(2, '09:00'), entered(3, '10:00')] }),
    );
    expect(withStop.legs[0]).toMatchObject({
      actualStopSeconds: 200,
      plannedStopSeconds: 300,
      stopsAreAtLeast: false,
    });
  });

  it('ties the first stretch to the start when the start was entered', () => {
    const result = compare(review({ startedAt: '07:10', stations: [entered(1, '08:25', 300)] }));
    expect(result.points.map((point) => [point.name, point.behindSeconds])).toEqual([
      ['Start', 600],
      ['Synthetic station 1', 1500],
    ]);
    expect(result.legs[0]).toMatchObject({ from: 'Start', lostSeconds: 900, actualStopSeconds: 0 });
  });

  it('does not let a station depend on what was entered after it', () => {
    const before = compare(review({ stations: [entered(1, '08:03')] })).stations[0]!;
    const after = compare(review({ stations: [entered(1, '08:03'), entered(2, '09:40', 3000)] }))
      .stations[0]!;
    expect(after).toEqual(before);
  });

  it('computes the total as finish minus the entered start, and no total when either is missing', () => {
    const finishedAt = { dayOffset: 0, time: '13:52' };
    const total = (values: Record<string, unknown>) =>
      compare(review({ outcome: 'finished', ...values })).elapsedSeconds;
    expect([
      total({ startedAt: '07:10', finishedAt }),
      total({ startedAt: null, finishedAt }),
      total({ startedAt: '07:10', finishedAt: null }),
    ]).toEqual([hours(6, 42), null, null]);
  });

  it('counts the stops entered out of the stations on the course, adding nothing it does not know', () => {
    const result = compare(
      review({
        stations: [entered(1, '08:00', 240), entered(2, '09:00', null), entered(3, '10:00', 720)],
      }),
    );
    expect(result.stops).toEqual({
      knownSeconds: 960,
      knownCount: 2,
      stationCount: 4,
      plannedSeconds: 1200,
    });
  });

  it('shows the stations after the one where the race stopped as not reached', () => {
    const result = compare(
      review({
        outcome: 'stoppedAtStation',
        outcomeStationId: stationId(3),
        stations: [entered(1, '08:00'), entered(3, '10:31')],
      }),
    );
    expect(result.stations.map((row) => row.reached)).toEqual([true, true, true, false]);
    expect(result.finish.reached).toBe(false);
    expect(result.stops).toMatchObject({ stationCount: 3, plannedSeconds: 900 });
  });

  it('reports a missed cutoff with the minutes after it and the plan margin', () => {
    const result = compare(
      review({
        outcome: 'missedCutoff',
        outcomeStationId: stationId(3),
        stations: [entered(3, '10:37')],
      }),
    );
    expect(result.stations[2]).toMatchObject({
      actualCutoffMarginSeconds: -7 * 60,
      plannedCutoffMarginSeconds: 1200,
    });
    expect(result.finish.reached).toBe(false);
  });

  it('marks every station and the finish as not reached for a race that did not start', () => {
    const result = compare(review({ outcome: 'didNotStart' }));
    expect(result.stations.every((row) => !row.reached)).toBe(true);
    expect(result.finish.reached).toBe(false);
    expect(result.stops.stationCount).toBe(0);
  });

  it('has no planned times, margins or stations without a plan, and still takes the entered finish', () => {
    const result = compare(
      review({
        planned: null,
        outcome: 'finished',
        startedAt: '07:00',
        finishedAt: { dayOffset: 0, time: '13:52' },
      }),
    );
    expect(result.stations).toEqual([]);
    expect(result.finish).toMatchObject({
      planned: null,
      differenceSeconds: null,
      insidePlannedRange: null,
      actualCutoffMarginSeconds: null,
      finishedSeconds: hours(13, 52),
    });
    expect(result.elapsedSeconds).toBe(hours(6, 52));
  });

  it('treats a start 10 minutes late as 10 minutes behind from the first point', () => {
    const result = compare(review({ startedAt: '07:10' }));
    expect(result.points).toMatchObject([{ name: 'Start', behindSeconds: 600 }]);
    expect(result.startedSeconds).toBe(hours(7, 10));
  });

  it('reads a finish after midnight as the next day', () => {
    const result = compare(
      review({
        planned: planned({
          startTime: '20:00',
          finish: range(hours(24, 15), 1800),
          finishCutoff: { dayOffset: 1, time: '02:00' },
        }),
        outcome: 'finished',
        startedAt: '20:00',
        finishedAt: { dayOffset: 1, time: '00:30' },
      }),
    );
    expect(result.elapsedSeconds).toBe(hours(4, 30));
    expect(result.finish).toMatchObject({
      differenceSeconds: 900,
      actualCutoffMarginSeconds: hours(1, 30),
    });
  });

  it('counts a night when the clocks go forward as one hour shorter, start before and finish after the change', () => {
    const result = compare(
      review({
        raceDate: '2026-03-29',
        outcome: 'finished',
        startedAt: '01:30',
        finishedAt: { dayOffset: 0, time: '05:30' },
      }),
    );
    expect(result.elapsedSeconds).toBe(hours(3));
  });

  it('counts a night when the clocks go back as one hour longer', () => {
    const result = compare(
      review({
        raceDate: '2026-10-25',
        outcome: 'finished',
        startedAt: '01:30',
        finishedAt: { dayOffset: 0, time: '05:30' },
      }),
    );
    expect(result.elapsedSeconds).toBe(hours(5));
  });
});

describe('a planned time with a fraction of a second', () => {
  it('is skipped or repeated only inside the hour the clocks change', () => {
    expect(isSkippedLocalTime('2026-01-10', hours(8, 18) + 0.5, 'Europe/Paris')).toBe(false);
    expect(isSkippedLocalTime('2026-01-10', hours(8, 18) + 0.999, 'Europe/Paris')).toBe(false);
    expect(isSkippedLocalTime('2026-03-29', hours(2, 30) + 0.5, 'Europe/Paris')).toBe(true);
    expect(isRepeatedLocalTime('2026-01-10', hours(8, 18) + 0.5, 'Europe/Paris')).toBe(false);
    expect(isRepeatedLocalTime('2026-10-25', hours(2, 30) + 0.5, 'Europe/Paris')).toBe(true);
  });
});

describe('a planned arrival with a fraction of a second', () => {
  it('counts the exact gap to an entered minute', () => {
    const planned = instantAtLocalTime('2026-01-10', hours(8, 8) + 29.75, 'Europe/Paris');
    const entered = instantAtLocalTime('2026-01-10', hours(8, 9), 'Europe/Paris');
    expect((entered - planned) / 1000).toBe(30.25);
  });
});

describe('the hour the clocks skip when they go forward', () => {
  const springNight = (finishTime: string) =>
    review({
      raceDate: '2026-03-29',
      outcome: 'finished',
      startedAt: '01:30',
      finishedAt: { dayOffset: 0, time: finishTime },
    });

  it('gives no total for a finish inside the skipped hour', () => {
    const result = compare(springNight('02:30'));
    expect(result.clockChange).toEqual({ startedAt: false, finishedAt: true });
    expect(result.elapsedSeconds).toBeNull();
  });

  it('counts real time across the skipped hour', () => {
    const result = compare(springNight('03:30'));
    expect(result.clockChange).toEqual({ startedAt: false, finishedAt: false });
    expect(result.elapsedSeconds).toBe(hours(1));
  });
});

describe('the hour that happens twice when the clocks go back', () => {
  const night = (finishTime: string, startTime = '01:30') =>
    review({
      raceDate: '2026-10-25',
      outcome: 'finished',
      startedAt: startTime,
      finishedAt: { dayOffset: 0, time: finishTime },
      activity: activity({ startedAt: '2026-10-24T23:30:00.000Z', durationSeconds: 3600 }),
    });
  const compareNight = (value: RaceReview) =>
    compare(value, [
      liveActivity({ startedAt: '2026-10-24T23:30:00.000Z', durationSeconds: 3600 }),
    ]);

  it('gives no total and no watch comparison for a finish inside the repeated hour', () => {
    const result = compareNight(night('02:30'));
    expect(result.clockChange).toEqual({ startedAt: false, finishedAt: true });
    expect(result.elapsedSeconds).toBeNull();
    expect(result.watch).toMatchObject({ differenceSeconds: null, disagrees: null });
  });

  it('gives no total for a start inside the repeated hour', () => {
    const result = compareNight(night('05:30', '02:15'));
    expect(result.clockChange).toEqual({ startedAt: true, finishedAt: false });
    expect(result.elapsedSeconds).toBeNull();
  });

  it('compares as usual on that night outside the repeated hour', () => {
    const result = compareNight(night('03:30'));
    expect(result.clockChange).toEqual({ startedAt: false, finishedAt: false });
    expect(result.elapsedSeconds).toBe(hours(3));
    expect(result.watch).toMatchObject({ differenceSeconds: -7200, disagrees: true });
  });

  it('leaves the margin to the finish cutoff unknown for a repeated finish, and exact otherwise', () => {
    const withCutoff = (finishTime: string) =>
      compareNight(
        review({
          raceDate: '2026-10-25',
          planned: planned({ finishCutoff: { dayOffset: 0, time: '04:00' } }),
          outcome: 'finished',
          startedAt: '01:30',
          finishedAt: { dayOffset: 0, time: finishTime },
        }),
      ).finish;
    expect(withCutoff('02:30')).toMatchObject({
      actualCutoffMarginSeconds: null,
      cutoffMarginUnknown: true,
    });
    expect(withCutoff('03:30')).toMatchObject({
      actualCutoffMarginSeconds: hours(1) / 2,
      cutoffMarginUnknown: false,
    });
    const cutoffInside = compareNight(
      review({
        raceDate: '2026-10-25',
        planned: planned({ finishCutoff: { dayOffset: 0, time: '02:45' } }),
        outcome: 'finished',
        finishedAt: { dayOffset: 0, time: '03:30' },
      }),
    ).finish;
    expect(cutoffInside).toMatchObject({
      actualCutoffMarginSeconds: null,
      plannedCutoffMarginSeconds: null,
      cutoffMarginUnknown: true,
    });
  });

  it('leaves the margin to a station cutoff unknown for a repeated arrival, and exact otherwise', () => {
    const nightStations = (arrival: string) =>
      compareNight(
        review({
          raceDate: '2026-10-25',
          planned: planned({
            stations: [
              plannedStation(1, 9000, hours(2, 20), { cutoff: { dayOffset: 0, time: '03:30' } }),
            ],
          }),
          stations: [entered(1, arrival)],
        }),
      ).stations[0];
    expect(nightStations('02:30')).toMatchObject({
      actualCutoffMarginSeconds: null,
      cutoffMarginUnknown: true,
    });
    expect(nightStations('03:15')).toMatchObject({
      actualCutoffMarginSeconds: hours(0, 15),
      cutoffMarginUnknown: false,
    });
  });

  it('leaves the margins unknown for a station cutoff inside the repeated hour', () => {
    const station = compareNight(
      review({
        raceDate: '2026-10-25',
        planned: planned({
          stations: [
            plannedStation(1, 9000, hours(2, 20), { cutoff: { dayOffset: 0, time: '02:45' } }),
          ],
        }),
        stations: [entered(1, '03:15')],
      }),
    ).stations[0];
    expect(station).toMatchObject({
      plannedCutoffMarginSeconds: null,
      actualCutoffMarginSeconds: null,
      cutoffMarginUnknown: true,
    });
  });

  it('keeps the uncertainty when the clocks change by 30 minutes, with a watch that fits one reading', () => {
    const lordHowe = review({
      raceDate: '2026-04-05',
      outcome: 'finished',
      startedAt: '01:00',
      finishedAt: { dayOffset: 0, time: '01:45' },
      activity: activity({ startedAt: '2026-04-04T14:00:00.000Z', durationSeconds: 2700 }),
    });
    const result = compare(
      lordHowe,
      [liveActivity({ startedAt: '2026-04-04T14:00:00.000Z', durationSeconds: 2700 })],
      'Australia/Lord_Howe',
    );
    expect(result.clockChange).toEqual({ startedAt: false, finishedAt: true });
    expect(result.elapsedSeconds).toBeNull();
    expect(result.watch).toMatchObject({ differenceSeconds: null, disagrees: null });
  });

  const nightPlan = (values: Record<string, unknown> = {}) =>
    planned({
      startTime: '01:30',
      finishCutoff: { dayOffset: 0, time: '03:00' },
      finish: range(hours(3, 15), 600),
      stations: [plannedStation(1, 9000, hours(3, 15))],
      ...values,
    });
  const nightReview = (values: Record<string, unknown> = {}) =>
    compare(review({ raceDate: '2026-10-25', planned: nightPlan(), ...values }));

  it('leaves the finish difference and the stretch from the start unknown when the actual finish is repeated', () => {
    const result = nightReview({
      outcome: 'finished',
      startedAt: '01:30',
      finishedAt: { dayOffset: 0, time: '02:30' },
    });
    expect(result.finish).toMatchObject({
      differenceSeconds: null,
      differenceUnknown: true,
      insidePlannedRange: null,
      insidePlannedRangeUnknown: true,
    });
    expect(result.points.map((point) => [point.name, point.behindSeconds])).toEqual([
      ['Start', 0],
      ['Finish', null],
    ]);
    expect(result.legs[0]).toMatchObject({ lostSeconds: null, lostUnknown: true });
  });

  it('leaves a station difference unknown when its actual arrival is repeated, and exact at 03:30', () => {
    const arrival = (time: string) => nightReview({ stations: [entered(1, time)] }).stations[0];
    expect(arrival('02:30')).toMatchObject({ differenceSeconds: null, differenceUnknown: true });
    expect(arrival('03:30')).toMatchObject({ differenceSeconds: 900, differenceUnknown: false });
  });

  it('leaves a difference unknown when the planned time is the repeated one', () => {
    const result = nightReview({
      planned: nightPlan({
        finish: range(hours(2, 30), 600),
        stations: [plannedStation(1, 9000, hours(2, 30))],
      }),
      outcome: 'finished',
      finishedAt: { dayOffset: 0, time: '03:30' },
      stations: [entered(1, '03:30')],
    });
    expect(result.stations[0]).toMatchObject({ differenceSeconds: null, differenceUnknown: true });
    expect(result.finish).toMatchObject({ differenceSeconds: null, differenceUnknown: true });
  });

  it('leaves the planned cutoff margins unknown when the latest planned arrival is repeated, and exact after it', () => {
    const margins = (arrival: number, cutoff: string) => {
      const result = nightReview({
        planned: nightPlan({
          finishCutoff: { dayOffset: 0, time: cutoff },
          finish: range(arrival, 0),
          stations: [
            plannedStation(1, 9000, arrival, {
              cutoff: { dayOffset: 0, time: cutoff },
              arrival: range(arrival, 0),
            }),
          ],
        }),
      });
      return [result.stations[0]!, result.finish];
    };
    for (const row of margins(hours(2, 30), '03:00')) {
      expect(row).toMatchObject({
        plannedCutoffMarginSeconds: null,
        plannedCutoffMarginUnknown: true,
      });
    }
    for (const row of margins(hours(3, 15), '04:00')) {
      expect(row).toMatchObject({
        plannedCutoffMarginSeconds: 2700,
        plannedCutoffMarginUnknown: false,
      });
    }
  });

  it('has no repeated hour on an ordinary day', () => {
    const result = compare(
      review({
        outcome: 'finished',
        startedAt: '02:30',
        finishedAt: { dayOffset: 0, time: '02:45' },
      }),
    );
    expect(result.clockChange).toEqual({ startedAt: false, finishedAt: false });
  });
});

describe('comparing the watch activity', () => {
  const finishedReview = (time: string, saved = activity()) =>
    review({ outcome: 'finished', finishedAt: { dayOffset: 0, time }, activity: saved });
  const disagreement = (time: string, saved = activity()) => {
    const value = finishedReview(time, saved);
    return compare(value, [liveActivity(saved)]).watch;
  };

  it('agrees when the activity ends 4 minutes from the entered finish, either side', () => {
    expect(disagreement('11:56')).toMatchObject({ differenceSeconds: 240, disagrees: false });
    expect(disagreement('12:04')).toMatchObject({ differenceSeconds: -240, disagrees: false });
  });

  it('disagrees at 6 minutes, either side, and shows when the activity ends in local time', () => {
    expect(disagreement('11:54')).toMatchObject({ differenceSeconds: 360, disagrees: true });
    expect(disagreement('12:06')).toMatchObject({ differenceSeconds: -360, disagrees: true });
    expect(disagreement('12:06').endSeconds).toBe(hours(12));
  });

  it('flags nothing while the finish is unknown, and nothing without a recorded duration', () => {
    const noFinish = review({ outcome: 'finished', activity: activity() });
    expect(compare(noFinish, [liveActivity()]).watch).toMatchObject({
      differenceSeconds: null,
      disagrees: null,
    });
    expect(disagreement('12:30', activity({ durationSeconds: null }))).toMatchObject({
      endSeconds: null,
      disagrees: null,
    });
  });

  it('says there is no activity when none was linked', () => {
    expect(compare(review()).activity).toBe('none');
  });

  it('keeps the review as linked when the activity is unchanged', () => {
    const result = compare(finishedReview('12:00'), [liveActivity()]);
    expect([result.activity, result.revisedFields]).toEqual(['linked', []]);
  });

  it('flags a source revised after a re-import, with the value before and after', () => {
    const result = compare(finishedReview('12:00'), [
      liveActivity({ durationSeconds: 5 * 3600 - 120 }),
    ]);
    expect(result.activity).toBe('revised');
    expect(result.revisedFields).toEqual([
      { field: 'durationSeconds', before: 18000, after: 17880 },
    ]);
  });

  it('keeps comparing with the saved activity until the owner adopts the re-import', () => {
    const reimported = liveActivity({ durationSeconds: 5 * 3600 + 1200 });
    const kept = compare(finishedReview('12:00'), [reimported]);
    expect(kept.activity).toBe('revised');
    expect(kept.watch).toMatchObject({
      endSeconds: hours(12),
      differenceSeconds: 0,
      disagrees: false,
    });
    const adopted = compare(
      finishedReview('12:00', activity({ durationSeconds: 5 * 3600 + 1200 })),
      [reimported],
    );
    expect(adopted.activity).toBe('linked');
    expect(adopted.watch).toMatchObject({ differenceSeconds: 1200, disagrees: true });
  });

  it('flags an activity that is gone from the race day', () => {
    expect(compare(finishedReview('12:00'), []).activity).toBe('removed');
    expect(
      compare(finishedReview('12:00'), [{ ...liveActivity(), id: stationId(9) }]).activity,
    ).toBe('removed');
  });
});
