import { expect, it } from 'vitest';
import { emptyWorkspace, planSchema, workoutSchema } from '@athlete-panel/contracts';
import {
  scheduledWorkouts,
  scheduleOnDate,
  workoutMoveCommands,
} from '../../plugins/calendar/workout-move';
import { applyCommands } from '../../plugins/training/engine';
import { addDays, weeklySummary } from '../../plugins/training/public/shared';
import { calendarId } from '../fixtures/calendar';

const start = '2026-03-25';
const destination = '2026-03-30';
function scenario() {
  const data = emptyWorkspace();
  const plan = planSchema.parse({
    id: calendarId(1),
    revision: 3,
    title: 'Spring',
    startDate: start,
  });
  data.plans = [plan];
  const run = workoutSchema.parse({
    id: calendarId(2),
    revision: 5,
    title: 'Steady run',
    sport: 'running',
    durationSeconds: 1800,
    schedule: { kind: 'plan', planId: plan.id, day: 1 },
  });
  const ride = workoutSchema.parse({
    id: calendarId(3),
    revision: 3,
    title: 'Easy ride',
    sport: 'cycling',
    durationSeconds: 3600,
    schedule: { kind: 'independent', date: destination },
  });
  const rest = workoutSchema.parse({
    id: calendarId(4),
    revision: 2,
    title: 'Rest',
    kind: 'rest',
    sport: null,
    order: 2,
    schedule: { kind: 'plan', planId: plan.id, day: 6 },
  });
  data.workouts = [run, ride, rest];
  return { data, run, ride, rest };
}

it('inserts across a DST and week boundary using the original plan and pickup revisions', () => {
  const { data, run, ride, rest } = scenario();
  const commands = workoutMoveCommands(data, run, {
    date: destination,
    anchorId: rest.id,
    edge: 'before',
  });
  expect(commands).toEqual([
    {
      action: 'workout.update',
      id: run.id,
      expectedRevision: 5,
      values: { schedule: { ...run.schedule, day: 6 } },
    },
    {
      action: 'workout.reorder',
      date: destination,
      workouts: [
        { id: ride.id, expectedRevision: 3 },
        { id: run.id, expectedRevision: 5 },
        { id: rest.id, expectedRevision: 2 },
      ],
    },
  ]);
  const { state } = applyCommands(data, commands, { actor: 'owner' });
  expect(scheduledWorkouts(state, destination).map((item) => item.id)).toEqual([
    ride.id,
    run.id,
    rest.id,
  ]);
  expect(weeklySummary(state, '2026-03-23').planned.durationSeconds.value).toBe(0);
  expect(weeklySummary(state, destination).planned.durationSeconds.value).toBe(5400);
  expect(scheduleOnDate(ride, data.plans, start)).toEqual({ kind: 'independent', date: start });
});

it('supports both plan-day limits and rejects drops outside them', () => {
  const { data, run } = scenario();
  expect(scheduleOnDate(run, data.plans, start)).toEqual(run.schedule);
  expect(scheduleOnDate(run, data.plans, addDays(start, 3659))).toEqual({
    ...run.schedule,
    day: 3660,
  });
  for (const date of [addDays(start, -1), addDays(start, 3660)]) {
    expect(typeof scheduleOnDate(run, data.plans, date)).toBe('string');
    expect(workoutMoveCommands(data, run, { date, anchorId: null, edge: 'after' })).toEqual([]);
  }
});

it('reorders within or into a day with a completed workout and preserves its recorded result', () => {
  const { data, run, ride, rest } = scenario();
  const completed = workoutSchema.parse({
    ...ride,
    completion: {
      source: 'manual',
      activityId: null,
      status: 'completed',
      performedDate: destination,
      durationSeconds: 3300,
    },
  });
  data.workouts = [run, completed, rest];
  const beforeRide = { date: destination, anchorId: ride.id, edge: 'before' } as const;
  for (const [moving, expectedOrder] of [
    [run, [run.id, ride.id, rest.id]],
    [rest, [rest.id, ride.id]],
  ] as const) {
    const commands = workoutMoveCommands(data, moving, beforeRide);
    const moved = applyCommands(data, commands, { actor: 'owner' }).state;
    expect(scheduledWorkouts(moved, destination).map(({ id }) => id)).toEqual(expectedOrder);
    expect(moved.workouts.find(({ id }) => id === ride.id)?.completion).toEqual(
      completed.completion,
    );
  }
  expect(
    workoutMoveCommands(data, completed, { date: start, anchorId: run.id, edge: 'after' }),
  ).toEqual([]);
});

it('reorders on either side, appends to an empty day, and skips unchanged slots', () => {
  const { data, ride, rest } = scenario();
  const afterRest = { date: destination, anchorId: rest.id, edge: 'after' } as const;
  const beforeRide = { date: destination, anchorId: ride.id, edge: 'before' } as const;
  const reordered = workoutMoveCommands(data, ride, afterRest);
  expect(reordered).toHaveLength(1);
  expect(workoutMoveCommands(data, rest, beforeRide)).toEqual(reordered);
  expect(workoutMoveCommands(data, ride, beforeRide)).toEqual([]);
  expect(workoutMoveCommands(data, rest, { ...beforeRide, edge: 'after' })).toEqual([]);
  expect(workoutMoveCommands(data, rest, { ...afterRest, anchorId: null })).toEqual([]);
  const emptyDay = workoutMoveCommands(data, ride, {
    date: '2026-03-31',
    anchorId: null,
    edge: 'after',
  });
  expect(emptyDay[1]).toMatchObject({
    action: 'workout.reorder',
    workouts: [{ id: ride.id, expectedRevision: ride.revision }],
  });
});

it('rejects a concurrent insertion into the destination without moving the source', () => {
  const { data, run, ride } = scenario();
  const commands = workoutMoveCommands(data, run, {
    date: destination,
    anchorId: ride.id,
    edge: 'after',
  });
  const { state } = applyCommands(
    data,
    [
      {
        action: 'workout.create',
        values: {
          id: calendarId(5),
          title: 'Another run',
          sport: 'running',
          schedule: ride.schedule,
          order: 3,
        },
      },
    ],
    { actor: 'owner' },
  );
  expect(() => applyCommands(state, commands, { actor: 'owner' })).toThrow(/every workout/);
  expect(scheduledWorkouts(state, start)).toEqual([run]);
});
