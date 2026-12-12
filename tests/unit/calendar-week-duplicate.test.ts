import { expect, it } from 'vitest';
import {
  emptyWorkspace,
  planSchema,
  workoutSchema,
  type CommandInput,
  type WorkspaceState,
} from '@athlete-panel/contracts';
import { weekContaining, weekDuplicateCommands } from '../../plugins/calendar/week-duplicate';
import { applyCommands } from '../../plugins/training/engine';
import { effectiveDate } from '../../plugins/training/public/shared';
import { calendarId } from '../fixtures/calendar';

const sourceStart = '2026-03-23';
const nextWeek = '2026-03-30';
const plan = planSchema.parse({
  id: calendarId(1),
  revision: 1,
  title: 'Spring',
  startDate: '2026-03-25',
});
const workout = (number: number, values: Record<string, unknown>) =>
  workoutSchema.parse({
    id: calendarId(number),
    revision: number,
    title: `Session ${number}`,
    sport: 'running',
    ...values,
  });
const week = () => {
  const data = emptyWorkspace();
  data.plans = [plan];
  data.workouts = [
    workout(10, { title: 'Monday run', schedule: { kind: 'independent', date: '2026-03-23' } }),
    workout(11, {
      title: 'Rest',
      kind: 'rest',
      sport: null,
      schedule: { kind: 'independent', date: '2026-03-24' },
    }),
    workout(12, { title: 'Plan day one', schedule: { kind: 'plan', planId: plan.id, day: 1 } }),
    workout(13, {
      title: 'Plan day five',
      order: 2,
      schedule: { kind: 'plan', planId: plan.id, day: 5 },
    }),
    workout(14, { title: 'Next week run', schedule: { kind: 'independent', date: nextWeek } }),
  ];
  return data;
};
const placed = (data: WorkspaceState, commands: CommandInput[]) => {
  const after = applyCommands(data, commands, { actor: 'owner' }).state;
  return after.workouts.filter((item) => !data.workouts.some((old) => old.id === item.id));
};

it('copies every workout of the week to the matching day of the target week', () => {
  const data = week();
  const { commands, notPlaced } = weekDuplicateCommands(data, sourceStart, nextWeek);
  expect(notPlaced).toEqual([]);
  expect(commands).toHaveLength(4);
  const copies = placed(data, commands);
  expect(copies.map((copy) => [copy.title, effectiveDate(copy, data.plans)])).toEqual([
    ['Monday run', '2026-03-30'],
    ['Rest', '2026-03-31'],
    ['Plan day one', '2026-04-01'],
    ['Plan day five', '2026-04-05'],
  ]);
});

it('keeps a plan workout in its plan and an independent one independent', () => {
  const data = week();
  const copies = placed(data, weekDuplicateCommands(data, sourceStart, nextWeek).commands);
  expect(copies.map((copy) => copy.schedule)).toEqual([
    { kind: 'independent', date: '2026-03-30' },
    { kind: 'independent', date: '2026-03-31' },
    { kind: 'plan', planId: plan.id, day: 8 },
    { kind: 'plan', planId: plan.id, day: 12 },
  ]);
  expect(copies[1]).toMatchObject({ kind: 'rest', sport: null });
});

it('leaves the workouts of the target week alone and adds the copies after them', () => {
  const data = week();
  const { commands } = weekDuplicateCommands(data, sourceStart, nextWeek);
  expect(commands.every((command) => command.action === 'workout.duplicate')).toBe(true);
  const after = applyCommands(data, commands, { actor: 'owner' }).state;
  const monday = after.workouts.filter((item) => effectiveDate(item, after.plans) === nextWeek);
  expect(monday.map((item) => item.title)).toEqual(['Next week run', 'Monday run']);
  expect(after.workouts.find((item) => item.id === calendarId(14))).toMatchObject({ revision: 14 });
});

it('copies a completed workout as a planned one, without its completion', () => {
  const data = week();
  data.workouts[0] = workout(10, {
    title: 'Monday run',
    schedule: { kind: 'independent', date: '2026-03-23' },
    completion: {
      status: 'completed',
      performedDate: '2026-03-23',
      source: 'manual',
      activityId: null,
      durationSeconds: 1800,
    },
  });
  const [copy] = placed(data, weekDuplicateCommands(data, sourceStart, nextWeek).commands);
  expect(copy).toMatchObject({ title: 'Monday run', completion: null });
});

it('lists a plan workout that would land before the plan starts as not placed', () => {
  const data = week();
  const { commands, notPlaced } = weekDuplicateCommands(data, '2026-03-30', sourceStart);
  expect(commands.map((command) => ('id' in command ? command.id : null))).toEqual([
    calendarId(14),
  ]);
  expect(notPlaced).toEqual([]);
  const earlier = weekDuplicateCommands(data, sourceStart, '2026-03-16');
  expect(earlier.commands).toHaveLength(2);
  expect(earlier.notPlaced).toEqual([
    {
      id: calendarId(12),
      title: 'Plan day one',
      date: '2026-03-25',
      reason: 'This plan starts on 2026-03-25.',
    },
    {
      id: calendarId(13),
      title: 'Plan day five',
      date: '2026-03-29',
      reason: 'This plan starts on 2026-03-25.',
    },
  ]);
});

it('returns nothing for a week without workouts', () => {
  expect(weekDuplicateCommands(week(), '2026-05-04', '2026-05-11')).toEqual({
    commands: [],
    notPlaced: [],
  });
});

it('finds the week holding a date, cut on Monday or on Sunday', () => {
  expect(weekContaining('2026-03-26', 1)).toEqual({ start: '2026-03-23', end: '2026-03-29' });
  expect(weekContaining('2026-03-26', 0)).toEqual({ start: '2026-03-22', end: '2026-03-28' });
});

it('finds no week for a date outside the dates the calendar supports', () => {
  for (const weekStartsOn of [0, 1] as const) {
    expect(weekContaining('9999-12-11', weekStartsOn)).not.toBeNull();
    expect(weekContaining('9999-12-12', weekStartsOn)).toBeNull();
    expect(weekContaining('9999-12-31', weekStartsOn)).toBeNull();
    expect(weekContaining('0001-01-07', weekStartsOn)).not.toBeNull();
    expect(weekContaining('0001-01-06', weekStartsOn)).toBeNull();
    expect(weekContaining('275760-01-01', weekStartsOn)).toBeNull();
    expect(weekContaining('', weekStartsOn)).toBeNull();
  }
});
