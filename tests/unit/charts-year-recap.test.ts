import { describe, expect, it } from 'vitest';
import type { WorkspaceState } from '@athlete-panel/contracts';
import { chartsYearRecap } from '../../plugins/charts/year-recap';
import {
  recapActivity,
  recapLinkedWorkout,
  recapManualWorkout,
  recapRace,
  recapRaceReview,
  recapWorkspace,
} from '../fixtures/year-recap';

const recapOf = (parts: Partial<WorkspaceState>, year = 2026, lastDay = '2026-12-11') =>
  chartsYearRecap(recapWorkspace(parts), { year, lastDay });
const dailyMinutes = (...minutes: (number | null)[]) =>
  minutes.map((value, index) =>
    recapActivity(index + 1, {
      date: `2026-03-${String(index + 1).padStart(2, '0')}`,
      minutes: value,
    }),
  );

describe('totals', () => {
  const activities = [
    recapActivity(1, { date: '2026-01-05', minutes: 60, kilometers: 10, climbMeters: 200 }),
    recapActivity(2, {
      date: '2026-01-05',
      minutes: 90,
      sport: 'cycling',
      kilometers: 40,
      climbMeters: 600,
    }),
    recapActivity(3, { date: '2026-03-10', minutes: 30 }),
    recapActivity(4, { date: '2026-04-01', minutes: 60, kilometers: 10, climbMeters: 100 }),
    recapActivity(5, { date: '2026-12-20', minutes: 600, kilometers: 99, climbMeters: 9999 }),
    recapActivity(6, { date: '2025-12-30', minutes: 600, kilometers: 99, climbMeters: 9999 }),
  ];
  const workouts = [
    recapManualWorkout(10, { date: '2026-03-11', minutes: 45 }),
    recapLinkedWorkout(11, 4, '2026-04-01'),
  ];

  it('adds up the sessions of the year up to the last day, a linked workout once', () => {
    expect(recapOf({ activities, workouts }).totals).toEqual({
      sessions: 5,
      activeDays: 4,
      durationSeconds: 3600 + 5400 + 1800 + 2700 + 3600,
      distanceMeters: 60000,
      elevationMeters: 900,
    });
  });

  it('counts two activities on one day as two activities and one active day', () => {
    const { totals } = recapOf({
      activities: [
        recapActivity(1, { date: '2026-05-04', minutes: 30 }),
        recapActivity(2, { date: '2026-05-04', minutes: 45, sport: 'cycling' }),
      ],
    });
    expect(totals).toMatchObject({ sessions: 2, activeDays: 1, durationSeconds: 4500 });
  });

  it('leaves a measure unknown when no session has it, and adds up the known ones otherwise', () => {
    const { totals } = recapOf({ activities: dailyMinutes(30, null) });
    expect(totals).toEqual({
      sessions: 2,
      activeDays: 2,
      durationSeconds: 1800,
      distanceMeters: null,
      elevationMeters: null,
    });
    expect(recapOf({ activities: dailyMinutes(null) }).totals.durationSeconds).toBeNull();
  });

  it('is empty for a year without sessions', () => {
    const recap = recapOf({});
    expect(recap.totals).toEqual({
      sessions: 0,
      activeDays: 0,
      durationSeconds: null,
      distanceMeters: null,
      elevationMeters: null,
    });
    expect(recap).toMatchObject({
      previousYearTotals: null,
      sports: [],
      days: [],
      races: [],
      highlights: {
        longestRun: null,
        longestOuting: null,
        biggestClimb: null,
        recordWeek: null,
        longestStreak: null,
      },
    });
  });
});

describe('the same period of the previous year', () => {
  it('is absent when the previous year has no session in that period', () => {
    const activities = [
      recapActivity(1, { date: '2026-02-01', minutes: 60 }),
      recapActivity(2, { date: '2025-12-12', minutes: 60 }),
    ];
    expect(recapOf({ activities }).previousYearTotals).toBeNull();
  });

  it('counts the previous year up to the same day only', () => {
    const activities = [
      recapActivity(1, { date: '2025-01-01', minutes: 60 }),
      recapActivity(2, { date: '2025-12-11', minutes: 30, kilometers: 5 }),
      recapActivity(3, { date: '2025-12-12', minutes: 600 }),
      recapActivity(4, { date: '2024-12-31', minutes: 600 }),
    ];
    expect(recapOf({ activities }).previousYearTotals).toMatchObject({
      sessions: 2,
      durationSeconds: 5400,
      distanceMeters: 5000,
    });
  });

  it('stops at 28 February when the last day is 29 February', () => {
    const activities = [
      recapActivity(1, { date: '2027-02-28', minutes: 60 }),
      recapActivity(2, { date: '2027-03-01', minutes: 60 }),
    ];
    expect(recapOf({ activities }, 2028, '2028-02-29').previousYearTotals?.sessions).toBe(1);
  });
});

