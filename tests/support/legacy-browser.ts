import type { Page } from '@playwright/test';
import { agentAccessSchema, type HistoryScope, type PlanningScope } from '@athlete-panel/contracts';
import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { isolatedDatabaseUrl } from './test-database';
import { demoProfileDate } from '../../scripts/lib/demo-plan';

// Seed a pre-role pairing only in the isolated browser database. Tests of historical
// exclusions should not require an enrollment route that issues obsolete scopes.
export async function legacyBrowserGrant(
  page: Page,
  history: Partial<HistoryScope> | null,
  planning: Partial<PlanningScope> | null = null,
  status = false,
) {
  await page.getByLabel('Approval code', { exact: true }).waitFor();
  const pairing = new URL(page.url()).searchParams.get('connect')!;
  const id = randomUUID(),
    today = demoProfileDate();
  const scope = agentAccessSchema.parse({
    version: 2,
    history: history && {
      from: null,
      to: today,
      categories: ['activities'],
      weekStartsOn: 1,
      includeNotes: false,
      ...history,
    },
    planning: planning && { from: today, to: null, includeNotes: false, ...planning },
    ...(status && { raceProposalStatus: true }),
  });
  const sql = postgres(isolatedDatabaseUrl('E2E_DATABASE_URL'), { max: 1, onnotice: () => {} });
  try {
    await sql.begin(async (tx) => {
      const [row] =
        await tx`select code,label,token_hash from agent_bridge.connections where id=${pairing} and status='pending' for update`;
      if (!row) throw new Error('Pending test pairing required.');
      const receipt = {
        ...scope,
        id: pairing,
        label: row.label,
        code: row.code,
        expiresInHours: 168,
      };
      await tx`insert into host.grants(id,token_hash,label,scope,expires_at) values(${id},${row.token_hash},${row.label},${tx.json(scope)},now()+interval '7 days')`;
      await tx`update agent_bridge.connections set grant_id=${id},status='approved',approval=${tx.json(receipt)} where id=${pairing}`;
    });
  } finally {
    await sql.end();
  }
  await page.reload();
  await page.locator('.permission-receipt').waitFor();
  return { id, ...scope };
}
export async function chooseUpcomingRaces(page: Page, titles: string[]) {
  await page.getByText('Access boundaries', { exact: true }).click();
  const group = page.getByRole('group', { name: /Races to prepare/ });
  const checked = group.getByRole('checkbox', { checked: true });
  for (let n = await checked.count(); n > 0; n--) await checked.first().uncheck();
  for (const title of titles) await group.getByRole('checkbox', { name: title }).check();
}
