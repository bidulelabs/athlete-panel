import { pairAgent } from '../support/agent-pair';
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
// Old receipts may still hold a single raceId. They are archive metadata only.
const archivedGrant = async (unknown = false) => {
  const id = randomUUID();
  const scope = unknown
    ? { version: 909, privatePayload: 'never share' }
    : {
        version: 2,
        history: null,
        planning: {
          from: '2030-01-07',
          to: '2030-06-30',
          includeNotes: false,
          raceId: randomUUID(),
        },
      };
  await sql()`insert into host.grants(id,token_hash,label,scope,revoked,expires_at) values(${id},${id},'Synthetic agent',${sql().json(scope)},true,now()+interval '1 day')`;
};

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
  it('loads with empty agent lists although a grant from before the upgrade still holds raceId', async () => {
    await archivedGrant();
    agentBridge.enabled = false;
    const { grants, proposals, agentArchives } = await readWorkspaceResponse(week);
    expect(grants).toEqual([]);
    expect(proposals).toEqual([]);
    expect(agentArchives.inactiveGrants).toEqual({ remaining: 0, nextBefore: null });
  });

  it('can show an inactive grant without replaying its obsolete race access', async () => {
    await archivedGrant();
    await archivedGrant(true);
    await pairAgent({ role: 'Plan' });
    const { grants } = await readWorkspaceResponse(week);
    expect(grants.filter((g) => 'role' in g)).toMatchObject([{ role: 'Plan' }]);
    const archived = grants.filter((g) => g.revoked);
    expect(archived).toHaveLength(2);
    for (const grant of archived)
      expect(grant).toEqual({
        id: expect.any(String),
        label: 'Synthetic agent',
        revoked: true,
        expiresAt: expect.any(String),
      });
  });

  it('lists a current grant once Agent Bridge is deployed', async () => {
    await pairAgent({ role: 'Plan' });
    const { grants } = await readWorkspaceResponse(week);
    expect(grants).toHaveLength(1);
  });
});
