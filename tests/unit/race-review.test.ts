import { describe, expect, it } from 'vitest';
import {
  racePlanSchema,
  raceReviewSchema,
  type CourseEstimate,
  type CourseSection,
  type NutritionProduct,
  type RacePlan,
} from '@athlete-panel/contracts';
import { adjustedEstimate, stationArrivals } from '../../plugins/race-analysis/race-day';
import {
  activityImportFailedOn,
  freezePlan,
  watchClocks,
  writtenForEarlierCourse,
} from '../../plugins/race-analysis/race-review';

const courseId = '00000000-0000-4000-8000-0000000000a3';
const gelId = '00000000-0000-4000-8000-0000000000a4';
const drinkId = '00000000-0000-4000-8000-0000000000a5';
const now = new Date('2026-08-30T08:00:00.000Z');
const sections: CourseSection[] = [0, 1, 2].map((index) => ({
  id: `00000000-0000-4000-8000-00000000030${index}`,
  index,
  fromMeters: index * 5000,
  toMeters: (index + 1) * 5000,
  ascentMeters: 300,
  descentMeters: 0,
}));
const estimate = {
  seconds: 6000,
  lowSeconds: 4800,
  highSeconds: 7200,
  sectionSeconds: [1000, 2000, 3000],
} as CourseEstimate;
const product = (id: string, name: string, fluidMillilitres: number | null): NutritionProduct => ({
  id,
  name,
  kind: 'gel',
  carbohydrateGrams: 25,
  fluidMillilitres,
  sodiumMilligrams: null,
  caffeineMilligrams: null,
  source: 'label',
  tolerance: 'comfortable',
});
const products = [product(gelId, 'Synthetic gel', null), product(drinkId, 'Synthetic drink', 500)];
const station = (number: number, distanceMeters: number, values: Record<string, unknown> = {}) => ({
  id: `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`,
  name: `Synthetic station ${number}`,
  distanceMeters,
  cutoff: null,
  stopSeconds: 300,
  water: true,
  food: '',
  dropBag: [],
  action: '',
  source: '',
  verified: false,
  ...values,
});
const racePlan = (values: Record<string, unknown> = {}): RacePlan =>
  racePlanSchema.parse({
    id: '00000000-0000-4000-8000-0000000000a1',
    revision: 4,
    eventId: '00000000-0000-4000-8000-0000000000a2',
    target: 'Finish comfortably',
    briefing: '',
    pacing: [],
    assumptions: [],
    openQuestions: [],
    writtenFor: { courseId, target: 'Finish comfortably' },
    startTime: '07:00',
    finishCutoff: { dayOffset: 1, time: '00:30' },
    stations: [
      station(1, 2500, { cutoff: { dayOffset: 0, time: '08:00' } }),
      station(2, 10000, { stopSeconds: 600 }),
      station(3, 20000),
    ],
    nutrition: {
      targets: {
        carbohydrateGramsPerHour: null,
        fluidMillilitresPerHour: null,
        sodiumMilligramsPerHour: null,
      },
      schedule: [
        { productId: gelId, servings: 1, everyMinutes: 30 },
        { productId: drinkId, servings: 2, everyMinutes: 60 },
      ],
      cues: [],
      daysBefore: '',
      breakfast: '',
      recovery: '',
    },
    ...values,
  });
const freeze = (plan: RacePlan, withEstimate: CourseEstimate | null = estimate) =>
  freezePlan(plan, withEstimate, sections, products, now, courseId);

