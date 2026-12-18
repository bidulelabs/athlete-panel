import { describe, expect, it } from 'vitest';
import {
  activitySchema,
  emptyWorkspace,
  type CommandInput,
  type WorkspaceState,
} from '@athlete-panel/contracts';
import { automaticActivityMatches } from '../../plugins/training/activity-matching';
import { applyCommands } from '../../plugins/training/engine';
import { markCompletedCommand } from '../../plugins/training/mark-completed';

const id = (number: number) => `00000000-0000-4000-8000-${number.toString().padStart(12, '0')}`;
const today = '2026-10-24';

function workspace(): WorkspaceState {
  return applyCommands(
    emptyWorkspace(),
    [
      { action: 'plan.create', values: { id: id(1), title: 'Build', startDate: '2026-10-19' } },
      {
        action: 'workout.create',
        values: {
          id: id(2),
          title: 'Hill run',
          sport: 'running',
          schedule: { kind: 'independent', date: '2026-10-22' },
          durationSeconds: 3000,
          distanceMeters: 9000,
          plannedElevationGainMeters: 400,
        },
      },
      {
        action: 'workout.create',
        values: {
          id: id(3),
          title: 'Gym',
          sport: 'fitness_equipment',
          sportSubgroup: 'strength_training',
          schedule: { kind: 'plan', planId: id(1), day: 6 },
          durationSeconds: 3600,
        },
      },
      {
        action: 'workout.create',
        values: {
          id: id(4),
          title: 'Day off',
          kind: 'rest',
          sport: null,
          schedule: { kind: 'independent', date: '2026-10-23' },
        },
      },
      {
        action: 'workout.create',
        values: {
          id: id(5),
          title: 'Tomorrow run',
          sport: 'running',
          schedule: { kind: 'independent', date: '2026-10-25' },
          durationSeconds: 1800,
        },
      },
    ],
    { actor: 'owner' },
  ).state;
}
const workoutTitled = (state: WorkspaceState, title: string) =>
  state.workouts.find((workout) => workout.title === title)!;
const commandFor = (state: WorkspaceState, title: string) =>
  markCompletedCommand(workoutTitled(state, title), state.plans, today);

describe('mark completed command', () => {
  it('records the planned duration, distance and elevation gain of a run on its planned day', () => {
    const state = workspace();
    const command = commandFor(state, 'Hill run');
    expect(command).toEqual({
      action: 'workout.complete',
      id: id(2),
      expectedRevision: 1,
      values: {
        status: 'completed',
        performedDate: '2026-10-22',
        durationSeconds: 3000,
        distanceMeters: 9000,
        elevationGainMeters: 400,
      },
    });
    const completion = applyCommands(state, [command as CommandInput], { actor: 'owner' }).state
      .workouts[0]!.completion;
    expect(completion).toMatchObject({
      status: 'completed',
      source: 'manual',
      activityId: null,
      performedDate: '2026-10-22',
      durationSeconds: 3000,
      distanceMeters: 9000,
      elevationGainMeters: 400,
    });
  });
  it('dates a strength session of a plan on the plan day and leaves the distance unknown', () => {
    const state = workspace();
    const command = commandFor(state, 'Gym');
    expect(command).toMatchObject({
      values: {
        status: 'completed',
        performedDate: '2026-10-24',
        durationSeconds: 3600,
        distanceMeters: null,
      },
    });
    expect(command).not.toHaveProperty('values.elevationGainMeters');
  });
  it('offers nothing for a rest day, a future day, a plan without a start date or a recorded workout', () => {
    const state = workspace();
    expect(commandFor(state, 'Day off')).toBeNull();
    expect(commandFor(state, 'Tomorrow run')).toBeNull();
    const unscheduled = { ...state, plans: [{ ...state.plans[0]!, startDate: null }] };
    expect(commandFor(unscheduled, 'Gym')).toBeNull();
    const command = commandFor(state, 'Hill run') as CommandInput;
    const recorded = applyCommands(state, [command], { actor: 'owner' }).state;
    expect(commandFor(recorded, 'Hill run')).toBeNull();
  });
  it('is offered on the day itself and not the day before', () => {
    const state = workspace();
    const tomorrowRun = workoutTitled(state, 'Tomorrow run');
    expect(markCompletedCommand(tomorrowRun, state.plans, '2026-10-25')).not.toBeNull();
    expect(markCompletedCommand(tomorrowRun, state.plans, '2026-10-24')).toBeNull();
  });
  it('keeps the marked workout open to the Garmin run of that day, which then replaces the planned values', () => {
    const state = workspace();
    const marked = applyCommands(state, [commandFor(state, 'Hill run') as CommandInput], {
      actor: 'owner',
    }).state;
    const garmin = activitySchema.parse({
      id: id(20),
      revision: 1,
      provider: 'garmin',
      externalId: '555:20',
      title: 'Hill run',
      sport: 'running',
      sportResolution: 'resolved',
      startedAt: '2026-10-22T06:00:00Z',
      localDate: '2026-10-22',
      dateSource: 'provider',
      durationSeconds: 3100,
      distanceMeters: 9300,
      elevationMeters: 380,
      averageHeartRateBpm: null,
    });
    const withGarmin = { ...marked, activities: [garmin] };
    const links = automaticActivityMatches(withGarmin, new Set([garmin.id]), today);
    expect(links).toEqual([
      { action: 'workout.link', id: id(2), activityId: garmin.id, expectedRevision: 2 },
    ]);
    const linked = applyCommands(withGarmin, links, { actor: 'owner' }).state.workouts[0]!;
    expect(linked.completion).toMatchObject({
      source: 'garmin',
      activityId: garmin.id,
      durationSeconds: 3100,
      distanceMeters: 9300,
    });
  });
});
