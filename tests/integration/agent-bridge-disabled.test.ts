import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { readWorkspaceResponse } from '../../instance/workspace-response';
import { closeDatabase, connection } from '../../packages/host/src/db';
import { migrate } from '../../packages/host/src/migrations';
import { isolatedDatabaseUrl } from '../support/test-database';

const agentBridge = vi.hoisted(() => ({ enabled: true }));
vi.mock('../../packages/host/src/plugins', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../packages/host/src/plugins')>();
  return {
    ...original,
    isDeployedPluginEnabled: (id: string) =>
      id === 'agent-bridge' ? agentBridge.enabled : original.isDeployedPluginEnabled(id),
  };
});

const url = isolatedDatabaseUrl();
const week = { from: '2030-01-07', to: '2030-01-13' };
const sql = () => connection();
const insertGrant = async (scope: unknown, { revoked }: { revoked: boolean }) => {
  const id = randomUUID();
  await sql()`insert into host.grants(id,token_hash,label,scope,revoked,expires_at) values(${id},${id},'Synthetic agent',${sql().json(scope as never)},${revoked},now() + interval '1 day')`;
};
const planningScope = (planning: Record<string, unknown>) => ({
  version: 2,
  history: null,
  planning: { from: '2030-01-07', to: '2030-06-30', includeNotes: false, ...planning },
});

beforeAll(async () => {
  await closeDatabase();
  process.env.DATABASE_URL = url;
  await migrate();
});
beforeEach(async () => {
  agentBridge.enabled = true;
  await sql()`truncate agent_bridge.connections,agent_bridge.proposal_files,agent_bridge.coaching_decisions,host.proposals,agent_bridge.planning_reads,host.grants`;
});
afterAll(closeDatabase);

describe('the owner workspace when Agent Bridge is not deployed', () => {
  const legacyRaceGrant = () =>
    insertGrant(planningScope({ raceId: randomUUID() }), { revoked: true });

  it('loads with empty agent lists although a grant from before the upgrade still holds raceId', async () => {
    await legacyRaceGrant();
    agentBridge.enabled = false;
    const { grants, proposals, agentArchives } = await readWorkspaceResponse(week);
    expect(grants).toEqual([]);
    expect(proposals).toEqual([]);
    expect(agentArchives.inactiveGrants).toEqual({ remaining: 0, nextBefore: null });
  });

  it('refuses to read a grant that still holds raceId once Agent Bridge is deployed', async () => {
    await legacyRaceGrant();
    await expect(readWorkspaceResponse(week)).rejects.toThrow();
  });

  it('lists a current grant once Agent Bridge is deployed', async () => {
    await insertGrant(planningScope({ raceIds: [randomUUID()] }), { revoked: false });
    const { grants } = await readWorkspaceResponse(week);
    expect(grants).toHaveLength(1);
  });
});
