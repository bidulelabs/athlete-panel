import { describe, expect, it } from 'vitest';
import {
  activitySchema,
  emptyWorkspace,
  workoutSchema,
  type WorkspaceState,
} from '@athlete-panel/contracts';
import { logCompleteness, logSentence } from '../../plugins/activity-records/log-completeness';
import { calendarId } from '../fixtures/calendar';

const range = { startDate: '2030-01-01', endDate: '2030-01-10' };
const today = '2030-01-10';

const workout = (index: number, date: string, completion?: Record<string, unknown>) =>
  workoutSchema.parse({
    id: calendarId(100 + index),
    revision: 1,
    title: `Synthetic session ${index}`,
    sport: 'running',
    schedule: { kind: 'independent', date },
    durationSeconds: 3600,
    distanceMeters: 10000,
    ...(completion ? { completion } : {}),
  });

const manualCompletion = (date: string, status = 'completed') => ({
  source: 'manual',
  activityId: null,
  status,
  performedDate: date,
  durationSeconds: status === 'skipped' ? null : 3600,
  distanceMeters: null,
  ...(status === 'partial' ? { reason: 'Short on time' } : {}),
});

const activity = (index: number, date: string) =>
  activitySchema.parse({
    id: calendarId(200 + index),
    revision: 1,
    provider: 'garmin',
    externalId: `synthetic-log-${index}`,
    title: `Synthetic import ${index}`,
    sport: 'running',
    sportSubgroup: 'street_running',
    sportResolution: 'resolved',
    startedAt: `${date}T09:00:00Z`,
    localDate: date,
    dateSource: 'provider',
    durationSeconds: 3600,
    distanceMeters: 10000,
    elevationMeters: null,
    averageHeartRateBpm: null,
  });

const sentenceFor = (state: WorkspaceState) => logSentence(logCompleteness(state, range, today));

function stateWith(parts: Partial<Pick<WorkspaceState, 'workouts' | 'activities'>>) {
  return { ...emptyWorkspace(), ...parts };
}

describe('log completeness sentence', () => {
  it('says nothing was planned or recorded for an empty period', () => {
    expect(sentenceFor(stateWith({}))).toEqual({
      whole: 'Nothing planned or recorded in this period.',
    });
  });

  it('says everything is logged when planned sessions have a completion and imports are linked', () => {
    const linked = workout(1, '2030-01-05', {
      source: 'garmin',
      activityId: calendarId(201),
      status: 'completed',
      performedDate: '2030-01-05',
    });
    const state = stateWith({
      workouts: [
        workout(2, '2030-01-06', manualCompletion('2030-01-06')),
        workout(3, '2030-01-07', manualCompletion('2030-01-07', 'skipped')),
        workout(4, '2030-01-10'),
        linked,
      ],
      activities: [activity(1, '2030-01-05')],
    });
    expect(sentenceFor(state)).toEqual({ whole: 'Everything planned is logged.' });
  });

  it('counts only past planned sessions with no completion', () => {
    const state = stateWith({
      workouts: [
        workout(1, '2030-01-03'),
        workout(2, '2030-01-04'),
        workout(3, '2030-01-10'),
        workout(4, '2029-12-20'),
      ],
    });
    expect(sentenceFor(state)).toEqual({
      missing: '2 planned sessions have nothing recorded',
      unlinked: undefined,
    });
  });

  it('uses the singular for one missing planned session', () => {
    expect(sentenceFor(stateWith({ workouts: [workout(1, '2030-01-03')] })).missing).toBe(
      '1 planned session has nothing recorded',
    );
  });

  it('counts imports that no workout links to, and only those in the period', () => {
    const state = stateWith({
      activities: [activity(1, '2030-01-03'), activity(2, '2030-01-04'), activity(3, '2029-12-20')],
    });
    expect(sentenceFor(state)).toEqual({
      missing: undefined,
      unlinked: '2 imported sessions are not linked',
    });
    expect(sentenceFor(stateWith({ activities: [activity(1, '2030-01-03')] })).unlinked).toBe(
      '1 imported session is not linked',
    );
  });

  it('reports both parts', () => {
    const state = stateWith({
      workouts: [workout(1, '2030-01-03')],
      activities: [activity(1, '2030-01-04')],
    });
    expect(sentenceFor(state)).toEqual({
      missing: '1 planned session has nothing recorded',
      unlinked: '1 imported session is not linked',
    });
  });

  it('lists planned sessions with nothing recorded from the oldest', () => {
    const state = stateWith({ workouts: [workout(2, '2030-01-06'), workout(1, '2030-01-03')] });
    expect(
      logCompleteness(state, range, today).plannedWithNothingRecorded.map(({ title }) => title),
    ).toEqual(['Synthetic session 1', 'Synthetic session 2']);
  });
});

describe('manual sessions in the period', () => {
  it('lists completed and partial manual sessions but not skipped ones or ones outside the period', () => {
    const state = stateWith({
      workouts: [
        workout(1, '2030-01-03', manualCompletion('2030-01-03')),
        workout(2, '2030-01-04', manualCompletion('2030-01-04', 'partial')),
        workout(3, '2030-01-05', manualCompletion('2030-01-05', 'skipped')),
        workout(4, '2029-12-20', manualCompletion('2029-12-20')),
      ],
    });
    expect(
      logCompleteness(state, range, today)
        .manualSessions.map(({ title }) => title)
        .sort(),
    ).toEqual(['Synthetic session 1', 'Synthetic session 2']);
  });

  it('warns when a manual session shares its day and sport with an unlinked import', () => {
    const manual = workout(1, '2030-01-03', manualCompletion('2030-01-03'));
    expect(
      logCompleteness(
        stateWith({ workouts: [manual], activities: [activity(1, '2030-01-03')] }),
        range,
        today,
      ).manualMayMatchImport,
    ).toBe(true);
    expect(
      logCompleteness(
        stateWith({ workouts: [manual], activities: [activity(1, '2030-01-04')] }),
        range,
        today,
      ).manualMayMatchImport,
    ).toBe(false);
  });
});
