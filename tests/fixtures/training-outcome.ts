import { randomUUID } from 'node:crypto';
import type {
  CommandInput,
  ObjectivePage,
  ObjectiveReport,
  ObjectiveValues,
  OutcomeQuery,
} from '@athlete-panel/contracts';
import { hillGap } from './phase-objectives';

export function block(year = 2025) {
  const plan = randomUUID(),
    phaseId = randomUUID(),
    objectiveId = randomUUID();
  const query: OutcomeQuery = { version: 1, phaseId, objectiveId, objectiveRevision: 1 };
  const date = (day: number) => year + '-11-' + String(day).padStart(2, '0');
  const values: ObjectiveValues = {
    ...hillGap,
    title: 'Narrow the gap between hill repeats',
    startDate: date(2),
    reviewFrom: date(16),
    reviewDate: date(29),
    method:
      'Run 4 × 500 m on Pine Hill with 3 min recovery. Divide the difference between the slowest and fastest times by the fastest time and multiply by 100.',
  };
  const setup: CommandInput[] = [
    {
      action: 'plan.create',
      values: { id: plan, title: 'Autumn trail running', startDate: date(2) },
    },
    {
      action: 'period.create',
      values: {
        id: phaseId,
        startDate: date(2),
        endDate: date(29),
        name: 'Climbing consistency',
        role: 'build',
      },
    },
  ];
  const workouts = new Map<number, string>();
  for (const day of [3, 5, 7, 8, 10, 12, 14, 15, 17, 19, 21, 22, 24, 26, 28, 29]) {
    const id = randomUUID();
    workouts.set(day, id);
    setup.push(
      {
        action: 'workout.create',
        values: {
          id,
          sport: 'running',
          title:
            day === 24
              ? 'Quarry Hill repeats'
              : day === 28 || day === 21
                ? 'Pine Hill repeats'
                : 'Easy trail run',
          schedule: { kind: 'plan', planId: plan, day: day - 1 },
          durationSeconds: 2700,
        },
      },
      {
        action: 'workout.complete',
        id,
        expectedRevision: 1,
        values: {
          performedDate: date(day),
          status: 'completed',
          durationSeconds: 2700,
          ...(day === 28 && {
            feedback: { limiters: ['legs'], limiterNote: 'The last climb still felt hard.' },
          }),
        },
      },
    );
  }
  function create(page: ObjectivePage, custom = values): CommandInput {
    return {
      action: 'objective.create',
      id: objectiveId,
      phaseId,
      expectedPhaseRevision: page.phaseRevision,
      contextDigest: page.contextDigest,
      values: custom,
    };
  }
  function answer(
    day: number,
    v: ObjectiveReport['observation'] | number,
    id = randomUUID(),
    expectedRevision: number | null = null,
  ): CommandInput {
    const observation: ObjectiveReport['observation'] =
      typeof v === 'number'
        ? {
            kind: 'measurement',
            workoutId: workouts.get(day)!,
            workoutRevision: 1,
            value: v,
            sameProtocol: true,
            conditions: day === 28 ? 'different' : 'similar',
          }
        : v;
    return {
      action: 'objectiveReport.save',
      ...query,
      id,
      date: date(day),
      observation,
      expectedRevision,
    };
  }
  return { query, values, setup, workouts, create, answer, plan };
}
