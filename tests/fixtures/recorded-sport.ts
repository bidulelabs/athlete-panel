import type { Activity, CommandInput, WorkoutSportCorrection } from '@athlete-panel/contracts';

const trail = { sport: 'running', sportSubgroup: 'trail_running' };
const week = '2026-10-05',
  thursday = '2026-10-08';
const reason = 'Shortened for a meeting';
export function recordedRuns(
  makeId = (n: number) => '00000558-0000-4000-8000-' + String(n).padStart(12, '0'),
) {
  const manual = makeId(1),
    partial = makeId(2),
    planId = makeId(3),
    pending = makeId(4);
  const activity: Activity = {
    id: makeId(5),
    revision: 1,
    provider: 'garmin',
    externalId: makeId(6),
    title: 'Canal path',
    ...trail,
    sportResolution: 'resolved',
    startedAt: thursday + 'T05:18:00Z',
    localDate: thursday,
    dateSource: 'provider',
    durationSeconds: 2520,
    distanceMeters: 7000,
    elevationMeters: 14,
    averageHeartRateBpm: 148,
  };
  const commands = sessionCommands({ manual, partial, pending, planId });
  const link = {
    action: 'workout.link',
    id: partial,
    expectedRevision: 1,
    activityId: activity.id,
  } as const;
  const correct = (
    id: string,
    expectedActivityRevision: number | null,
  ): WorkoutSportCorrection => ({
    action: 'workout.correctSport',
    id,
    expectedRevision: 1,
    expectedActivityRevision,
    values: { sport: 'running', sportSubgroup: null },
  });
  return {
    manual,
    partial,
    pending,
    planId,
    activity,
    commands,
    link,
    reason,
    week,
    completedCorrection: correct(manual, null),
    partialCorrection: correct(partial, 1),
  };
}

function sessionCommands({
  manual,
  partial,
  pending,
  planId,
}: {
  manual: string;
  partial: string;
  pending: string;
  planId: string;
}): CommandInput[] {
  return [
    { action: 'plan.create', values: { id: planId, title: 'Autumn running', startDate: week } },
    {
      action: 'workout.create',
      values: {
        id: manual,
        ...trail,
        title: 'Riverside easy run',
        schedule: { kind: 'plan', planId, day: 1 },
        durationSeconds: 2700,
        distanceMeters: 7500,
        notes: 'Keep it conversational.',
      },
    },
    {
      action: 'workout.complete',
      id: manual,
      expectedRevision: 1,
      values: {
        status: 'completed',
        performedDate: week,
        durationSeconds: 2700,
        distanceMeters: 7500,
        elevationGainMeters: 12,
        rpe: 3,
        notes: 'Felt relaxed.',
      },
    },
    {
      action: 'workout.create',
      values: {
        id: partial,
        ...trail,
        title: 'Canal path intervals',
        schedule: { kind: 'plan', planId, day: 4 },
        durationSeconds: 3600,
        distanceMeters: 10000,
        steps: [
          { kind: 'warmup', durationSeconds: 600 },
          {
            kind: 'repeat',
            times: 4,
            steps: [
              { kind: 'work', durationSeconds: 480, notes: 'Steady' },
              { kind: 'recovery', durationSeconds: 120 },
            ],
          },
          { kind: 'cooldown', durationSeconds: 600 },
        ],
      },
    },
    {
      action: 'workout.complete',
      id: partial,
      expectedRevision: 1,
      values: {
        status: 'partial',
        reason,
        performedDate: thursday,
        durationSeconds: 2400,
        rpe: 5,
        notes: 'Back before lunch.',
        feedback: { feeling: 'as expected', discomfort: 'none' },
      },
    },
    {
      action: 'workout.create',
      values: {
        id: pending,
        sport: 'running',
        title: 'Recovery run',
        schedule: { kind: 'plan', planId, day: 10 },
        durationSeconds: 2700,
      },
    },
  ];
}
