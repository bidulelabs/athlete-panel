import { vi } from 'vitest';
import { pairAgent } from '../support/agent-pair';
import { seedProviders } from '../support/providers';
import { isolatedDatabaseUrl } from '../support/test-database';
import { persistAndAudit } from '../../instance/commit';
import { applyCommands } from '../../plugins/training/engine';
import { emptyWorkspace } from '@athlete-panel/contracts';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { closeDatabase, connection, transaction } from '../../packages/host/src/db';
import { migrate } from '../../packages/host/src/migrations';
import { readWorkspaceResponse } from '../../instance/workspace-response';
import { workspaceEnvelopeSchema } from '@athlete-panel/contracts';
import { trainingRepository } from '../../plugins/training/repository';
import { mutate } from '../../plugins/training/service';
import { requiredRow, optionalRow } from '../../packages/host/src/rows';
import { AppError } from '../../packages/host/src/errors';
import {
  contextForToken,
  submitProposal,
  proposalDetails,
} from '../../plugins/agent-bridge/service';
import { summarizeProposal } from '../../plugins/agent-bridge/proposal-weeks';
const supplied = isolatedDatabaseUrl();
describe('typed database responses', () => {
  beforeAll(async () => {
    await closeDatabase();
    process.env.DATABASE_URL = supplied;
    await migrate();
    await seedProviders('garmin');
  });
  beforeEach(async () => {
    await connection()`truncate agent_bridge.proposal_files,agent_bridge.coaching_decisions,host.proposals,agent_bridge.planning_reads,host.grants,host.changes,host.idempotency,host.jobs,athlete.records,training.records,activity_records.records,garmin.coverage`;
    await connection()`delete from host.settings where key in ('maintenance','garmin','onboarding','worker','lastBackup','backupAttempt','backupSchedule')`;
  });
  afterAll(closeDatabase);
  it('maps real SQL timestamps and nullable results into the public contract', async () => {
    await mutate({
      commands: [
        {
          action: 'workout.create',
          values: {
            title: 'Synthetic ride',
            sport: 'cycling',
            schedule: { kind: 'independent', date: '2026-10-27' },
          },
        },
      ],
      idempotencyKey: randomUUID(),
    });
    const response = await readWorkspaceResponse({ from: '2026-10-26', to: '2026-11-01' });
    expect(workspaceEnvelopeSchema.parse(response)).toEqual(response);
    expect(response.changes).toHaveLength(1);
    expect(typeof response.changes[0].createdAt).toBe('string');
    expect(response.changes[0].undoneAt).toBeNull();
    expect(response.state.workouts).toHaveLength(1);
  });
  it('rejects invalid stored JSON rather than asserting its type', async () => {
    const id = randomUUID();
    await connection()`insert into training.records(kind,id,revision,data) values('plan',${id},1,'{}'::jsonb)`;
    await expect(trainingRepository.list('plan')).rejects.toThrow();
    await expect(readWorkspaceResponse({ from: '2026-10-26', to: '2026-11-01' })).rejects.toThrow();
  });
  it('lists both ends of workout moves and plan dates without returning full proposal diffs', async () => {
    process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
    const workoutId = randomUUID(),
      planId = randomUUID();
    await mutate({
      idempotencyKey: randomUUID(),
      commands: [
        {
          action: 'workout.create',
          values: {
            id: workoutId,
            title: 'Synthetic move',
            sport: 'running',
            schedule: { kind: 'independent', date: '2024-06-15' },
          },
        },
        {
          action: 'plan.create',
          values: { id: planId, title: 'Synthetic plan', startDate: '2024-06-01' },
        },
      ],
    });
    const { token } = await pairAgent({
      label: 'Date bounds',
      workoutDates: { from: '2024-01-01', to: '2024-12-31' },
    });
    const context = await contextForToken(token, { from: '2024-01-01', to: '2024-12-31' });
    const cases = [
      {
        command: {
          action: 'workout.update',
          id: workoutId,
          expectedRevision: 1,
          values: { schedule: { kind: 'independent', date: '2024-12-10' } },
        },
        from: '2024-06-15',
        to: '2024-12-10',
      },
      {
        command: {
          action: 'workout.update',
          id: workoutId,
          expectedRevision: 1,
          values: { schedule: { kind: 'independent', date: '2024-01-15' } },
        },
        from: '2024-01-15',
        to: '2024-06-15',
      },
      {
        command: {
          action: 'plan.create',
          values: { title: 'Dated plan', startDate: '2024-10-15' },
        },
        from: '2024-10-15',
        to: '2024-10-15',
      },
      {
        command: {
          action: 'plan.update',
          id: planId,
          expectedRevision: 1,
          values: { startDate: '2024-12-01' },
        },
        from: '2024-06-01',
        to: '2024-12-01',
      },
      {
        command: { action: 'plan.delete', id: planId, expectedRevision: 1 },
        from: '2024-06-01',
        to: '2024-06-01',
      },
    ];
    for (const [index, { command, from, to }] of cases.entries()) {
      const submitted = await submitProposal(token, {
        summary: `Date case ${index}`,
        commands: [command],
        contextDigest: context.contextDigest,
        idempotencyKey: randomUUID(),
      });
      const list = await readWorkspaceResponse({ from: '2024-01-01', to: '2024-12-31' });
      const item = list.proposals.find((proposal) => proposal.id === submitted.id)!;
      expect(item).toMatchObject({
        status: 'pending',
        affectedCount: 1,
        dateBounds: { from, to },
      });
      expect(item).not.toHaveProperty('changes');
      const detail = await proposalDetails({ id: submitted.id });
      const overview = summarizeProposal(detail.changes);
      expect({ from: overview.from ?? null, to: overview.to ?? null }).toEqual(item.dateBounds);
      expect(detail.digest).toBe(submitted.digest);
    }
  });
  it('keeps caller errors for missing rows and rolls back invalid writes', async () => {
    const rows = await connection()<{ id: string }[]>`select id from training.records where false`;
    expect(optionalRow(rows)).toBeUndefined();
    expect(() => requiredRow(rows, new AppError('not_found', 'Missing', 404))).toThrowError(
      expect.objectContaining({ code: 'not_found', status: 404 }),
    );
    await expect(
      transaction((tx) => trainingRepository.save('plan', { id: randomUUID(), revision: 1 }, tx)),
    ).rejects.toThrow();
    expect(await trainingRepository.list('plan')).toEqual([]);
  });
  it('keeps persistence and audit inside the caller transaction on a later failure', async () => {
    const result = applyCommands(
      emptyWorkspace(),
      [{ action: 'plan.create', values: { title: 'Rolled back' } }],
      { actor: 'owner' },
    );
    await expect(
      transaction(async (tx) => {
        await persistAndAudit(tx, result.changes, 'Synthetic rollback');
        throw new Error('Failure after audit');
      }),
    ).rejects.toThrow('Failure after audit');
    expect(await trainingRepository.list('plan')).toEqual([]);
    expect(await connection()`select id from host.changes`).toEqual([]);
  });
});

