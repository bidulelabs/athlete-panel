import { randomUUID } from 'node:crypto';
import { it, expect } from 'vitest';
import {
  limitersSchema,
  raceFeedbackCommandSchema,
  raceReviewSchema,
  emptyRaceReviewFields,
  workoutSchema,
  raceLinkSchema,
} from '@athlete-panel/contracts';
import {
  countLimitations,
  sameReportedAnswer,
  factorOptions,
  linkedRaceReport,
  linkedWorkoutReport,
} from '../../plugins/training/public/shared';
import { raceResultDiff } from '../../plugins/agent-bridge/proposal-race-result';
import { applyCommands } from '../../plugins/training/public/server';
import { emptyWorkspace } from '@athlete-panel/contracts';

it('counts athletes’ answers separately from missing reports and rejects invalid combinations', () => {
  expect(
    countLimitations([undefined, null, 'none', 'unknown', ['legs', 'heat'], ['heat']]),
  ).toEqual({
    eligible: 6,
    missing: 2,
    none: 1,
    unknown: 1,
    factors: { legs: 1, heat: 2 },
  });
  for (const invalid of [[], ['legs', 'legs'], ['none', 'heat'], ['unknown'], ['weather'], ''])
    expect(limitersSchema.safeParse(invalid).success).toBe(false);
  for (const values of [
    {},
    { limiters: 'heat' },
    { limiterNote: 'a'.repeat(301) },
    { outcome: 'finished' },
    { injuryId: randomUUID() },
  ])
    expect(
      raceFeedbackCommandSchema.safeParse({
        action: 'raceFeedback.patch',
        raceId: randomUUID(),
        values,
      }).success,
    ).toBe(false);
  expect(factorOptions('cycling')).toContain('equipment');
  expect(factorOptions('running')).toContain('surface');
  expect(factorOptions('swimming')).not.toContain('surface');
});

it('compares reported factors as choices while keeping absent, explicit and zero answers distinct', () => {
  expect(sameReportedAnswer(['heat', 'legs'], ['legs', 'heat'])).toBe(true);
  expect(sameReportedAnswer(['heat', 'legs'], ['heat'])).toBe(false);
  expect(sameReportedAnswer(['heat', 'legs'], ['heat', 'surface'])).toBe(false);
  expect(sameReportedAnswer(undefined, null)).toBe(true);
  expect(sameReportedAnswer('unknown', 'none')).toBe(false);
  expect(sameReportedAnswer(null, 'none')).toBe(false);
  expect(sameReportedAnswer(null, 0)).toBe(false);
});

const date = '2024-02-01',
  activityId = randomUUID(),
  eventId = randomUUID();
const workout = workoutSchema.parse({
  id: randomUUID(),
  revision: 1,
  sport: 'running',
  title: 'Threshold',
  schedule: { kind: 'independent', date },
  completion: {
    source: 'garmin',
    activityId,
    status: 'completed',
    performedDate: date,
    durationSeconds: 2880,
    distanceMeters: 9200,
    feedback: { limiters: ['legs', 'heat'], feeling: 'hard', limiterNote: 'Private lap' },
  },
});
const review = raceReviewSchema.parse({
  ...emptyRaceReviewFields,
  id: randomUUID(),
  eventId,
  revision: 1,
  timezone: 'UTC',
  raceDate: date,
  planned: null,
  limiters: 'unknown',
  limiterNote: 'Private race',
  activity: {
    id: activityId,
    startedAt: date + 'T08:00:00Z',
    durationSeconds: 2880,
    distanceMeters: 9200,
    elevationGainMeters: 82,
    averageHeartRate: null,
  },
});
it('resolves only a current, unambiguous linked reference without copying private notes', () => {
  const events = [{ id: eventId, date }];
  expect(linkedRaceReport(workout, [review], [], events)).toEqual({
    source: 'raceReview',
    id: review.id,
    date,
    revision: 1,
    limiters: 'unknown',
  });
  expect(linkedWorkoutReport([workout], date, undefined, activityId)).toEqual({
    source: 'workout',
    id: workout.id,
    date,
    revision: 1,
    limiters: ['legs', 'heat'],
  });
  expect(linkedWorkoutReport([workout, workout], date, undefined, activityId)).toBeUndefined();
  expect(linkedWorkoutReport([workout], '2024-02-02', undefined, activityId)).toBeUndefined();
  for (const other of [null, randomUUID()]) {
    const link = raceLinkSchema.parse({
      id: randomUUID(),
      revision: 2,
      eventId,
      date,
      title: 'Hill run',
      activityId: other,
      activityRevision: other ? 1 : null,
      provider: other ? 'garmin' : null,
      recording: null,
      route: null,
    });
    expect(linkedRaceReport(workout, [review], [link], events)).toBeUndefined();
    expect(linkedWorkoutReport([workout], date, link, activityId)).toBeUndefined();
  }
  expect(
    raceResultDiff(
      { ...review, limiters: ['heat', 'legs'] },
      { ...review, limiters: ['legs', 'heat'] },
    ).answers,
  ).toEqual([]);
  expect(raceResultDiff(review, { ...review, limiters: 'none' })).toMatchObject({
    answers: ['limiters'],
    fields: [],
    confirmation: 'I confirm these are my reported answers.',
  });
});
it('patches just the supplied fields on a linked completion and retains measured facts and private text', () => {
  const state = {
    ...emptyWorkspace(),
    workouts: [workout],
    activities: [
      {
        id: activityId,
        revision: 1,
        provider: 'garmin' as const,
        localDate: date,
        durationSeconds: 2880,
        distanceMeters: 9200,
        startedAt: date + 'T08:00:00Z',
        sport: 'running',
        title: 'Threshold',
        externalId: 'synthetic',
        dateSource: 'provider' as const,
        elevationMeters: 82,
        averageHeartRateBpm: null,
        provenance: { sourceAccountId: 'synthetic', source: 'activities' },
      },
    ],
  };
  const result = applyCommands(
    state,
    [
      {
        action: 'workout.complete',
        id: workout.id,
        expectedRevision: 1,
        values: { status: 'completed', performedDate: date, feedback: { limiters: 'none' } },
      },
    ],
    { actor: 'agent' },
  );
  expect(result.state.workouts[0]!.completion).toEqual({
    ...workout.completion,
    feedback: { ...workout.completion!.feedback, limiters: 'none' },
  });
  expect(result.state.activities).toEqual(state.activities);
  expect(workout.completion!.feedback!.limiters).toEqual(['legs', 'heat']);
});