describe('days of the heatmap', () => {
  const levelsOf = (...minutes: (number | null)[]) =>
    recapOf({ activities: dailyMinutes(...minutes) }).days.map((day) => day.level);

  it('splits the days with training into four levels by quarters', () => {
    expect(levelsOf(10, 20, 30, 40, 50, 60, 70, 80)).toEqual([1, 1, 2, 2, 3, 3, 4, 4]);
  });

  it('gives the lowest level to equal days, to a single day and to a day without duration', () => {
    expect(levelsOf(60, 60, 60)).toEqual([1, 1, 1]);
    expect(levelsOf(45)).toEqual([1]);
    expect(levelsOf(null, 10, 20, 30, 40)).toEqual([1, 1, 2, 3, 4]);
  });

  it('adds the sessions of one day before choosing its level', () => {
    const activities = [
      recapActivity(1, { date: '2026-03-01', minutes: 30 }),
      recapActivity(2, { date: '2026-03-01', minutes: 30 }),
      recapActivity(3, { date: '2026-03-02', minutes: 45 }),
      recapActivity(4, { date: '2026-03-03', minutes: 15 }),
      recapActivity(5, { date: '2026-03-04', minutes: 20 }),
    ];
    expect(
      recapOf({ activities }).days.map(({ durationSeconds, level }) => [durationSeconds, level]),
    ).toEqual([
      [3600, 4],
      [2700, 3],
      [900, 1],
      [1200, 2],
    ]);
  });

  it('lists the days in date order', () => {
    const activities = [
      recapActivity(1, { date: '2026-05-01', minutes: 30 }),
      recapActivity(2, { date: '2026-02-01', minutes: 30 }),
    ];
    expect(recapOf({ activities }).days.map((day) => day.date)).toEqual([
      '2026-02-01',
      '2026-05-01',
    ]);
  });
});

describe('highlights', () => {
  it('picks the longest run among runs only, the earliest on a tie', () => {
    const activities = [
      recapActivity(1, { date: '2026-01-10', minutes: 60, kilometers: 12, title: 'Hill loop' }),
      recapActivity(2, { date: '2026-03-01', minutes: 120, kilometers: 21.1, title: 'Half' }),
      recapActivity(3, { date: '2026-04-01', minutes: 120, kilometers: 21.1, title: 'Half again' }),
      recapActivity(4, { date: '2026-05-01', minutes: 240, sport: 'cycling', kilometers: 90 }),
    ];
    expect(recapOf({ activities }).highlights.longestRun).toEqual({
      date: '2026-03-01',
      title: 'Half',
      distanceMeters: 21100,
      durationSeconds: 7200,
    });
  });

  it('has no longest run without a run that has a distance', () => {
    const activities = [
      recapActivity(1, { date: '2026-01-10', minutes: 60 }),
      recapActivity(2, { date: '2026-05-01', minutes: 240, sport: 'cycling', kilometers: 90 }),
    ];
    expect(recapOf({ activities }).highlights.longestRun).toBeNull();
  });

  it('picks the longest outing and the biggest climb across sports', () => {
    const activities = [
      recapActivity(1, { date: '2026-01-10', minutes: 60, climbMeters: 2300, title: 'Climb' }),
      recapActivity(2, { date: '2026-05-01', minutes: 430, sport: 'cycling', title: 'Long ride' }),
    ];
    const workouts = [recapManualWorkout(3, { date: '2026-06-01', minutes: 500 })];
    const { highlights } = recapOf({ activities, workouts });
    expect(highlights.longestOuting).toMatchObject({
      date: '2026-06-01',
      sport: 'fitness_equipment',
      durationSeconds: 30000,
    });
    expect(highlights.biggestClimb).toEqual({
      date: '2026-01-10',
      title: 'Climb',
      elevationMeters: 2300,
    });
  });

  it('counts the elevation gain of a manual session in the totals and the biggest climb', () => {
    const activities = [
      recapActivity(1, { date: '2026-01-10', minutes: 60, climbMeters: 300, title: 'Climb' }),
    ];
    const workouts = [recapManualWorkout(2, { date: '2026-02-01', minutes: 90, climbMeters: 800 })];
    const { totals, highlights } = recapOf({ activities, workouts });
    expect(totals.elevationMeters).toBe(1100);
    expect(highlights.biggestClimb).toEqual({
      date: '2026-02-01',
      title: 'Synthetic logged session',
      elevationMeters: 800,
    });
  });

  it('adds up a week from Monday to Sunday for the record week', () => {
    const activities = [
      recapActivity(1, { date: '2026-03-02', minutes: 60 }),
      recapActivity(2, { date: '2026-03-04', minutes: 60 }),
      recapActivity(3, { date: '2026-03-08', minutes: 60 }),
      recapActivity(4, { date: '2026-03-09', minutes: 100 }),
    ];
    expect(recapOf({ activities }).highlights.recordWeek).toEqual({
      weekStart: '2026-03-02',
      durationSeconds: 10800,
      sessions: 3,
    });
  });

  it('finds the longest run of days with a session, across a month end', () => {
    const dates = ['2026-01-30', '2026-01-31', '2026-02-01', '2026-02-10', '2026-02-11'];
    const activities = dates.map((date, index) => recapActivity(index + 1, { date, minutes: 30 }));
    expect(recapOf({ activities }).highlights.longestStreak).toEqual({
      days: 3,
      firstDay: '2026-01-30',
      lastDay: '2026-02-01',
    });
  });

  it('has no streak when no two days follow each other, and keeps the earliest of equal streaks', () => {
    const apart = ['2026-02-01', '2026-02-03'].map((date, index) =>
      recapActivity(index + 1, { date, minutes: 30 }),
    );
    expect(recapOf({ activities: apart }).highlights.longestStreak).toBeNull();
    const equal = ['2026-02-01', '2026-02-02', '2026-02-10', '2026-02-11'].map((date, index) =>
      recapActivity(index + 1, { date, minutes: 30 }),
    );
    expect(recapOf({ activities: equal }).highlights.longestStreak).toEqual({
      days: 2,
      firstDay: '2026-02-01',
      lastDay: '2026-02-02',
    });
  });
});

