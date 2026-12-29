import { proposalSubmissionSchema, type WorkspaceState } from '../../packages/contracts/src';
import { effectiveDate } from '../../plugins/training/public/server';
import { stepTotalSeconds } from './demo-plan';

export const DEMO_PROPOSAL_SUMMARY = 'Shorten Thursday’s run and Saturday’s ride. Rest on Friday.';

export function buildDemoProposalSubmission({
  context: { workouts, plans },
  day,
  contextDigest,
  idempotencyKey,
  includeZwiftRequirement = true,
}: {
  context: Pick<WorkspaceState, 'workouts' | 'plans'>;
  day: (offset: number) => string;
  contextDigest: string;
  idempotencyKey: string;
  includeZwiftRequirement?: boolean;
}) {
  // Use next week so all three dates are still ahead on every reset day.
  const run = workouts.find((w) => w.sport === 'running' && effectiveDate(w, plans) === day(10));
  const ride = workouts.find((w) => w.sport === 'cycling' && effectiveDate(w, plans) === day(12));
  if (!run || !ride) throw new Error('Missing Thursday run or Saturday ride in the demo plan.');

  // Shorten both 40-minute endurance blocks and keep the warmup, surges and cooldown.
  const steps = structuredClone(ride.steps);
  const endurance = steps.find((step) => step.kind === 'repeat')?.steps[0];
  if (endurance?.durationSeconds !== 40 * 60) throw new Error('Unexpected demo ride intervals.');
  endurance.durationSeconds = 30 * 60;

  return proposalSubmissionSchema.parse({
    summary: DEMO_PROPOSAL_SUMMARY,
    contextDigest,
    idempotencyKey,
    commands: [
      {
        action: 'workout.update',
        id: run.id,
        expectedRevision: run.revision,
        values: { durationSeconds: 30 * 60, distanceMeters: 5_000 },
      },
      {
        action: 'note.create',
        values: {
          title: 'Rest day',
          body: 'Take the day off before Saturday’s ride.',
          schedule: { kind: 'independent', date: day(11) },
        },
      },
      {
        action: 'workout.update',
        id: ride.id,
        expectedRevision: ride.revision,
        values: { durationSeconds: stepTotalSeconds(steps), distanceMeters: 55_000, steps },
      },
    ],
    ...(includeZwiftRequirement ? { requirements: { zwiftWorkoutIds: [ride.id] } } : {}),
  });
}
