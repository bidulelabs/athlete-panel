import { describe, expect, it } from 'vitest';
import {
  emptyWorkspace,
  planSchema,
  workoutSchema,
  type ProposalDetails,
  type ProposalReview,
  type Plan,
  type Workout,
} from '@athlete-panel/contracts';
import { plannedWeekLoad } from '../../plugins/agent-bridge/proposal-week-load';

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
const weekLoadOf = (
  state: ReturnType<typeof data>,
  changes: ProposalChange[],
  savedSinceAgentRead: ProposalReview['contextChanges'] = [],
) => plannedWeekLoad(state, changes, savedSinceAgentRead).loadOf;
const workoutChange = (before: Workout | null, after: Workout | null): ProposalChange => ({
  entity: 'workout',
  id: (before ?? after)!.id,
  before,
  after,
  beforeEffectiveDate: null,
  afterEffectiveDate: null,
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

  it('leaves a week the proposal does not touch equal before and after', () => {
    const longerRun = workout(1, { durationSeconds: 5400, schedule: onDate('2026-11-03') });
    const load = weekLoadOf(data(), [workoutChange(tuesdayRun, longerRun)])(weekOfNov9);
    expect(load.afterProposal).toEqual(load.now);
    expect(load.now.durationSeconds.value).toBe(3600);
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
    const loadOf = weekLoadOf({ ...emptyWorkspace(), plans: [plan], workouts: [planRun] }, [
      {
        entity: 'plan',
        id: plan.id,
        before: plan,
        after: laterPlan,
        beforeEffectiveDate: null,
        afterEffectiveDate: null,
      },
    ]);
    expect(loadOf(weekOfNov2).now.durationSeconds.value).toBe(3600);
    expect(loadOf(weekOfNov2).afterProposal.sessions).toBe(0);
    expect(loadOf(weekOfNov16).afterProposal.durationSeconds.value).toBe(3600);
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

  it('does not change the loaded workspace', () => {
    const loaded = data();
    const snapshot = JSON.stringify(loaded);
    weekLoadOf(loaded, [workoutChange(nextWeekRun, null)])(weekOfNov9);
    expect(JSON.stringify(loaded)).toBe(snapshot);
  });

  it('counts a workout saved after the agent read in both totals', () => {
    const savedLater = workout(8, {
      durationSeconds: 1800,
      distanceMeters: 5000,
      schedule: onDate('2026-11-04'),
    });
    const longerRun = workout(1, { durationSeconds: 5400, schedule: onDate('2026-11-03') });
    const load = weekLoadOf(
      data(),
      [workoutChange(tuesdayRun, longerRun)],
      [workoutChange(null, savedLater)],
    )(weekOfNov2);
    expect(load.now.durationSeconds.value).toBe(12600);
    expect(load.afterProposal.durationSeconds.value).toBe(14400);
    expect(
      weekLoadOf(data(), [workoutChange(tuesdayRun, longerRun)])(weekOfNov2).now.sessions,
    ).toBe(2);
  });

  it('drops a workout deleted after the agent read from both totals', () => {
    const load = weekLoadOf(data(), [], [workoutChange(thursdayRide, null)])(weekOfNov2);
    expect(load.now.durationSeconds.value).toBe(3600);
    expect(load.afterProposal.durationSeconds.value).toBe(3600);
  });
});

describe('dates a proposal moves workouts away from', () => {
  const datesLeft = (
    changes: ProposalChange[],
    savedSinceAgentRead: ProposalReview['contextChanges'] = [],
  ) => plannedWeekLoad(data(), changes, savedSinceAgentRead).datesLeftBy(changes);

  it('names the date a workout leaves, once for two workouts leaving the same day', () => {
    const movedRun = workout(1, { schedule: onDate('2026-11-12') });
    const sameDayRun = workout(9, { schedule: onDate('2026-11-03') });
    const movedSameDayRun = workout(9, { schedule: onDate('2026-11-13') });
    const state = { ...data(), workouts: [...data().workouts, sameDayRun] };
    const changes = [
      workoutChange(tuesdayRun, movedRun),
      workoutChange(sameDayRun, movedSameDayRun),
    ];
    expect(plannedWeekLoad(state, changes, []).datesLeftBy(changes)).toEqual(['2026-11-03']);
  });

  it('names nothing for a workout that stays on its date, is created or is deleted', () => {
    const longerRun = workout(1, { durationSeconds: 5400, schedule: onDate('2026-11-03') });
    const created = workout(4, { schedule: onDate('2026-11-24') });
    expect(
      datesLeft([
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
    const changes: ProposalChange[] = [
      workoutChange(planRun, planRun),
      {
        entity: 'plan',
        id: plan.id,
        before: plan,
        after: { ...plan, startDate: '2026-11-16' },
        beforeEffectiveDate: null,
        afterEffectiveDate: null,
      },
    ];
    expect(
      plannedWeekLoad(
        { ...emptyWorkspace(), plans: [plan], workouts: [planRun] },
        changes,
        [],
      ).datesLeftBy(changes),
    ).toEqual(['2026-11-03']);
  });

  it('uses the date saved after the agent read', () => {
    const movedByOwner = workout(1, { schedule: onDate('2026-11-10') });
    const movedByAgent = workout(1, { schedule: onDate('2026-11-17') });
    expect(
      datesLeft(
        [workoutChange(tuesdayRun, movedByAgent)],
        [workoutChange(tuesdayRun, movedByOwner)],
      ),
    ).toEqual(['2026-11-10']);
  });
});
