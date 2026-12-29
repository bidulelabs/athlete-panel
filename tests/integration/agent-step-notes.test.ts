import { pairAgent } from '../support/agent-pair';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { type CommandInput } from '@athlete-panel/contracts';
import { isolatedDatabaseUrl } from '../support/test-database';
import { closeDatabase, connection } from '../../packages/host/src/db';
import { migrate } from '../../packages/host/src/migrations';
import { contextForToken, submitProposal } from '../../plugins/agent-bridge/service';
import { mutate } from '../../plugins/training/service';

const url = isolatedDatabaseUrl();
vi.mock('../../plugins/training/public/shared', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../plugins/training/public/shared')>()),
  todayInTimeZone: () => '2026-11-01',
}));
const workoutId = randomUUID();
beforeAll(async () => {
  await closeDatabase();
  process.env.DATABASE_URL = url;
  process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
  await migrate();
});
beforeEach(async () => {
  await connection()`truncate agent_bridge.proposal_files,agent_bridge.coaching_decisions,host.proposals,agent_bridge.planning_reads,host.grants,host.changes,host.idempotency,training.records`;
});
afterAll(closeDatabase);

const interval = (notes: string) => ({
  kind: 'work' as const,
  durationSeconds: 300,
  distanceMeters: null,
  target: null,
  notes,
});
const createWorkout = (notes: string) =>
  mutate({
    commands: [
      {
        action: 'workout.create',
        values: {
          id: workoutId,
          title: 'Synthetic intervals',
          sport: 'running',
          schedule: { kind: 'independent', date: '2026-11-10' },
          steps: [interval(notes)],
        },
      },
    ] as CommandInput[],
    idempotencyKey: randomUUID(),
  });
async function proposeLongerIntervals() {
  const { token } = await pairAgent({ label: 'Synthetic planning without notes', role: 'Plan' });
  const { contextDigest } = await contextForToken(token);
  return submitProposal(token, {
    commands: [
      {
        action: 'workout.update',
        id: workoutId,
        expectedRevision: 1,
        values: { steps: [{ ...interval(''), durationSeconds: 600 }] },
      },
    ],
    summary: 'Longer intervals',
    contextDigest,
    idempotencyKey: randomUUID(),
  });
}

it('lets Plan change the intervals of a workout whose step notes are empty', async () => {
  await createWorkout('');
  expect(await proposeLongerIntervals()).toMatchObject({ status: 'pending' });
});

it('refuses a Plan proposal that would overwrite saved step notes', async () => {
  await createWorkout('Private cue');
  await expect(proposeLongerIntervals()).rejects.toMatchObject({ code: 'forbidden', status: 403 });
  expect(await connection()`select id from host.proposals`).toHaveLength(0);
});
