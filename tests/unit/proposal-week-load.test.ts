import { describe, expect, it } from 'vitest';
import {
  emptyWorkspace,
  planSchema,
  workoutSchema,
  type ProposalDetails,
  type Plan,
  type Workout,
  type WorkspaceState,
} from '@athlete-panel/contracts';
import { plannedLoadOfProposal } from '../../plugins/agent-bridge/proposal-week-load';

const weekOfNov2 = '2026-11-02';
const weekOfNov9 = '2026-11-09';
const weekOfNov16 = '2026-11-16';
const weekOfNov23 = '2026-11-23';
const workoutId = (id: number) => `00000000-0000-4000-8000-${String(id).padStart(12, '0')}`;
const workout = (
  id: number,
  values: Partial<Pick<Workout, 'sport' | 'durationSeconds' | 'distanceMeters' | 'schedule'>>,
) =>
  workoutSchema.parse({
    id: workoutId(id),
    revision: 1,
    title: `Synthetic workout ${id}`,
    sport: 'running',
    schedule: { kind: 'independent', date: '2026-11-03' },
    ...values,
  });
const onDate = (date: string) => ({ kind: 'independent' as const, date });
type ProposalChange = ProposalDetails['changes'][number];
const afterProposal = (state: WorkspaceState, changes: ProposalChange[]): WorkspaceState => {
  const workouts = new Map(state.workouts.map((record) => [record.id, record]));
  const plans = new Map(state.plans.map((record) => [record.id, record]));
  for (const change of changes) {
    if (change.entity === 'workout') {
      if (change.after) workouts.set(change.id, change.after);
      else workouts.delete(change.id);
    }
    if (change.entity === 'plan') {
      if (change.after) plans.set(change.id, change.after);
      else plans.delete(change.id);
    }
  }
  return { ...state, workouts: [...workouts.values()], plans: [...plans.values()] };
};
const plannedLoadOf = (state: WorkspaceState, changes: ProposalChange[], weekStartsOn: 0 | 1 = 1) =>
  plannedLoadOfProposal(state, afterProposal(state, changes), changes, weekStartsOn);
const weekLoadOf = (state: WorkspaceState, changes: ProposalChange[]) => {
  const { weeks } = plannedLoadOf(state, changes);
  return (weekStart: string) => weeks.find((week) => week.weekStart === weekStart)!;
};
const independentDate = (record: Workout | null) =>
  record?.schedule.kind === 'independent' ? record.schedule.date : null;
const workoutChange = (before: Workout | null, after: Workout | null): ProposalChange => ({
  entity: 'workout',
  id: (before ?? after)!.id,
  before,
  after,
  beforeEffectiveDate: independentDate(before),
  afterEffectiveDate: independentDate(after),
});

const tuesdayRun = workout(1, {
  durationSeconds: 3600,
  distanceMeters: 10000,
  schedule: onDate('2026-11-03'),
});
const thursdayRide = workout(2, {
  sport: 'cycling',
  durationSeconds: 7200,
  distanceMeters: 50000,
  schedule: onDate('2026-11-05'),
});
const nextWeekRun = workout(3, {
  durationSeconds: 3600,
  distanceMeters: 8000,
  schedule: onDate('2026-11-10'),
});
const data = () => ({
  ...emptyWorkspace(),
  workouts: [tuesdayRun, thursdayRide, nextWeekRun],
});

