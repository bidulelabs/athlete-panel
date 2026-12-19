import { randomUUID } from 'node:crypto';
import { expect, type APIRequestContext, type Page } from '@playwright/test';

export async function connectAgent(page: Page, request: APIRequestContext, label: string) {
  const origin = new URL(page.url()).origin;
  const owner = (operation: string, data: unknown) =>
    page.request.post(`/api/plugins/agent-bridge/${operation}`, {
      headers: { Origin: origin },
      data,
    });
  const access = await owner('grant', {
    label,
    version: 2,
    history: null,
    planning: { from: '2026-11-01', to: '2026-11-30' },
  });
  expect(access.ok()).toBe(true);
  const { token, grant } = await access.json();
  const headers = { Authorization: `Bearer ${token}` };
  const pending: string[] = [];
  return {
    pending,
    async submit(summary: string) {
      const context = await (await request.get('/api/agent/context', { headers })).json();
      const proposed = await request.post('/api/agent/propose', {
        headers,
        data: {
          summary,
          contextDigest: context.contextDigest,
          idempotencyKey: randomUUID(),
          commands: [
            {
              action: 'plan.create',
              values: { title: 'Synthetic waiting plan', startDate: '2026-11-03' },
            },
          ],
        },
      });
      expect(proposed.ok(), await proposed.text()).toBe(true);
      pending.push((await proposed.json()).id);
    },
    async disconnect() {
      for (const id of pending) expect((await owner('reject', { id })).ok()).toBe(true);
      expect((await owner('revoke', { id: grant.id })).ok()).toBe(true);
    },
  };
}
