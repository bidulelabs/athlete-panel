import { expect, type APIRequestContext, type Page } from '@playwright/test';
import {
  agentConnectionStartedSchema,
  pairingRoleSchema,
  agentConnectionStatusSchema,
  rolePreviewSchema,
} from '@athlete-panel/contracts';
import type { z } from 'zod';
import postgres from 'postgres';
import { isolatedDatabaseUrl } from '../support/test-database';

type Selection = Partial<
  Omit<z.input<typeof pairingRoleSchema>, 'kind' | 'terms' | 'id' | 'reviewedAt'>
>;

// Browser shards share a synthetic database. Keep their setup outside each
// other's enrollment budget without changing the app's rate limits.
export async function resetEnrollment() {
  const sql = postgres(isolatedDatabaseUrl('E2E_DATABASE_URL'), { max: 1, onnotice: () => {} });
  try {
    await sql`delete from host.request_budgets where namespace='agent-enrollment'`;
  } finally {
    await sql.end();
  }
}

export async function approvePairing(
  page: Page,
  pending: { id: string; code: string },
  selection: Selection = {},
) {
  const owner = async (operation: string, data: unknown) => {
    const response = await page.request.post('/api/plugins/agent-bridge/' + operation, {
      headers: { Origin: new URL(page.url()).origin },
      data,
    });
    await expect(response).toBeOK();
    return response.json();
  };
  const { id, code } = pending;
  const request = agentConnectionStatusSchema.parse(await owner('connection', { id }));
  expect(request.status).toBe('pending');
  const choice = pairingRoleSchema.parse({
    kind: 'pair',
    id,
    reviewedAt: request.reviewedAt,
    terms: 1,
    label: request.label,
    role: 'Full coaching',
    expiresInHours: 720,
    weekStartsOn: 1,
    ...selection,
  });
  const { review } = rolePreviewSchema.parse(await owner('preview-role', choice));
  const result = agentConnectionStatusSchema.parse(
    await owner('approve-connection', { choice, code, review }),
  );
  expect(result.status).toBe('approved');
  expect(result.role).toBe(choice.role);
  expect(result.grant).not.toBeNull();
  return result.grant!;
}

export const agentProtocolHeaders = { 'X-Athlete-Panel-Protocol': '1' };

export async function startPairing(request: APIRequestContext, label: string) {
  const response = await request.post('/api/agent/connect', {
    headers: agentProtocolHeaders,
    data: { label },
  });
  await expect(response).toBeOK();
  return agentConnectionStartedSchema.parse(await response.json());
}

export async function pairBrowser(page: Page, selection: Selection & { label: string }) {
  await resetEnrollment();
  const pending = await startPairing(page.request, selection.label);
  const grant = await approvePairing(page, pending, selection);
  return { grant, token: pending.token };
}

export async function approveAgentLink(page: Page, selection: Selection) {
  const field = page.getByLabel('Approval code', { exact: true });
  await expect(field).toHaveValue(/^[A-F0-9]{4}-[A-F0-9]{4}$/);
  const id = new URL(page.url()).searchParams.get('connect')!;
  const grant = await approvePairing(page, { id, code: await field.inputValue() }, selection);
  await page.reload();
  await expect(page.locator('.permission-receipt')).toBeVisible();
  return grant;
}

export async function chooseUpcomingRaces(page: Page, titles: string[]) {
  await page.getByText('Access boundaries', { exact: true }).click();
  const group = page.getByRole('group', { name: /Races to prepare/ });
  const checked = group.getByRole('checkbox', { checked: true });
  for (let n = await checked.count(); n > 0; n--) await checked.first().uncheck();
  for (const title of titles) await group.getByRole('checkbox', { name: title }).check();
}
