import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import {
  grantSummarySchema,
  planSchema,
  proposalDetailsSchema,
  type GrantSummary,
  type ProposalSummary,
} from '../../packages/contracts/src';
import { health } from '../fixtures/calendar';

import { savedRole } from '../fixtures/agent-roles';
import { projectRole } from '../../plugins/agent-bridge/role-policy';

const password = process.env.E2E_PASSWORD;
if (!password) throw new Error('E2E_PASSWORD is required for the isolated synthetic instance.');

test.use({ locale: 'fr-FR' });

const expiresAt = new Date(Date.now() + 3 * 86_400_000).toISOString();
const dayMonthYearTime = /\d{1,2} [A-Z][a-z]{2,3} \d{4}, \d{2}:\d{2}/;

test.beforeEach(async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('Password', { exact: true }).fill(password!);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Training calendar', exact: true })).toBeVisible();
});
test.afterEach(async ({ page }) => page.unrouteAll({ behavior: 'wait' }));

async function openAgentWorkspace(
  page: Page,
  state: { grants: GrantSummary[]; proposals: ProposalSummary[] },
) {
  await page.route('**/api/workspace?*', async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      json: {
        ...(await response.json()),
        ...state,
        pendingProposalsPage: { remaining: 0, nextBefore: null },
        agentArchives: {
          inactiveGrants: { remaining: 0, nextBefore: null },
          pastProposals: { remaining: 0, nextBefore: null },
        },
        changes: [],
      },
    });
  });
  await page.goto('/agent');
  await expect(page.getByRole('heading', { name: 'Agent workspace', exact: true })).toBeVisible();
}

test('a connected agent shows its expiry with the same date and time format in both places', async ({
  page,
}) => {
  const grant = grantSummarySchema.parse({
    id: randomUUID(),
    label: 'Synthetic reviewer',
    expiresAt,
    revoked: false,
    role: 'Plan',
    ...projectRole(savedRole('Plan'), { race: true, garmin: true, activities: true }),
  });
  await openAgentWorkspace(page, { grants: [grant], proposals: [] });
  await page.getByRole('tab', { name: 'Connected agents' }).click();
  const row = page.locator('.agent-connection-row').filter({ hasText: 'Synthetic reviewer' });
  const expiry = row.getByText(/^Expires /);
  await expect(expiry).toHaveText(new RegExp(`^Expires ${dayMonthYearTime.source}$`));
  const timestamp = (await expiry.innerText()).slice('Expires '.length);
  await row.getByRole('button', { name: 'Access details' }).click();
  await expect(row.getByText(/^Access expiry: /)).toHaveText(`Access expiry: ${timestamp}`);
});

test('a proposal to review shows when it must be applied by with the same date and time format, September included', async ({
  page,
}) => {
  const id = randomUUID();
  const septemberExpiry = '2026-09-15T14:24:00.000Z';
  const details = proposalDetailsSchema.parse({
    id,
    digest: 'a'.repeat(64),
    summary: 'One synthetic plan.',
    status: 'pending',
    warnings: [],
    createdAt: new Date().toISOString(),
    expiresAt: septemberExpiry,
    changes: [
      {
        entity: 'plan',
        id,
        before: null,
        after: planSchema.parse({
          id,
          revision: 1,
          title: 'Synthetic plan',
          startDate: '2026-11-16',
        }),
      },
    ],
  });
  const proposal: ProposalSummary = {
    ...details,
    affectedCount: 1,
    dateBounds: { from: '2026-11-16', to: '2026-11-16' },
  };
  await page.route('**/api/plugins/agent-bridge/details', (route) =>
    route.fulfill({ json: details }),
  );
  await page.route('**/api/plugins/agent-bridge/review', (route) =>
    route.fulfill({
      json: {
        id,
        expiresAt: septemberExpiry,
        applicability: 'ready',
        currentContextDigest: null,
        contextChanges: [],
        conflicts: [],
      },
    }),
  );
  await openAgentWorkspace(page, { grants: [], proposals: [proposal] });
  await page.getByRole('button', { name: /^Review .+ · / }).click();
  await expect(page.getByRole('dialog').locator('.proposal-expiration')).toHaveText(
    'Apply before 15 Sept 2026, 16:24',
  );
});

test('the offline details write both times with the same date and time format', async ({
  page,
}) => {
  await page.goto('/calendar');
  const footer = page.locator('.calendar-workspace footer');
  await expect(footer.getByText(/^Saved /)).toBeAttached();
  await footer.getByText('Offline details', { exact: true }).click();
  const details = footer.locator('details');
  await expect(details.getByText(/^Updated /)).toHaveText(
    new RegExp(`^Updated ${dayMonthYearTime.source}$`),
  );
  await expect(details.getByText(/^Offline access until /)).toHaveText(
    new RegExp(`^Offline access until ${dayMonthYearTime.source}$`),
  );
});

test('Health writes a count with a comma as the thousands separator', async ({ page }) => {
  const twoDaysAgo = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(
    new Date(Date.now() - 2 * 86_400_000),
  );
  await page.route('**/api/workspace?**', async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({
      response,
      json: {
        ...body,
        state: { ...body.state, health: [health(2000, twoDaysAgo, 'steps', 8000)] },
      },
    });
  });
  await page.goto('/health');
  await expect(
    page.locator('.health-metric').filter({ hasText: 'Daily steps' }).locator('strong'),
  ).toHaveText('8,000 steps');
  await page.getByLabel('Health metric').selectOption('steps');
  await expect(page.locator('.bar-value', { hasText: '8,000' })).toBeAttached();
  await expect(page.locator('[aria-label*=": 8,000"]')).toBeAttached();
});