describe('planned weekly load of a proposal', () => {
  it('keeps moved sessions, partial days, unknown durations and days off distinct', () => {
    const unknown = workout(4, { durationSeconds: null });
    const moved = { ...tuesdayRun, schedule: onDate('2026-11-04') };
    const rest = { ...thursdayRide, id: workoutId(5), kind: 'rest' as const };
    const saved = { ...data(), workouts: [...data().workouts, unknown, rest] };
    const { dailyDurationSeconds: days } = weekLoadOf(saved, [workoutChange(tuesdayRun, moved)])(
      weekOfNov2,
    );
    expect(days).toHaveLength(7);
    expect(days?.[0]?.now).toEqual({ value: 0, knownCount: 0, missingCount: 0 });
    expect(days?.[1]).toEqual({
      date: '2026-11-03',
      now: { value: 3600, knownCount: 1, missingCount: 1 },
      afterProposal: { value: null, knownCount: 0, missingCount: 1 },
    });
    expect(days?.[2]?.afterProposal.value).toBe(3600);
    expect(days?.[3]?.now.value).toBe(7200);
    expect(days?.[3]?.afterProposal.value).toBe(7200);
  });

  it('shows a week the proposal changes before and after', () => {
    const longerRun = workout(1, {
      durationSeconds: 5400,
      distanceMeters: 15000,
      schedule: onDate('2026-11-03'),
    });
    const load = weekLoadOf(data(), [workoutChange(tuesdayRun, longerRun)])(weekOfNov2);
    expect(load.now.durationSeconds.value).toBe(10800);
    expect(load.afterProposal.durationSeconds.value).toBe(12600);
    expect(load.now.distanceMeters.running.value).toBe(10000);
    expect(load.afterProposal.distanceMeters.running.value).toBe(15000);
    expect(load.afterProposal.distanceMeters.cycling.value).toBe(50000);
  });

  it('keeps a touched week equal before and after when the edit changes no load, and skips untouched weeks', () => {
    const renamedRun = { ...tuesdayRun, title: 'Synthetic renamed run' };
    const projection = plannedLoadOf(data(), [workoutChange(tuesdayRun, renamedRun)]);
    expect(projection.weeks.map((week) => week.weekStart)).toEqual([weekOfNov2]);
    expect(projection.weeks[0]!.afterProposal).toEqual(projection.weeks[0]!.now);
    expect(projection.weeks[0]!.now.durationSeconds.value).toBe(10800);
  });

  it('only gains in a week that had no workout', () => {
    const newRun = workout(4, {
      durationSeconds: 2700,
      distanceMeters: 7000,
      schedule: onDate('2026-11-24'),
    });
    const load = weekLoadOf(data(), [workoutChange(null, newRun)])(weekOfNov23);
    expect(load.now.sessions).toBe(0);
    expect(load.now.durationSeconds.value).toBe(0);
    expect(load.afterProposal.sessions).toBe(1);
    expect(load.afterProposal.durationSeconds.value).toBe(2700);
    expect(load.afterProposal.distanceMeters.running.value).toBe(7000);
  });

  it('only loses in a week where the proposal deletes its workouts', () => {
    const load = weekLoadOf(data(), [workoutChange(nextWeekRun, null)])(weekOfNov9);
    expect(load.now.durationSeconds.value).toBe(3600);
    expect(load.afterProposal.sessions).toBe(0);
    expect(load.afterProposal.durationSeconds.value).toBe(0);
    expect(load.afterProposal.distanceMeters.running.value).toBe(0);
  });

  it('lowers the week a workout leaves and raises the week it joins', () => {
    const movedRun = workout(1, {
      durationSeconds: 3600,
      distanceMeters: 10000,
      schedule: onDate('2026-11-12'),
    });
    const loadOf = weekLoadOf(data(), [workoutChange(tuesdayRun, movedRun)]);
    expect(loadOf(weekOfNov2).dailyDurationSeconds?.[1]).toMatchObject({
      date: '2026-11-03',
      now: { value: 3600 },
      afterProposal: { value: 0 },
    });
    expect(loadOf(weekOfNov9).dailyDurationSeconds?.[3]).toMatchObject({
      date: '2026-11-12',
      now: { value: 0 },
      afterProposal: { value: 3600 },
    });
    expect(loadOf(weekOfNov2).afterProposal.durationSeconds.value).toBe(7200);
    expect(loadOf(weekOfNov9).afterProposal.durationSeconds.value).toBe(7200);
    expect(loadOf(weekOfNov9).now.durationSeconds.value).toBe(3600);
  });

  it('moves the workouts of a plan when the plan start moves', () => {
    const plan: Plan = planSchema.parse({
      id: workoutId(90),
      revision: 1,
      title: 'Synthetic plan',
      startDate: '2026-11-02',
    });
    const planRun = workout(5, {
      durationSeconds: 3600,
      distanceMeters: 9000,
      schedule: { kind: 'plan', planId: plan.id, day: 2 },
    });
    const laterPlan = { ...plan, startDate: '2026-11-16' };
    const state = { ...emptyWorkspace(), plans: [plan], workouts: [planRun] };
    const changes: ProposalChange[] = [
      workoutChange(planRun, planRun),
      {
        entity: 'plan',
        id: plan.id,
        before: plan,
        after: laterPlan,
        beforeEffectiveDate: null,
        afterEffectiveDate: null,
      },
    ];
    const loadOf = weekLoadOf(state, changes);
    expect(loadOf(weekOfNov2).now.durationSeconds.value).toBe(3600);
    expect(loadOf(weekOfNov2).afterProposal.sessions).toBe(0);
    expect(loadOf(weekOfNov16).afterProposal.durationSeconds.value).toBe(3600);
    expect(loadOf(weekOfNov2).dailyDurationSeconds?.[1]?.afterProposal.value).toBe(0);
    expect(loadOf(weekOfNov16).dailyDurationSeconds?.[1]?.afterProposal.value).toBe(3600);
  });

  it('keeps a workout without duration as unknown, not zero', () => {
    const noDuration = workout(6, { schedule: onDate('2026-11-17') });
    const loadOf = weekLoadOf(data(), [workoutChange(null, noDuration)]);
    expect(loadOf(weekOfNov16).afterProposal.durationSeconds).toEqual({
      value: null,
      knownCount: 0,
      missingCount: 1,
    });
    const withKnownRun = workout(7, { durationSeconds: 1800, schedule: onDate('2026-11-18') });
    const partial = weekLoadOf(data(), [
      workoutChange(null, noDuration),
      workoutChange(null, withKnownRun),
    ])(weekOfNov16);
    expect(partial.afterProposal.durationSeconds).toEqual({
      value: 1800,
      knownCount: 1,
      missingCount: 1,
    });
  });

  it('cuts weeks where the athlete starts them', () => {
    const sundayRun = workout(4, { durationSeconds: 1800, schedule: onDate('2026-11-08') });
    const changes = [workoutChange(null, sundayRun)];
    const mondayWeeks = plannedLoadOf(data(), changes, 1).weeks;
    expect(mondayWeeks.map((week) => week.weekStart)).toEqual([weekOfNov2]);
    expect(mondayWeeks[0]!.now.durationSeconds.value).toBe(10800);
    expect(mondayWeeks[0]!.afterProposal.durationSeconds.value).toBe(12600);
    const sundayWeeks = plannedLoadOf(data(), changes, 0).weeks;
    expect(sundayWeeks.map((week) => week.weekStart)).toEqual(['2026-11-08']);
    expect(sundayWeeks[0]!.now.sessions).toBe(1);
    expect(sundayWeeks[0]!.afterProposal.sessions).toBe(2);
  });

  it('returns the weeks the proposal touches when an unrelated workout sits on a boundary date', () => {
    const firstDayRun = workout(10, { schedule: onDate('0000-01-01') });
    const lastDayRun = workout(11, { schedule: onDate('9999-12-31') });
    const longerRun = workout(1, { durationSeconds: 5400, schedule: onDate('2026-11-03') });
    const state = { ...data(), workouts: [...data().workouts, firstDayRun, lastDayRun] };
    for (const weekStartsOn of [0, 1] as const) {
      const { weeks } = plannedLoadOf(state, [workoutChange(tuesdayRun, longerRun)], weekStartsOn);
      expect(weeks).toHaveLength(1);
      expect(weeks[0]!.now.durationSeconds.value).toBe(10800);
      expect(weeks[0]!.afterProposal.durationSeconds.value).toBe(12600);
    }
  });

  it('keeps the last supported week reviewable when the proposal adds a workout on its last day', () => {
    const savedRun = workout(10, { durationSeconds: 3600, schedule: onDate('9999-12-29') });
    const lastDayRun = workout(11, { durationSeconds: 1800, schedule: onDate('9999-12-31') });
    const state = { ...emptyWorkspace(), workouts: [savedRun] };
    for (const [weekStartsOn, weekStart] of [
      [1, '9999-12-27'],
      [0, '9999-12-26'],
    ] as const) {
      const { weeks } = plannedLoadOf(state, [workoutChange(null, lastDayRun)], weekStartsOn);
      expect(weeks.map((week) => week.weekStart)).toEqual([weekStart]);
      expect(weeks[0]!.now.durationSeconds.value).toBe(3600);
      expect(weeks[0]!.afterProposal.durationSeconds.value).toBe(5400);
      expect(weeks[0]!.afterProposal.sessions).toBe(2);
      expect(weeks[0]!.dailyDurationSeconds?.at(-1)?.date).toBe('9999-12-31');
    }
  });

  it('does not change the saved workspace', () => {
    const saved = data();
    const snapshot = JSON.stringify(saved);
    plannedLoadOf(saved, [workoutChange(nextWeekRun, null)]);
    expect(JSON.stringify(saved)).toBe(snapshot);
  });
});