describe('freezing a race plan', () => {
  it('copies the times Race day shows for the same plan, with effort and weather', () => {
    const plan = racePlan({ effortPercent: 10, weatherPercent: 5 });
    const raceDay = stationArrivals(adjustedEstimate(estimate, plan), sections, plan);
    const planned = freeze(plan);
    expect(planned.finish).toEqual(raceDay.finish.timeOfDay);
    expect(planned.stations.map((row) => row.arrival)).toEqual(
      raceDay.stations.map((row) => row.timeOfDay),
    );
    expect(planned.estimate!.seconds).toBeCloseTo(6000 * 1.1 * 1.05);
    expect(planned).toMatchObject({
      frozenAt: '2026-08-30T08:00:00.000Z',
      planRevision: 4,
      courseId,
      startTime: '07:00',
      effortPercent: 10,
      weatherPercent: 5,
    });
  });

  it('keeps each station as planned and flags the one beyond the course', () => {
    const planned = freeze(racePlan());
    expect(
      planned.stations.map(({ name, beyondCourse, stopSeconds }) => [
        name,
        beyondCourse,
        stopSeconds,
      ]),
    ).toEqual([
      ['Synthetic station 1', false, 300],
      ['Synthetic station 2', false, 600],
      ['Synthetic station 3', true, 300],
    ]);
    expect(planned.stations[2]!.arrival).toBeNull();
    expect(planned.stations[0]!.cutoff).toEqual({ dayOffset: 0, time: '08:00' });
    expect(planned.finishCutoff).toEqual({ dayOffset: 1, time: '00:30' });
  });

  it('has no times without an estimate, and no servings either', () => {
    const planned = freeze(racePlan(), null);
    expect(planned.estimate).toBeNull();
    expect(planned.finish).toBeNull();
    expect(planned.stations.every((row) => row.arrival === null)).toBe(true);
    expect(planned.fueling.map((line) => line.plannedServings)).toEqual([null, null]);
  });

  it('has no arrival times without a start time', () => {
    const planned = freeze(racePlan({ startTime: null }));
    expect(planned.finish).toBeNull();
    expect(planned.estimate).not.toBeNull();
  });

  it('writes one fueling line per product with its own id and the planned servings', () => {
    const planned = freeze(racePlan());
    expect(planned.fueling).toMatchObject([
      { productName: 'Synthetic gel', carbohydrateGrams: 25, plannedServings: 3 },
      { productName: 'Synthetic drink', fluidMillilitres: 500, plannedServings: 2 },
    ]);
    expect(new Set(planned.fueling.map((line) => line.id)).size).toBe(2);
  });

  it('produces a copy the review contract accepts', () => {
    const review = {
      id: crypto.randomUUID(),
      revision: 1,
      eventId: '00000000-0000-4000-8000-0000000000a2',
      raceDate: '2026-08-29',
      timezone: 'Europe/Paris',
      planned: freeze(racePlan()),
      activity: null,
      outcome: null,
      outcomeStationId: null,
      startedAt: null,
      finishedAt: null,
      stations: [],
      fueling: [],
      explanation: '',
      lessons: [],
    };
    expect(() => raceReviewSchema.parse(review)).not.toThrow();
  });

  it('refuses a plan written for an earlier course, and accepts the current one', () => {
    const earlier = racePlan({
      writtenFor: {
        courseId: '00000000-0000-4000-8000-0000000000b1',
        target: 'Finish comfortably',
      },
    });
    expect(writtenForEarlierCourse(earlier, courseId)).toBe(true);
    expect(() => freeze(earlier)).toThrow('Written for an earlier course');
    expect(writtenForEarlierCourse(racePlan(), courseId)).toBe(false);
    expect(() => freeze(racePlan())).not.toThrow();
  });

  it('refuses a plan written for a course when the race has no course any more', () => {
    expect(() => freezePlan(racePlan(), null, [], products, now, null)).toThrow(
      'Written for an earlier course',
    );
    const withoutCourse = racePlan({
      writtenFor: { courseId: null, target: 'Finish comfortably' },
    });
    expect(freezePlan(withoutCourse, null, [], products, now, null).stations).toHaveLength(3);
  });
});

describe('failed Garmin import windows', () => {
  const window = (stream: string, from: string, to: string) => ({ stream, from, to });
  it('count only when an activities window covers the race day, ends included', () => {
    expect([
      activityImportFailedOn([window('activities', '2026-08-29', '2026-08-31')], '2026-08-30'),
      activityImportFailedOn([window('activities', '2026-08-30', '2026-08-30')], '2026-08-30'),
      activityImportFailedOn([window('activities', '2026-08-31', '2026-09-02')], '2026-08-30'),
      activityImportFailedOn([window('activities', '2026-08-01', '2026-08-29')], '2026-08-30'),
      activityImportFailedOn([window('sleep', '2026-08-29', '2026-08-31')], '2026-08-30'),
      activityImportFailedOn([], '2026-08-30'),
    ]).toEqual([true, true, false, false, false, false]);
  });
});

describe('watch times of a race', () => {
  const clocks = (startedAt: string, durationSeconds: number | null) =>
    watchClocks({ startedAt, durationSeconds }, '2026-08-30', 'Europe/Paris');
  it('are the start and finish clocks of the race timezone', () => {
    expect(clocks('2026-08-30T06:01:00.000Z', 11520)).toEqual({
      startedAt: '08:01',
      finishedAt: { dayOffset: 0, time: '11:13' },
    });
  });
  it('count a finish after midnight as the next day', () => {
    expect(clocks('2026-08-30T20:00:00.000Z', 36000)).toEqual({
      startedAt: '22:00',
      finishedAt: { dayOffset: 1, time: '08:00' },
    });
  });
  it('leave the finish empty when it is more than six days after the race day', () => {
    expect(clocks('2026-08-30T06:00:00.000Z', 7 * 86400).finishedAt).toBeNull();
  });
  it('leave the finish empty when the activity has no duration', () => {
    expect(clocks('2026-08-30T06:00:00.000Z', null)).toEqual({
      startedAt: '08:00',
      finishedAt: null,
    });
  });
  it('read midnight as 00:00', () => {
    expect(clocks('2026-08-29T22:00:00.000Z', 3600).startedAt).toBe('00:00');
  });
});
