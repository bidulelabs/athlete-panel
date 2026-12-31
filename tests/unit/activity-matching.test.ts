import { describe, expect, it } from 'vitest';
import {
  activitySchema,
  completionInputSchema,
  emptyWorkspace,
  planSchema,
  profileSchema,
  workoutSchema,
} from '@athlete-panel/contracts';
import {
  automaticActivityMatches,
  isLinkableWorkout,
  workoutLinkCandidates,
} from '../../plugins/training/activity-matching';
import { applyCommands } from '../../plugins/training/engine';

const id = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const date = '2026-10-24';
function fixture() {
  const state = emptyWorkspace();
  state.profile = profileSchema.parse({ id: 'owner', revision: 1, timezone: 'Europe/Paris' });
  state.workouts = [
    workoutSchema.parse({
      id: id(1),
      revision: 1,
      title: 'Run',
      sport: 'running',
      schedule: { kind: 'independent', date },
      durationSeconds: 3600,
    }),
  ];
  state.activities = [
    activitySchema.parse({
      id: id(2),
      revision: 1,
      provider: 'garmin',
      externalId: '555:2',
      title: 'Run',
      sport: 'running',
      sportSubgroup: 'trail_running',
      sportResolution: 'resolved',
      startedAt: '2026-10-23T23:30:00Z',
      localDate: date,
      dateSource: 'provider',
      durationSeconds: 3000,
      distanceMeters: 9000,
      elevationMeters: null,
      averageHeartRateBpm: null,
    }),
  ];
  return state;
}
const match = (state = fixture(), ids = [id(2)]) =>
  automaticActivityMatches(state, new Set(ids), date);

