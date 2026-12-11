import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';

const password = process.env.E2E_PASSWORD;
if (!password) throw new Error('Isolated E2E_PASSWORD required.');

async function proposalsWaiting(page: Page) {
  const link = page.getByRole('link', { name: 'Agent workspace', exact: true });
  const opener = page.getByRole('button', { name: 'Open navigation', exact: true });
  if (!(await link.isVisible()) && (await opener.isVisible())) await opener.click();
  await expect(link).toBeVisible();
  const description = await link.evaluate(
    (element) =>
      document.getElementById(element.getAttribute('aria-describedby') ?? '')?.textContent ?? '',
  );
  return Number.parseInt(description, 10) || 0;
}

test('the Agent workspace link says how many proposals wait and stops once one is reviewed', async ({
  page,
  request,
}, info) => {
  await page.goto('/login');
  await page.getByLabel('Password', { exact: true }).fill(password!);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Training calendar', exact: true })).toBeVisible();
  const origin = new URL(page.url()).origin;
  await page.clock.install();
  await page.goto('/calendar');
  await expect(page.getByRole('heading', { name: 'Training calendar', exact: true })).toBeVisible();
  const owner = (operation: string, data: unknown) =>
    page.request.post(`/api/plugins/agent-bridge/${operation}`, {
      headers: { Origin: origin },
      data,
    });
  const waitingBefore = await proposalsWaiting(page);
  const access = await owner('grant', {
    label: 'Synthetic waiting dot',
    version: 2,
    history: null,
    planning: { from: '2026-11-01', to: '2026-11-30' },
  });
  expect(access.ok()).toBe(true);
  const { token, grant } = await access.json();
  let proposalId: string | undefined;
  try {
    const headers = { Authorization: `Bearer ${token}` };
    const context = await (await request.get('/api/agent/context', { headers })).json();
    const summary = `Waiting dot ${info.project.name} ${randomUUID().slice(0, 6)}`;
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
    proposalId = (await proposed.json()).id;

    await page.clock.fastForward(31_000);
    await expect.poll(() => proposalsWaiting(page)).toBe(waitingBefore + 1);
    const link = page.getByRole('link', { name: 'Agent workspace', exact: true });
    await expect(link).toHaveAccessibleDescription(/waiting for review$/);
    await expect(link.locator('.nav-dot')).toBeVisible();

    await link.click();
    await expect(page.getByRole('heading', { name: 'Agent workspace', exact: true })).toBeVisible();
    await page
      .locator('.proposal-row')
      .filter({ hasText: summary })
      .getByRole('button', { name: 'Review', exact: true })
      .click();
    await page.getByRole('dialog').getByRole('button', { name: 'Reject proposal' }).click();
    await expect(page.getByRole('dialog')).toBeHidden();
    proposalId = undefined;
    await expect.poll(() => proposalsWaiting(page)).toBe(waitingBefore);
    await page.reload();
    await expect.poll(() => proposalsWaiting(page)).toBe(waitingBefore);
  } finally {
    if (proposalId) expect((await owner('reject', { id: proposalId })).ok()).toBe(true);
    expect((await owner('revoke', { id: grant.id })).ok()).toBe(true);
  }
});
