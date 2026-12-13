import { randomUUID } from 'node:crypto';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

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

async function openCalendarWithFakeClock(page: Page) {
  await page.goto('/login');
  await page.getByLabel('Password', { exact: true }).fill(password!);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Training calendar', exact: true })).toBeVisible();
  await page.clock.install();
  await page.goto('/calendar');
  await expect(page.getByRole('heading', { name: 'Training calendar', exact: true })).toBeVisible();
}

async function holdFirstCountRead(page: Page) {
  let markHeld!: () => void;
  let release!: () => void;
  let markDelivered!: () => void;
  const held = new Promise<void>((resolve) => (markHeld = resolve));
  const released = new Promise<void>((resolve) => (release = resolve));
  const delivered = new Promise<void>((resolve) => (markDelivered = resolve));
  let taken = false;
  await page.route('**/api/workspace?**', async (route) => {
    const { searchParams } = new URL(route.request().url());
    if (taken || searchParams.get('from') !== searchParams.get('to')) return route.fallback();
    taken = true;
    const response = await route.fetch();
    markHeld();
    await released;
    await route.fulfill({ response });
    markDelivered();
  });
  return { held, release, delivered };
}

async function connectAgent(page: Page, request: APIRequestContext, label: string) {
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

test('the Agent workspace link says how many proposals wait and stops once one is reviewed', async ({
  page,
  request,
}, info) => {
  await openCalendarWithFakeClock(page);
  const waitingBefore = await proposalsWaiting(page);
  const agent = await connectAgent(page, request, 'Synthetic waiting dot');
  try {
    const summary = `Waiting dot ${info.project.name} ${randomUUID().slice(0, 6)}`;
    await agent.submit(summary);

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
      .getByRole('button', { name: /^Review .+ · / })
      .click();
    await page.getByRole('dialog').getByRole('button', { name: 'Reject proposal' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Confirm rejection' }).click();
    await expect(page.getByRole('alertdialog')).toBeHidden();
    await expect(page.getByRole('dialog')).toBeHidden();
    await expect(page.getByRole('status').filter({ hasText: '1 proposal rejected' })).toBeVisible();
    agent.pending.length = 0;
    await expect.poll(() => proposalsWaiting(page)).toBe(waitingBefore);
    await page.reload();
    await expect.poll(() => proposalsWaiting(page)).toBe(waitingBefore);
  } finally {
    await agent.disconnect();
  }
});

test('the count follows new proposals while Agent workspace stays open and keeps its loaded list', async ({
  page,
  request,
}, info) => {
  await openCalendarWithFakeClock(page);
  const agent = await connectAgent(page, request, 'Synthetic waiting dot on Agent');
  try {
    const first = `Waiting dot first ${info.project.name} ${randomUUID().slice(0, 6)}`;
    await agent.submit(first);
    await proposalsWaiting(page);
    await page.getByRole('link', { name: 'Agent workspace', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Agent workspace', exact: true })).toBeVisible();
    const row = page.locator('.proposal-row').filter({ hasText: first });
    await expect(row).toBeVisible();
    const waitingBefore = await proposalsWaiting(page);

    await agent.submit(`Waiting dot second ${info.project.name} ${randomUUID().slice(0, 6)}`);
    await page.clock.fastForward(31_000);
    await expect.poll(() => proposalsWaiting(page)).toBe(waitingBefore + 1);
    await expect(row).toBeVisible();
    await expect(page).toHaveURL(/\/agent$/);
  } finally {
    await agent.disconnect();
  }
});

test('a count read that started before the last review cannot bring the dot back', async ({
  page,
  request,
}, info) => {
  await openCalendarWithFakeClock(page);
  const waitingBefore = await proposalsWaiting(page);
  const agent = await connectAgent(page, request, 'Synthetic stale count');
  try {
    const summary = `Waiting dot stale ${info.project.name} ${randomUUID().slice(0, 6)}`;
    await agent.submit(summary);
    const staleRead = await holdFirstCountRead(page);
    await page.clock.fastForward(31_000);
    await staleRead.held;

    await proposalsWaiting(page);
    await page.getByRole('link', { name: 'Agent workspace', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Agent workspace', exact: true })).toBeVisible();
    await page
      .locator('.proposal-row')
      .filter({ hasText: summary })
      .getByRole('button', { name: /^Review .+ · / })
      .click();
    await page.getByRole('dialog').getByRole('button', { name: 'Reject proposal' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Confirm rejection' }).click();
    await expect(page.getByRole('alertdialog')).toBeHidden();
    await expect(page.getByRole('dialog')).toBeHidden();
    await expect(page.getByRole('status').filter({ hasText: '1 proposal rejected' })).toBeVisible();
    agent.pending.length = 0;
    await expect.poll(() => proposalsWaiting(page)).toBe(waitingBefore);

    staleRead.release();
    await staleRead.delivered;
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
    expect(await proposalsWaiting(page)).toBe(waitingBefore);
  } finally {
    await agent.disconnect();
  }
});