describe('automatic activity matching', () => {
  it('uses normalized local dates and allows a subtype for a general sport', () => {
    expect(match()).toEqual([
      { action: 'workout.link', id: id(1), activityId: id(2), expectedRevision: 1 },
    ]);
    expect(match(fixture(), [])).toEqual([]);
  });
  it('leaves an Apple-linked workout alone when an eligible Garmin activity arrives that day', () => {
    const state = fixture();
    const apple = {
      ...state.activities[0]!,
      id: id(3),
      provider: 'apple-health' as const,
      externalId: 'apple-health:3',
    };
    state.activities.push(apple);
    const linked = applyCommands(
      state,
      [
        {
          action: 'workout.link',
          id: id(1),
          expectedRevision: 1,
          activityId: apple.id,
        },
      ],
      { actor: 'owner' },
    ).state;
    expect(linked.workouts[0]?.completion?.source).toBe('apple-health');
    expect(match(linked, [id(2)])).toEqual([]);
  });
  it('requires unique candidates on both sides, including older ineligible activities', () => {
    const state = fixture();
    state.activities.push({ ...state.activities[0]!, id: id(3), externalId: '555:3' });
    expect(match(state)).toEqual([]);
    state.activities.pop();
    state.workouts.push({ ...state.workouts[0]!, id: id(4) });
    expect(match(state)).toEqual([]);
    state.workouts.reverse();
    expect(match(state)).toEqual([]);
  });
  it('never resolves overlapping general/specific candidates by greedy iteration', () => {
    const state = fixture();
    state.workouts.push({ ...state.workouts[0]!, id: id(3), sportSubgroup: 'trail_running' });
    state.activities.push({
      ...state.activities[0]!,
      id: id(4),
      externalId: '555:4',
      sportSubgroup: null,
    });
    expect(match(state, [id(2), id(4)])).toEqual([]);
  });
  it('lists the manual measurements a link would replace, with the elevation gain when there is one', () => {
    const state = fixture();
    const manualLog = (elevationGainMeters?: number) =>
      workoutSchema.parse({
        ...state.workouts[0],
        completion: {
          status: 'completed',
          source: 'manual',
          activityId: null,
          performedDate: date,
          durationSeconds: 1000,
          distanceMeters: 2000,
          ...(elevationGainMeters === undefined ? {} : { elevationGainMeters }),
        },
      });
    const candidateCompletion = (workout: ReturnType<typeof manualLog>) =>
      workoutLinkCandidates([workout], state.plans, state.activities[0]!)[0]!.completion;
    expect(candidateCompletion(manualLog(600))).toEqual({
      durationSeconds: 1000,
      distanceMeters: 2000,
      elevationGainMeters: 600,
    });
    expect(candidateCompletion(manualLog())?.elevationGainMeters).toBeUndefined();
  });
  it('uses performed date for manual logs and preserves partial status and annotations', () => {
    const state = fixture();
    state.workouts[0] = workoutSchema.parse({
      ...state.workouts[0],
      schedule: { kind: 'independent', date: '2026-10-23' },
      completion: {
        status: 'partial',
        source: 'manual',
        activityId: null,
        performedDate: date,
        durationSeconds: 1000,
        distanceMeters: 2000,
        rpe: 7,
        reason: 'Stopped early',
        notes: 'Keep this note',
      },
    });
    const result = applyCommands(state, match(state), { actor: 'owner', linkMethod: 'automatic' });
    expect(result.state.workouts[0]?.completion).toMatchObject({
      status: 'partial',
      source: 'garmin',
      linkMethod: 'automatic',
      durationSeconds: 3000,
      distanceMeters: 9000,
      rpe: 7,
      reason: 'Stopped early',
      notes: 'Keep this note',
    });
    const edited = applyCommands(
      result.state,
      [
        {
          action: 'workout.complete',
          id: id(1),
          expectedRevision: 2,
          values: {
            status: 'partial',
            performedDate: date,
            reason: 'Still partial',
            notes: 'Edited',
          },
        },
      ],
      { actor: 'owner' },
    );
    expect(edited.state.workouts[0]?.completion?.linkMethod).toBe('automatic');
  });
  it('preserves automatic provenance when an owner repeats the same link through the API command', () => {
    const linked = applyCommands(fixture(), match(), { actor: 'owner', linkMethod: 'automatic' });
    const workout = linked.state.workouts[0]!;
    const repeated = applyCommands(
      linked.state,
      [
        {
          action: 'workout.link',
          id: workout.id,
          expectedRevision: workout.revision,
          activityId: id(2),
        },
      ],
      { actor: 'owner' },
    );
    expect(repeated.state.workouts[0]?.completion?.linkMethod).toBe('automatic');
    expect(repeated.state.workouts[0]?.completion).toEqual(workout.completion);
  });
  it('does not substitute the scheduled day for a different performed date', () => {
    const state = fixture();
    state.workouts[0] = workoutSchema.parse({
      ...state.workouts[0],
      completion: {
        status: 'completed',
        source: 'manual',
        activityId: null,
        performedDate: '2026-10-23',
      },
    });
    // Manual selection remains available across dates; only automatic matching requires same day.
    expect(isLinkableWorkout(state.workouts[0], state.plans)).toBe(true);
    expect(match(state)).toEqual([]);
  });
  it.each([
    ['running', 'street_running', null],
    ['running', 'street_running', 'trail_running'],
    ['running', 'treadmill_running', 'trail_running'],
    ['fitness_equipment', 'strength_training', 'yoga'],
  ] as const)(
    'links a %s workout (%s) to a recording (%s) without reclassifying either',
    (sport, planned, recorded) => {
      const state = fixture();
      const workout = state.workouts[0]!;
      const activity = state.activities[0]!;
      Object.assign(workout, { sport, sportSubgroup: planned });
      Object.assign(activity, { sport, sportSubgroup: recorded });
      expect(match(state, [])).toEqual([]);
      expect(workoutLinkCandidates(state.workouts, state.plans, activity)).toMatchObject([
        { id: workout.id, sportSubgroup: planned },
      ]);
      const commands = match(state);
      expect(commands).toHaveLength(1);
      const linked = applyCommands(state, commands, {
        actor: 'owner',
        linkMethod: 'automatic',
      }).state;
      expect(linked.workouts[0]).toMatchObject({
        sportSubgroup: planned,
        completion: {
          activityId: activity.id,
          linkMethod: 'automatic',
          durationSeconds: activity.durationSeconds,
        },
      });
      expect(linked.activities[0]?.sportSubgroup).toBe(recorded);
    },
  );
  it('never prefers an exact subtype or duration over another same-sport candidate', () => {
    const state = fixture();
    state.workouts[0]!.sportSubgroup = 'street_running';
    const exact = {
      ...state.activities[0]!,
      id: id(3),
      externalId: '555:3',
      sportSubgroup: 'street_running',
      durationSeconds: 3600,
    };
    state.activities.push(exact);
    expect(match(state, [exact.id])).toEqual([]);
    state.activities.reverse();
    expect(match(state, [exact.id, id(2)])).toEqual([]);
    state.activities = [exact];
    state.workouts.push({ ...state.workouts[0]!, id: id(4), sportSubgroup: 'trail_running' });
    expect(match(state, [exact.id])).toEqual([]);
    state.workouts.reverse();
    expect(match(state, [exact.id])).toEqual([]);
    expect(workoutLinkCandidates(state.workouts, state.plans, exact)).toHaveLength(2);
  });
  it('excludes unresolved recordings from both manual and automatic links', () => {
    const state = fixture();
    state.workouts[0]!.sportSubgroup = 'trail_running';
    expect(match(state)).toHaveLength(1);
    state.activities[0]!.sportResolution = 'unresolved';
    expect(match(state)).toEqual([]);
    expect(workoutLinkCandidates(state.workouts, state.plans, state.activities[0]!)).toEqual([]);
  });
  it('excludes future, rest, skipped, unscheduled and already linked sessions', () => {
    const state = fixture();
    expect(automaticActivityMatches(state, new Set([id(2)]), '2026-10-23')).toEqual([]);
    state.workouts[0] = workoutSchema.parse({
      ...state.workouts[0],
      kind: 'rest',
      sport: null,
      durationSeconds: null,
    });
    expect(match(state)).toEqual([]);
    state.workouts[0] = workoutSchema.parse({
      ...fixture().workouts[0],
      completion: { status: 'skipped', source: 'manual', activityId: null, performedDate: date },
    });
    expect(match(state)).toEqual([]);
    state.plans = [planSchema.parse({ id: id(9), revision: 1, title: 'Unscheduled' })];
    state.workouts[0] = workoutSchema.parse({
      ...fixture().workouts[0],
      schedule: { kind: 'plan', planId: id(9), day: 1 },
    });
    expect(match(state)).toEqual([]);
    const linked = applyCommands(fixture(), match(), { actor: 'owner' }).state;
    expect(match(linked)).toEqual([]);
  });
  it('does not accept client-supplied linking provenance', () => {
    expect(
      completionInputSchema.safeParse({
        status: 'completed',
        performedDate: date,
        linkMethod: 'automatic',
      }).success,
    ).toBe(false);
  });
});
