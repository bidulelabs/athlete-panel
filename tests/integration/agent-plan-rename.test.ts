import { pairAgent } from '../support/agent-pair';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { type CommandInput } from '@athlete-panel/contracts';
import { isolatedDatabaseUrl } from '../support/test-database';
import { closeDatabase, connection } from '../../packages/host/src/db';
import { migrate } from '../../packages/host/src/migrations';
import { applyProposal, contextForToken, submitProposal } from '../../plugins/agent-bridge/service';
import { loadWorkspace } from '../../instance/services';
import { mutate } from '../../plugins/training/service';

// Fix the athlete's calendar independently of the real pairing and expiry clock.
vi.mock('../../plugins/training/public/shared', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../plugins/training/public/shared')>()),
  todayInTimeZone: () => '2026-10-26',
}));

const url = isolatedDatabaseUrl();
const grantDates = { from: '2026-10-26', to: '2026-11-01' };
const planId = randomUUID();
const loggedWorkoutId = randomUUID();
const pendingWorkoutId = randomUUID();
beforeAll(async () => {
  await closeDatabase();
  process.env.DATABASE_URL = url;
  process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
  await migrate();
});
beforeEach(async () => {
  await connection()`truncate agent_bridge.proposal_files,agent_bridge.coaching_decisions,host.proposals,agent_bridge.planning_reads,host.grants,host.changes,host.idempotency,training.records`;
  await mutate({
    commands: [
      {
        action: 'plan.create',
        values: {
          id: planId,
          title: 'Build to December',
          description: 'Private plan note',
          startDate: '2026-10-19',
        },
      },
      {
        action: 'workout.create',
        values: {
          id: loggedWorkoutId,
          title: 'Easy run',
          sport: 'running',
          schedule: { kind: 'plan', planId, day: 6 },
        },
      },
      {
        action: 'workout.create',
        values: {
          id: pendingWorkoutId,
          title: 'Long run',
          sport: 'running',
          schedule: { kind: 'plan', planId, day: 10 },
        },
      },
      {
        action: 'workout.complete',
        id: loggedWorkoutId,
        expectedRevision: 1,
        values: { status: 'completed', performedDate: '2026-10-24', durationSeconds: 3000 },
      },
    ] as CommandInput[],
    idempotencyKey: randomUUID(),
  });
});
afterAll(closeDatabase);

async function proposePlanUpdate(role: 'Full coaching' | 'Plan', values: Record<string, unknown>) {
  const { token } = await pairAgent(
    role === 'Full coaching' ? { role, workoutDates: grantDates } : { role },
  );
  const { contextDigest } = await contextForToken(token);
  return submitProposal(token, {
    commands: [{ action: 'plan.update', id: planId, expectedRevision: 1, values }] as never,
    summary: 'Update the plan',
    contextDigest,
    idempotencyKey: randomUUID(),
  });
}

it('lets an agent rename a plan whose logged session is before the grant dates', async () => {
  const proposal = await proposePlanUpdate('Plan', { title: 'Build to April' });
  await applyProposal({
    id: proposal.id,
    digest: proposal.digest,
    idempotencyKey: randomUUID(),
  });
  const workspace = await loadWorkspace();
  expect(workspace.plans).toMatchObject([
    {
      id: planId,
      title: 'Build to April',
      description: 'Private plan note',
      startDate: '2026-10-19',
    },
  ]);
  expect(workspace.workouts.find((item) => item.id === loggedWorkoutId)?.completion).toMatchObject({
    status: 'completed',
  });
});

it('lets an agent with notes access change the description of a plan that has a logged session', async () => {
  const proposal = await proposePlanUpdate('Full coaching', { description: 'Now ends in April' });
  expect(proposal).toMatchObject({ status: 'pending' });
});

it('refuses an agent without notes access that changes the description of a plan that has a logged session', async () => {
  await expect(
    proposePlanUpdate('Plan', { description: 'Now ends in April' }),
  ).rejects.toMatchObject({ code: 'forbidden', status: 403 });
  expect(await connection()`select id from host.proposals`).toHaveLength(0);
});

it('refuses an agent that moves the start date of a plan that has a logged session', async () => {
  await expect(
    proposePlanUpdate('Full coaching', { startDate: '2026-10-20' }),
  ).rejects.toMatchObject({
    code: 'HISTORY_CONFLICT',
  });
  expect(await connection()`select id from host.proposals`).toHaveLength(0);
});

it('refuses an agent that sends the start date of a plan that starts before the grant dates', async () => {
  await expect(
    proposePlanUpdate('Plan', { title: 'Build to April', startDate: '2026-10-19' }),
  ).rejects.toMatchObject({ code: 'out_of_scope', status: 403 });
  expect(await connection()`select id from host.proposals`).toHaveLength(0);
});
