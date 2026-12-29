import { proposalSubmissionSchema, type WorkoutStep } from '../../packages/contracts/src';
import { stepTotalSeconds } from './demo-plan';

export const DEMO_PROPOSAL_SUMMARY =
  'Ease next Tuesday’s threshold session to controlled tempo intervals and add a recovery check-in note after last week’s peak build load.';

function buildDemoProposedTempoSteps(): WorkoutStep[] {
  return [
    {
      kind: 'warmup',
      durationSeconds: 720,
      distanceMeters: null,
      target: { kind: 'powerRampPercentFtp', startPercent: 50, endPercent: 72 },
      notes: 'Ease in gently and check leg freshness after the peak build weekend.',
    },
    {
      kind: 'repeat',
      times: 3,
      steps: [
        {
          kind: 'work',
          durationSeconds: 600,
          distanceMeters: null,
          target: { kind: 'powerPercentFtp', percent: 88 },
          notes: 'Smooth sub-threshold tempo; stay seated and relaxed.',
        },
        {
          kind: 'recovery',
          durationSeconds: 240,
          distanceMeters: null,
          target: { kind: 'powerPercentFtp', percent: 55 },
          notes: 'Easy spin to drop heart rate back into Zone 1.',
        },
      ],
    },
    {
      kind: 'cooldown',
      durationSeconds: 660,
      distanceMeters: null,
      target: { kind: 'powerRampPercentFtp', startPercent: 65, endPercent: 45 },
      notes: 'Gradual cooldown spin.',
    },
  ];
}

export function buildDemoProposalSubmission({
  targetWorkout,
  noteDate,
  contextDigest,
  idempotencyKey,
  includeZwiftRequirement = true,
}: {
  targetWorkout: { id: string; revision: number };
  noteDate: string;
  contextDigest: string;
  idempotencyKey: string;
  includeZwiftRequirement?: boolean;
}) {
  const steps = buildDemoProposedTempoSteps();
  return proposalSubmissionSchema.parse({
    summary: DEMO_PROPOSAL_SUMMARY,
    contextDigest,
    idempotencyKey,
    commands: [
      {
        action: 'workout.update',
        id: targetWorkout.id,
        expectedRevision: targetWorkout.revision,
        values: {
          title: 'Controlled tempo intervals',
          durationSeconds: stepTotalSeconds(steps),
          distanceMeters: 30_000,
          notes:
            'Dialed back from 97% FTP threshold to 88% FTP tempo to absorb last week’s peak Ridge Build strain while keeping aerobic momentum for Ridge Trail 28 km.',
          steps,
        },
      },
      {
        action: 'note.create',
        values: {
          title: 'Mid-build recovery check',
          body: '7-day estimated load rose above your 42-day baseline after Saturday’s long ridge rehearsal run. Prioritize 8 hours of sleep and keep Thursday’s easy run strictly conversational.',
          schedule: { kind: 'independent', date: noteDate },
        },
      },
    ],
    ...(includeZwiftRequirement ? { requirements: { zwiftWorkoutIds: [targetWorkout.id] } } : {}),
  });
}