describe('sports', () => {
  it('lists the sports by hours, with a manual session under its own sport and the unknown ones as other', () => {
    const activities = [
      recapActivity(1, { date: '2026-01-01', minutes: 60, kilometers: 10, climbMeters: 100 }),
      recapActivity(2, { date: '2026-01-02', minutes: 30, kilometers: 5 }),
      recapActivity(3, { date: '2026-01-03', minutes: 200, sport: 'cycling', kilometers: 80 }),
      recapActivity(4, {
        date: '2026-01-04',
        minutes: 20,
        sport: 'paragliding',
        sportResolution: 'unresolved',
      }),
    ];
    const workouts = [recapManualWorkout(10, { date: '2026-01-05', minutes: 45 })];
    expect(recapOf({ activities, workouts }).sports).toEqual([
      {
        sport: 'cycling',
        sessions: 1,
        durationSeconds: 12000,
        distanceMeters: 80000,
        elevationMeters: null,
      },
      {
        sport: 'running',
        sessions: 2,
        durationSeconds: 5400,
        distanceMeters: 15000,
        elevationMeters: 100,
      },
      {
        sport: 'fitness_equipment',
        sessions: 1,
        durationSeconds: 2700,
        distanceMeters: null,
        elevationMeters: null,
      },
      {
        sport: 'other',
        sessions: 1,
        durationSeconds: 1200,
        distanceMeters: null,
        elevationMeters: null,
      },
    ]);
  });
});

describe('races', () => {
  const events = [
    recapRace(100, '2026-05-03', 'Valley Half'),
    recapRace(101, '2026-08-29', 'Alpine Trail'),
    recapRace(102, '2026-12-20', 'Winter 10 km'),
    recapRace(103, '2025-12-31', 'Last year race'),
    recapRace(104, '2026-02-01', 'Spring 10 km'),
  ];
  const raceReviews = [
    recapRaceReview(200, 100, '2026-05-03', 'finished', {
      seconds: 5920,
      kilometers: 21.1,
      climbMeters: 340,
    }),
    recapRaceReview(201, 101, '2026-08-29', 'missedCutoff', {
      seconds: 9000,
      kilometers: 30,
      climbMeters: 1500,
    }),
  ];

  it('prefers official seconds with or without a recording and leaves activity totals alone', () => {
    const recap = recapOf({
      events,
      raceReviews: [
        { ...raceReviews[0]!, officialSeconds: 5893 },
        { ...recapRaceReview(202, 101, '2026-08-29', 'finished', null), officialSeconds: 93787 },
      ],
    });
    expect(recap.races.map((race) => race.result)).toEqual([
      null,
      { official: true, durationSeconds: 5893, distanceMeters: 21100, elevationMeters: 340 },
      { official: true, durationSeconds: 93787, distanceMeters: null, elevationMeters: null },
    ]);
    expect(recap.totals.sessions).toBe(0);
  });

  it('lists the races of the year up to the last day, with the result of a finished review', () => {
    expect(recapOf({ events, raceReviews }).races).toEqual([
      { id: events[4]!.id, date: '2026-02-01', title: 'Spring 10 km', result: null },
      {
        id: events[0]!.id,
        date: '2026-05-03',
        title: 'Valley Half',
        result: { durationSeconds: 5920, distanceMeters: 21100, elevationMeters: 340 },
      },
      { id: events[1]!.id, date: '2026-08-29', title: 'Alpine Trail', result: null },
    ]);
  });
});
