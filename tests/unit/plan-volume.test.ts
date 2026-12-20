import { describe, it, expect } from 'vitest';
import { periodSchema, workoutSchema } from '@athlete-panel/contracts';
import { planVolume } from '../../plugins/training/plan-volume';
import { plansFixture } from '../fixtures/plans';

describe('Season weekly volume', () => {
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
    const period = periodSchema.parse({
      name: 'Base',
      id: plan.id,
      role: 'build',
      revision: 1,
      startDate: plan.startDate,
      endDate: '2030-12-01',
    });
    const next = { ...plans[1]!, startDate: '2030-10-28' };
    expect(planVolume(plan, [plan, next], [period], [])).toHaveLength(1);
    expect(planVolume(plan, [plan, next], [period], workouts)).toHaveLength(2);
  });
});