describe('workouts a proposal moves out of their date', () => {
  const movedOutBy = (changes: ProposalChange[], state: WorkspaceState = data()) =>
    plannedLoadOf(state, changes).movedOutWorkouts;

  it('names each workout and the date it leaves, even for two workouts leaving the same day', () => {
    const movedRun = workout(1, { schedule: onDate('2026-11-12') });
    const sameDayRun = workout(9, { schedule: onDate('2026-11-03') });
    const movedSameDayRun = workout(9, { schedule: onDate('2026-11-13') });
    const state = { ...data(), workouts: [...data().workouts, sameDayRun] };
    expect(
      movedOutBy(
        [workoutChange(tuesdayRun, movedRun), workoutChange(sameDayRun, movedSameDayRun)],
        state,
      ),
    ).toEqual([
      { workoutId: workoutId(1), date: '2026-11-03' },
      { workoutId: workoutId(9), date: '2026-11-03' },
    ]);
  });

  it('names nothing for a workout that stays on its date, is created or is deleted', () => {
    const longerRun = workout(1, { durationSeconds: 5400, schedule: onDate('2026-11-03') });
    const created = workout(4, { schedule: onDate('2026-11-24') });
    expect(
      movedOutBy([
        workoutChange(tuesdayRun, longerRun),
        workoutChange(null, created),
        workoutChange(nextWeekRun, null),
      ]),
    ).toEqual([]);
  });

  it('names the date a workout of a plan leaves when the plan start moves', () => {
    const plan = planSchema.parse({
      id: workoutId(90),
      revision: 1,
      title: 'Synthetic plan',
      startDate: '2026-11-02',
    });
    const planRun = workout(5, { schedule: { kind: 'plan', planId: plan.id, day: 2 } });
    expect(
      movedOutBy(
        [
          workoutChange(planRun, planRun),
          {
            entity: 'plan',
            id: plan.id,
            before: plan,
            after: { ...plan, startDate: '2026-11-16' },
            beforeEffectiveDate: null,
            afterEffectiveDate: null,
          },
        ],
        { ...emptyWorkspace(), plans: [plan], workouts: [planRun] },
      ),
    ).toEqual([{ workoutId: workoutId(5), date: '2026-11-03' }]);
  });
});