describe('audit summaries and owner details', () => {
  beforeAll(async () => {
    await closeDatabase();
    process.env.DATABASE_URL = supplied;
    await migrate();
    await seedProviders('garmin');
  });
  afterAll(closeDatabase);
  it('keeps readable headings and visible counts while excluding stored diffs from workspace responses', async () => {
    const { trainingHistoryFixture } = await import('../fixtures/training-history');
    const { recentChanges, changeDetails } = await import('../../plugins/training/history-read');
    const sql = connection();
    await sql`truncate host.changes`;
    const entries = trainingHistoryFixture();
    for (const entry of entries)
      await sql`insert into host.changes(id,created_at,summary,undone_at,changes,actor) values(${entry.id},${entry.createdAt},${entry.summary},${entry.undoneAt},${sql.json(entry.changes as never)},'owner')`;
    const summaries = await recentChanges();
    expect(summaries.map((entry) => [entry.title, entry.affectedCount])).toEqual([
      ['Updated Easy endurance ride', 1],
      ['Duplicated Autumn endurance block copy', 2],
      ['Deleted Winter strength & mobility', 1],
      ['Created Easy endurance ride', 1],
    ]);
    for (const summary of summaries) expect(summary).not.toHaveProperty('changes');
    expect((await changeDetails({ id: entries[0]!.id })).changes).toEqual(entries[0]!.changes);
    await expect(changeDetails({ id: randomUUID() })).rejects.toMatchObject({
      code: 'not_found',
      status: 404,
    });
  });
});

// Keep the athlete's calendar independent of the database clock used for pairing.
vi.mock('../../plugins/training/public/shared', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../plugins/training/public/shared')>()),
  todayInTimeZone: () => '2024-01-01',
}));
