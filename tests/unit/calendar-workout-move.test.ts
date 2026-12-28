import { expect, it } from 'vitest';
import {
  activitySchema,
  emptyWorkspace,
  planSchema,
  workoutSchema,
  type CommandInput,
  type Workout,
} from '@athlete-panel/contracts';
import {
  linkActivityCommands,
  scheduledWorkouts,
  scheduleOnDate,
  workoutMoveCommands,
} from '../../plugins/calendar/workout-move';
import { applyCommands } from '../../plugins/training/engine';
import { addDays, effectiveDate, weeklySummary } from '../../plugins/training/public/shared';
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

function runActivity() {
  return activitySchema.parse({
    id: calendarId(9),
    revision: 1,
    provider: 'garmin',
    externalId: '555:9',
    title: 'Morning run',
    sport: 'running',
    sportResolution: 'resolved',
    startedAt: '2026-03-24T07:00:00Z',
    localDate: '2026-03-24',
    dateSource: 'provider',
    durationSeconds: 1700,
    distanceMeters: 5000,
    elevationMeters: null,
    averageHeartRateBpm: null,
  });
}

function uncheckedLinkCommand(workout: Workout, activityId: string): CommandInput {
  return { action: 'workout.link', id: workout.id, expectedRevision: workout.revision, activityId };
}

it('links a dropped activity to a planned workout of the same sport on another day', () => {
  const { data, run } = scenario();
  const activity = runActivity();
  data.activities = [activity];
  const commands = linkActivityCommands(data, run, activity, false);
  expect(commands).toEqual([uncheckedLinkCommand(run, activity.id)]);
  const linked = applyCommands(data, commands as CommandInput[], { actor: 'owner' }).state;
  const completed = linked.workouts.find((item) => item.id === run.id)!;
  expect(completed.completion).toMatchObject({
    activityId: activity.id,
    linkMethod: 'manual',
    performedDate: '2026-03-24',
  });
  // The planned day is kept, so the pair keeps its one card there.
  expect(effectiveDate(completed, linked.plans)).toBe(start);
});

it('moves the workout onto the recorded day when it is dropped on the activity', () => {
  const { data, run, ride, rest } = scenario();
  const laterDay = '2026-03-27';
  const activity = { ...runActivity(), localDate: laterDay, startedAt: '2026-03-27T07:00:00Z' };
  data.activities = [activitySchema.parse(activity)];
  const sameDayRun = workoutSchema.parse({
    ...run,
    id: calendarId(12),
    revision: 2,
    title: 'Neighbour run',
    schedule: { kind: 'independent', date: laterDay },
  });
  data.workouts = [run, ride, rest, sameDayRun];
  const commands = linkActivityCommands(data, run, data.activities[0], true);
  expect(commands).toEqual([
    {
      action: 'workout.update',
      id: run.id,
      expectedRevision: run.revision,
      values: { schedule: { ...run.schedule, day: 3 } },
    },
    {
      action: 'workout.reorder',
      date: laterDay,
      workouts: [
        { id: sameDayRun.id, expectedRevision: sameDayRun.revision },
        { id: run.id, expectedRevision: run.revision },
      ],
    },
    uncheckedLinkCommand(run, data.activities[0].id),
  ]);
  const saved = applyCommands(data, commands as CommandInput[], { actor: 'owner' }).state;
  const moved = saved.workouts.find((item) => item.id === run.id)!;
  expect(effectiveDate(moved, saved.plans)).toBe(laterDay);
  expect(moved.completion).toMatchObject({
    activityId: data.activities[0].id,
    performedDate: laterDay,
  });
  expect(scheduledWorkouts(saved, laterDay).map((item) => item.id)).toEqual([
    sameDayRun.id,
    run.id,
  ]);
  expect(scheduledWorkouts(saved, start)).toEqual([]);
});

it('links without a move on the recorded day itself and refuses a day the plan cannot take', () => {
  const { data, run } = scenario();
  const sameDay = activitySchema.parse({
    ...runActivity(),
    id: calendarId(13),
    externalId: '555:13',
    localDate: start,
    startedAt: '2026-03-25T07:00:00Z',
  });
  const beforePlan = activitySchema.parse(runActivity());
  data.activities = [sameDay, beforePlan];
  expect(linkActivityCommands(data, run, sameDay, true)).toEqual([
    uncheckedLinkCommand(run, sameDay.id),
  ]);
  expect(linkActivityCommands(data, run, beforePlan, true)).toBe(`This plan starts on ${start}.`);
  expect(linkActivityCommands(data, run, beforePlan, false)).toEqual([
    uncheckedLinkCommand(run, beforePlan.id),
  ]);
});

it.each([
  ['a different sport', ({ ride }: ReturnType<typeof scenario>) => ride],
  ['a rest day', ({ rest }: ReturnType<typeof scenario>) => rest],
  [
    'a skipped workout',
    ({ run }: ReturnType<typeof scenario>) =>
      workoutSchema.parse({
        ...run,
        completion: {
          status: 'skipped',
          source: 'manual',
          activityId: null,
          performedDate: start,
        },
      }),
  ],
])('refuses a drop on %s with the same reason as the server', (_, pick) => {
  const fixture = scenario();
  const activity = runActivity();
  fixture.data.activities = [activity];
  const workout = pick(fixture) as Workout;
  fixture.data.workouts = fixture.data.workouts.map((item) =>
    item.id === workout.id ? workout : item,
  );
  const refusal = linkActivityCommands(fixture.data, workout, activity, false);
  expect(typeof refusal).toBe('string');
  expect(() =>
    applyCommands(fixture.data, [uncheckedLinkCommand(workout, activity.id)], { actor: 'owner' }),
  ).toThrow(refusal as string);
});

function linkedRunScenario() {
  const { data, run } = scenario();
  const activity = runActivity();
  const other = { ...activity, id: calendarId(10), externalId: '555:10' };
  data.activities = [activity, other];
  const linked = applyCommands(data, [uncheckedLinkCommand(run, activity.id)], {
    actor: 'owner',
  }).state;
  return { linked, run, activity, other };
}

it('refuses a drop on a workout that already has an activity', () => {
  const { linked, run, other } = linkedRunScenario();
  const linkedRun = linked.workouts.find((item) => item.id === run.id)!;
  const refusal = linkActivityCommands(linked, linkedRun, other, false);
  expect(refusal).toBe('Unlink the current activity before linking another.');
  expect(() =>
    applyCommands(linked, [uncheckedLinkCommand(linkedRun, other.id)], { actor: 'owner' }),
  ).toThrow(refusal as string);
});

it('lets the server refuse an activity already linked to another workout', () => {
  const { linked, run, activity } = linkedRunScenario();
  const secondRun = workoutSchema.parse({ ...run, id: calendarId(11), revision: 1 });
  linked.workouts.push(secondRun);
  expect(linkActivityCommands(linked, secondRun, activity, false)).toEqual([
    uncheckedLinkCommand(secondRun, activity.id),
  ]);
  expect(() =>
    applyCommands(linked, [uncheckedLinkCommand(secondRun, activity.id)], { actor: 'owner' }),
  ).toThrow('This activity is already linked to another workout.');
});
