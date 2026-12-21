import { describe, it, expect } from 'vitest';
import { periodSchema, workoutSchema } from '@athlete-panel/contracts';
import { planVolume } from '../../plugins/training/plan-volume';
import { weekTargets } from '../../plugins/training/phase-targets';
import { addDays, planWeekForDate } from '../../plugins/training/public/shared';
import { plansFixture } from '../fixtures/plans';

const { plans, workouts } = plansFixture();
const plan = plans[0]!;
const logged = (i: number, status: string, seconds: number | null) =>
  workoutSchema.parse({
    ...workouts[i],
    completion: {
      performedDate: '2030-10-28',
      status,
      source: 'manual',
      activityId: null,
      reason: 'Synthetic',
      durationSeconds: seconds,
    },
  });

describe('Season weekly volume', () => {
  it('attributes recorded time to performance date, with partial and missing logs distinct from skips', () => {
    const weeks = planVolume(
      plan,
      plans,
      [],
      [
        logged(0, 'completed', 2700),
        logged(1, 'partial', 600),
        logged(2, 'skipped', null),
        logged(4, 'completed', null),
      ],
    );
    expect(weeks[0]?.completed).toBe(2);
    expect(weeks[0]?.recorded).toBeUndefined();
    expect(weeks[1]?.recorded).toEqual({ seconds: 3300, missing: 1 });
    expect(weeks[1]?.planned.sessions).toBe(0);
  });
  it('keeps unscheduled day numbers and sparse weeks without projecting dates or times', () => {
    const w = workouts[0]!;
    const last = workoutSchema.parse({
      ...w,
      schedule: { kind: 'plan', planId: plan.id, day: 3660 },
    });
    const weeks = planVolume({ ...plan, startDate: null }, plans, [], [w, last]);
    expect(weeks[1]?.days).toHaveLength(7);
    expect(weeks[1]?.date).toBeNull();
    expect(weeks[1]?.planned.seconds).toBeNull();
    expect(weeks.at(-1)?.days.at(-1)).toMatchObject({ day: 3660, date: null, workouts: [last] });
  });
  it('limits the visible phase to the next start without truncating later prescribed sessions', () => {
    const range = { min: 3600, max: 7200 };
    const period = periodSchema.parse({
      name: 'Base',
      id: plan.id,
      role: 'build',
      revision: 1,
      startDate: plan.startDate,
      endDate: '2030-12-01',
      weeklyDurationSeconds: { firstWeek: range, lastWeek: range },
    });
    const next = { ...plans[1]!, startDate: '2030-10-28' };
    expect(planVolume(plan, [plan, next], [period], [])).toHaveLength(1);
    const weeks = planVolume(plan, [plan, next], [period], workouts);
    expect(weeks).toHaveLength(2);
    expect(weeks[0]!.phase).toBe(period);
    const later = weeks[1]!;
    expect(later.sessions.length).toBeGreaterThan(0);
    expect(later.phase).toBeUndefined();
    expect(weekTargets(later.phase ? [later.phase] : [], later.date!)).toBeNull();
  });
});

describe('Race links to training weeks', () => {
  it('links races throughout a taper’s final week and switches plans on the next start', () => {
    const taper = periodSchema.parse({
      name: 'Taper',
      id: plan.id,
      role: 'taper',
      revision: 1,
      startDate: '2030-10-28',
      endDate: '2030-11-02',
    });
    const data = { plans: [plan], periods: [taper], workouts: [] };
    expect(planWeekForDate(data, '2030-10-20')).toBeNull();
    expect(planWeekForDate(data, '2030-10-27')).toEqual({ plan, week: 1 });
    expect(planWeekForDate(data, '2030-11-03')).toEqual({ plan, week: 2 });
    expect(planWeekForDate(data, '2030-11-04')).toBeNull();
    const next = { ...plans[1]!, startDate: '2030-10-31' };
    data.plans.push(next);
    expect(planWeekForDate(data, '2030-10-30')).toEqual({ plan, week: 2 });
    expect(planWeekForDate(data, '2030-10-31')).toEqual({ plan: next, week: 1 });
  });

  it('limits links to the plan’s own written and recorded days and caps the final week', () => {
    const last = workoutSchema.parse({
      ...workouts[0],
      schedule: { kind: 'plan', planId: plan.id, day: 3660 },
    });
    const data = { plans: [plan], periods: [], workouts: [last] };
    expect(planWeekForDate(data, addDays(plan.startDate!, 3659))?.week).toBe(523);
    expect(planWeekForDate(data, addDays(plan.startDate!, 3660))).toBeNull();
    data.workouts = [logged(0, 'partial', 600)];
    expect(planWeekForDate(data, '2030-11-03')?.week).toBe(2);
    data.workouts = [logged(0, 'skipped', null)];
    expect(planWeekForDate(data, '2030-11-03')).toBeNull();
    data.workouts = [
      workoutSchema.parse({ ...last, schedule: { ...last.schedule, planId: plans[1]!.id } }),
    ];
    expect(planWeekForDate(data, '2030-11-03')).toBeNull();
  });
});
