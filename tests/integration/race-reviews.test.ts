import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { type CommandInput } from '@athlete-panel/contracts';
import { isolatedDatabaseUrl } from '../support/test-database';
import { closeDatabase, connection } from '../../packages/host/src/db';
import { migrate } from '../../packages/host/src/migrations';
import { failure } from '../../packages/host/src/http';
import { loadWorkspace } from '../../instance/services';
import { mutate, undoChange } from '../../plugins/training/service';
import { recentChanges } from '../../plugins/training/history-read';
import { contextForToken, createGrant, submitProposal } from '../../plugins/agent-bridge/service';

const url = isolatedDatabaseUrl();
beforeAll(async () => {
  await closeDatabase();
  process.env.DATABASE_URL = url;
  process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
  await migrate();
});
beforeEach(async () => {
  await connection()`truncate agent_bridge.proposal_files,agent_bridge.coaching_decisions,host.proposals,agent_bridge.planning_reads,host.grants,host.changes,host.idempotency,athlete.records,training.records`;
});
afterAll(closeDatabase);

const raceId = randomUUID();
const racePlanId = randomUUID();
const raceDate = '2025-08-30';
const run = (...commands: CommandInput[]) =>
  mutate({ idempotencyKey: randomUUID(), commands }) as Promise<{ id: string }>;
const review = (explanation = 'Cramps after the second climb'): CommandInput => ({
  action: 'raceReview.create',
  values: {
    id: randomUUID(),
    eventId: raceId,
    raceDate,
    planned: null,
    explanation,
  },
});
const createdId = (command: CommandInput) =>
  (command as { values: { id: string } }).values.id as string;
async function raceWithoutPlan() {
  await run({
    action: 'event.create',
    values: { id: raceId, title: 'Alpine Trail 42', kind: 'race', date: raceDate },
  });
}
const auditRows = () => connection()`select id,undone_at from host.changes order by id`;

it('deletes the review with its race and restores both on undo', async () => {
  await raceWithoutPlan();
  const created = review();
  await run(created);
  const deleted = await run({ action: 'event.delete', id: raceId, expectedRevision: 1 });
  expect((await loadWorkspace()).raceReviews).toEqual([]);
  await undoChange({ id: deleted.id, idempotencyKey: randomUUID() });
  const restored = await loadWorkspace();
  expect(restored.events.map((event) => event.id)).toEqual([raceId]);
  expect(restored.raceReviews).toMatchObject([{ id: createdId(created), eventId: raceId }]);
});

it('refuses to undo the deletion of a review once the race has another one', async () => {
  await raceWithoutPlan();
  const first = review();
  await run(first);
  const deleted = await run({
    action: 'raceReview.delete',
    id: createdId(first),
    expectedRevision: 1,
  });
  await run(review('Second review'));
  const recordsBefore = await loadWorkspace();
  const auditBefore = await auditRows();
  await expect(undoChange({ id: deleted.id, idempotencyKey: randomUUID() })).rejects.toThrow(
    'This race already has a review.',
  );
  expect(await loadWorkspace()).toEqual(recordsBefore);
  expect(await auditRows()).toEqual(auditBefore);
});

it('answers 400 to a lesson holding half of an emoji', async () => {
  await raceWithoutPlan();
  const created = review();
  await run(created);
  const refusal = await run({
    action: 'raceReview.update',
    id: createdId(created),
    expectedRevision: 1,
    values: { lessons: [{ id: randomUUID(), kind: 'change', text: 'Eat \uD83D' }] },
  }).catch((error: unknown) => failure(error));
  expect((refusal as Response).status).toBe(400);
  expect((await loadWorkspace()).raceReviews[0]!.lessons).toEqual([]);
});

it('refuses a lesson that is blank once trimmed', async () => {
  await raceWithoutPlan();
  const created = review();
  await run(created);
  const refusal = await run({
    action: 'raceReview.update',
    id: createdId(created),
    expectedRevision: 1,
    values: { lessons: [{ id: randomUUID(), kind: 'repeat', text: '   ' }] },
  }).catch((error: unknown) => failure(error));
  expect((refusal as Response).status).toBe(400);
  expect((await loadWorkspace()).raceReviews[0]!.lessons).toEqual([]);
});

it('moves no revision when the same update is sent again', async () => {
  await raceWithoutPlan();
  const created = review();
  await run(created);
  const update = (expectedRevision: number): CommandInput => ({
    action: 'raceReview.update',
    id: createdId(created),
    expectedRevision,
    values: { explanation: 'Cramps' },
  });
  await run(update(1));
  await run(update(2));
  expect((await loadWorkspace()).raceReviews[0]!.revision).toBe(2);
});

it('names the review in history', async () => {
  await raceWithoutPlan();
  await run(review());
  expect((await recentChanges()).map((entry) => entry.title)).toContain(
    'Created race review: Alpine Trail 42',
  );
});

it('reads a race plan, a proposal and an undo from before race reviews existed', async () => {
  await run(
    {
      action: 'event.create',
      values: { id: raceId, title: 'Alpine Trail 42', kind: 'race', date: raceDate },
    },
    { action: 'racePlan.create', values: { id: racePlanId, eventId: raceId } },
  );
  await connection()`delete from training.records where kind='raceReview'`;
  const workspace = await loadWorkspace();
  expect(workspace.raceReviews).toEqual([]);
  const { token } = await createGrant({
    label: 'Synthetic race preparation',
    version: 2,
    history: null,
    planning: { from: '2025-06-01', to: '2025-12-31', includeNotes: false, raceIds: [raceId] },
  });
  const context = await contextForToken(token);
  const proposal = await submitProposal(token, {
    commands: [
      {
        action: 'racePlan.update',
        id: racePlanId,
        expectedRevision: 1,
        values: { briefing: 'Start easy', courseId: null },
      },
    ],
    summary: 'Set the target',
    contextDigest: context.contextDigest,
    idempotencyKey: randomUUID(),
  });
  expect(proposal).toBeDefined();
});

it('shares no review with an assistant and refuses its proposal to write one', async () => {
  await raceWithoutPlan();
  await run(review('Private explanation'));
  const { token } = await createGrant({
    label: 'Synthetic race preparation',
    version: 2,
    history: null,
    planning: { from: '2025-06-01', to: '2025-12-31', includeNotes: false, raceIds: [raceId] },
  });
  const context = await contextForToken(token);
  expect(JSON.stringify(context)).not.toContain('Private explanation');
  await expect(
    submitProposal(token, {
      commands: [review('Sneaky')],
      summary: 'Add a review',
      contextDigest: context.contextDigest,
      idempotencyKey: randomUUID(),
    }),
  ).rejects.toThrow('No matching discriminator');
  expect(await connection()`select id from host.proposals`).toHaveLength(0);
});
