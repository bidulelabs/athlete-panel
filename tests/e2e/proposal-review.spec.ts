import { randomUUID } from 'node:crypto';
import { expect, test, type Locator, type Page } from '@playwright/test';
import postgres from 'postgres';
import { isolatedDatabaseUrl } from '../support/test-database';
import { syntheticDay } from '../fixtures/historical';
import { pairBrowser } from './pair-agent';
import { signIn } from '../support/browser-login';

const password = process.env.E2E_PASSWORD;
if (!password) throw new Error('Isolated E2E_PASSWORD required.');

test.afterEach(async ({ page }) => {
  // Finish intercepted workspace reads before Playwright disposes their request context.
  await page.unrouteAll({ behavior: 'wait' });
});

test('a plan-only proposal shows its date before owner approval in both themes', async ({
  page,
  request,
}, info) => {
  await page.goto('/login');
  await page.getByLabel('Password', { exact: true }).fill(password!);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Training calendar', exact: true })).toBeVisible();
  const origin = new URL(page.url()).origin;
  const owner = (operation: string, data: unknown) =>
    page.request.post(`/api/plugins/agent-bridge/${operation}`, {
      headers: { Origin: origin },
      data,
    });
  const { token, grant } = await pairBrowser(page, { label: 'Synthetic plan date', role: 'Plan' });
  let proposalId: string | undefined;
  let appliedChangeId: string | undefined;
  try {
    const headers = { Authorization: `Bearer ${token}` };
    const context = await (await request.get('/api/agent/context', { headers })).json();
    const summary = `Plan date ${info.project.name} ${randomUUID()}`;
    const proposed = await request.post('/api/agent/propose', {
      headers,
      data: {
        summary,
        contextDigest: context.contextDigest,
        idempotencyKey: randomUUID(),
        commands: [
          {
            action: 'plan.create',
            values: { title: 'Synthetic dated plan', startDate: '2054-11-03' },
          },
        ],
      },
    });
    expect(proposed.ok(), await proposed.text()).toBe(true);
    proposalId = (await proposed.json()).id;
    await page.goto('/agent');
    await page
      .locator('.proposal-row')
      .filter({ hasText: summary })
      .getByRole('button', { name: /^Review .+ · / })
      .click();
    const dialog = page.getByRole('dialog');
    for (const theme of ['light', 'dark']) {
      await page.evaluate((value) => {
        document.documentElement.dataset.theme = value;
        document.documentElement.classList.toggle('dark', value === 'dark');
      }, theme);
      await expect(dialog.locator('.proposal-overview-dates')).toHaveText('3 Nov 2054');
      await expect(
        dialog.getByRole('button', { name: 'Apply 1 change', exact: true }),
      ).toBeEnabled();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
    }
    await expect(dialog.getByRole('checkbox')).toHaveCount(0);
    const appliedResponse = page.waitForResponse((r) => r.url().endsWith('/agent-bridge/apply'));
    await dialog.getByRole('button', { name: 'Apply 1 change' }).click();
    const applied = await appliedResponse;
    expect(applied.ok(), await applied.text()).toBe(true);
    appliedChangeId = (await applied.json()).id;
    await expect(page.getByRole('region', { name: 'Proposal result' })).toContainText(
      'Saved 1 change: 1 plan.',
    );
  } finally {
    if (appliedChangeId)
      expect(
        (await owner('undo', { id: appliedChangeId, idempotencyKey: randomUUID() })).ok(),
      ).toBe(true);
    else if (proposalId) expect((await owner('reject', { id: proposalId })).ok()).toBe(true);
    expect((await owner('revoke', { id: grant.id })).ok()).toBe(true);
  }
});

test('pending proposals are listed and applied or rejected ones sit under Past proposals', async ({
  page,
  request,
}, info) => {
  await page.goto('/login');
  await page.getByLabel('Password', { exact: true }).fill(password!);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Training calendar', exact: true })).toBeVisible();
  const origin = new URL(page.url()).origin;
  const owner = (operation: string, data: unknown) =>
    page.request.post(`/api/plugins/agent-bridge/${operation}`, {
      headers: { Origin: origin },
      data,
    });
  const { token, grant } = await pairBrowser(page, {
    label: 'Synthetic proposal list',
    role: 'Plan',
  });
  const headers = { Authorization: `Bearer ${token}` };
  const summarySuffix = `${info.project.name} ${randomUUID().slice(0, 6)}`;
  const propose = async (summary: string, startDate: string) => {
    const context = await (await request.get('/api/agent/context', { headers })).json();
    const proposed = await request.post('/api/agent/propose', {
      headers,
      data: {
        summary,
        contextDigest: context.contextDigest,
        idempotencyKey: randomUUID(),
        commands: [{ action: 'plan.create', values: { title: summary, startDate } }],
      },
    });
    expect(proposed.ok(), await proposed.text()).toBe(true);
    return proposed.json();
  };
  let pendingId: string | undefined;
  let appliedChangeId: string | undefined;
  try {
    const applied = await propose(`Applied ${summarySuffix}`, '2054-11-10');
    const applyResponse = await owner('apply', {
      id: applied.id,
      digest: applied.digest,
      idempotencyKey: randomUUID(),
    });
    expect(applyResponse.ok(), await applyResponse.text()).toBe(true);
    appliedChangeId = (await applyResponse.json()).id;
    const rejected = await propose(`Rejected ${summarySuffix}`, '2054-11-11');
    expect((await owner('reject', { id: rejected.id })).ok()).toBe(true);
    pendingId = (await propose(`Pending ${summarySuffix}`, '2054-11-12')).id;

    await page.goto('/agent');
    const pastSection = page.locator('details').filter({ hasText: 'Past proposals' });
    const rowFor = (summary: string) => page.locator('.proposal-row').filter({ hasText: summary });
    const pastRowFor = (summary: string) =>
      pastSection.locator('.proposal-row').filter({ hasText: summary });
    await expect(rowFor(`Pending ${summarySuffix}`)).toBeVisible();
    await expect(rowFor(`Pending ${summarySuffix}`).locator('.badge')).toHaveCount(0);
    await expect(pastRowFor(`Pending ${summarySuffix}`)).toHaveCount(0);
    for (const summary of [`Applied ${summarySuffix}`, `Rejected ${summarySuffix}`]) {
      await expect(rowFor(summary)).toHaveCount(1);
      await expect(pastRowFor(summary)).toBeHidden();
    }
    await pastSection.locator('summary').click();
    await expect(pastRowFor(`Applied ${summarySuffix}`)).toBeVisible();
    await pastRowFor(`Rejected ${summarySuffix}`)
      .getByRole('button', { name: 'View details', exact: true })
      .click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).not.toBeVisible();

    expect((await owner('undo', { id: appliedChangeId!, idempotencyKey: randomUUID() })).ok()).toBe(
      true,
    );
    appliedChangeId = undefined;
    await page.reload();
    await pastSection.locator('summary').click();
    await expect(pastRowFor(`Applied ${summarySuffix}`).locator('.badge')).toHaveText('Undone');
    await expect(pastRowFor(`Rejected ${summarySuffix}`).locator('.badge')).toHaveText('rejected');
    await pastRowFor(`Applied ${summarySuffix}`)
      .getByRole('button', { name: 'View details', exact: true })
      .click();
    await expect(page.getByRole('dialog').getByText('Undone', { exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).not.toBeVisible();

    await page.route('**/api/workspace?*', async (route) => {
      const response = await route.fetch();
      const envelope = await response.json();
      await route.fulfill({
        response,
        json: {
          ...envelope,
          proposals: envelope.proposals.filter(
            (proposal: { status: string }) => proposal.status !== 'pending',
          ),
        },
      });
    });
    await page.reload();
    await expect(page.getByRole('heading', { name: 'No proposals awaiting review' })).toBeVisible();
    await expect(rowFor(`Pending ${summarySuffix}`)).toHaveCount(0);
    await expect(pastSection.locator('summary')).toBeVisible();
    await pastSection.locator('summary').click();
    await expect(pastRowFor(`Rejected ${summarySuffix}`)).toBeVisible();
  } finally {
    if (pendingId) expect((await owner('reject', { id: pendingId })).ok()).toBe(true);
    if (appliedChangeId)
      expect(
        (await owner('undo', { id: appliedChangeId, idempotencyKey: randomUUID() })).ok(),
      ).toBe(true);
    expect((await owner('revoke', { id: grant.id })).ok()).toBe(true);
  }
});

test('owner reviews readable changes and applies the exact stored proposal', async ({
  page,
  request,
}, info) => {
  await page.goto('/login');
  await page.getByLabel('Password', { exact: true }).fill(password!);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Training calendar', exact: true })).toBeVisible();
  const origin = new URL(page.url()).origin,
    id = randomUUID(),
    summary = `Readable review ${info.project.name} ${id.slice(0, 6)}`;
  const owner = (operation: string, data: unknown) =>
    page.request.post('/api/plugins/' + operation, { headers: { Origin: origin }, data });
  const created = await owner('training/mutate', {
    idempotencyKey: randomUUID(),
    commands: [
      {
        action: 'workout.create',
        values: {
          id,
          title: 'Synthetic easy run',
          sport: 'running',
          schedule: { kind: 'independent', date: '2026-10-27' },
          durationSeconds: 1800,
        },
      },
    ],
  });
  expect(created.ok()).toBe(true);
  const { token, grant } = await pairBrowser(page, {
    label: 'Synthetic reviewer',
    workoutDates: { from: '2026-10-26', to: '2026-11-01' },
    injuries: { from: '2026-10-26', to: '2026-11-01' },
  });
  const sql = postgres(isolatedDatabaseUrl('E2E_DATABASE_URL'), { max: 1 });
  const run = {
    ...syntheticDay('2026-10-27', 1).activities[0]!,
    id: randomUUID(),
    externalId: randomUUID(),
    title: 'Run imported while planning',
  };
  try {
    const headers = { Authorization: `Bearer ${token}` };
    const context = await (await request.get('/api/agent/context', { headers })).json();
    const workout = context.context.workouts.find((value: { id: string }) => value.id === id);
    await sql`insert into activity_records.records(kind,id,revision,data) values('activity',${run.id},1,${sql.json(run)})`;
    const proposed = await request.post('/api/agent/propose', {
      headers,
      data: {
        contextDigest: context.contextDigest,
        idempotencyKey: randomUUID(),
        summary,
        commands: [
          {
            action: 'workout.update',
            id,
            expectedRevision: workout.revision,
            values: { durationSeconds: 2700, notes: '**Keep** an easy conversational effort.' },
          },
        ],
      },
    });
    expect(proposed.ok()).toBe(true);
    const stored = await proposed.json();
    expect(
      (
        await request.post('/api/plugins/agent-bridge/review', {
          headers: { Origin: origin },
          data: { id: stored.id, digest: stored.digest },
        })
      ).status(),
    ).toBe(401);
    expect(
      (
        await request.post('/api/plugins/agent-bridge/review', {
          headers: { ...headers, Origin: origin },
          data: { id: stored.id, digest: stored.digest },
        })
      ).status(),
    ).toBe(401);
    const addContext = (bodyPart: string) =>
      owner('training/mutate', {
        idempotencyKey: randomUUID(),
        commands: [
          {
            action: 'injury.create',
            values: { id: randomUUID(), bodyPart, startDate: '2026-10-27', endDate: '2026-10-27' },
          },
        ],
      });
    expect((await addContext('Synthetic review context')).ok()).toBe(true);
    await page.goto('/agent');
    await page
      .locator('.proposal-row')
      .filter({ hasText: summary })
      .getByRole('button', { name: /^Review .+ · / })
      .click();
    const dialog = page.getByRole('dialog');
    await dialog
      .getByRole('region', { name: 'Proposed edits' })
      .getByText('Synthetic easy run', { exact: true })
      .click();
    await expect(
      dialog
        .getByRole('region', { name: 'Proposed edits' })
        .getByRole('row')
        .filter({ hasText: 'Duration' }),
    ).toContainText('30 min');
    await expect(
      dialog
        .getByRole('region', { name: 'Proposed edits' })
        .getByRole('row')
        .filter({ hasText: 'Duration' }),
    ).toContainText('45 min');
    await expect(
      dialog
        .getByRole('region', { name: 'Proposed edits' })
        .getByRole('row')
        .filter({ hasText: 'Workout description' }),
    ).toContainText('**Keep** an easy conversational effort.');
    await expect(dialog.locator('.review-technical pre').first()).not.toBeVisible();
    await expect(dialog.getByRole('button', { name: /^Apply all \d+ changes?$/ })).toBeDisabled();
    await expect(
      dialog.getByRole('heading', { name: 'Already changed on your calendar' }),
    ).toBeVisible();
    await expect(
      dialog.getByRole('region', { name: 'Changed context' }).locator('details').first(),
    ).not.toHaveAttribute('open');
    await expect(dialog.getByRole('region', { name: 'Changed context' })).toContainText(run.title);
    await expect(dialog.getByRole('region', { name: 'Changed context' })).toContainText(
      'Synthetic review context',
    );
    for (const theme of ['dark', 'light']) {
      await page.evaluate((value) => {
        document.documentElement.dataset.theme = value;
        document.documentElement.classList.toggle('dark', value === 'dark');
      }, theme);

      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
    }
    await dialog.getByRole('checkbox').check();
    expect((await addContext('Synthetic context changed again')).ok()).toBe(true);
    const conflict = page.waitForResponse((value) => value.url().endsWith('/agent-bridge/apply'));
    await dialog.getByRole('button', { name: /^Apply all \d+ changes?$/ }).click();
    expect((await conflict).status()).toBe(409);
    await expect(dialog.getByRole('region', { name: 'Changed context' })).toContainText(
      'Synthetic context changed again',
    );
    await expect(dialog.getByRole('checkbox')).not.toBeChecked();
    await expect(dialog.getByRole('button', { name: /^Apply all \d+ changes?$/ })).toBeDisabled();
    await dialog.getByRole('checkbox').check();
    const applied = page.waitForRequest((value) => value.url().endsWith('/agent-bridge/apply'));
    await dialog.getByRole('button', { name: /^Apply all \d+ changes?$/ }).click();
    expect((await applied).postDataJSON()).toMatchObject({ id: stored.id, digest: stored.digest });
    await expect(dialog).not.toBeVisible();
    const updated = await (
      await page.request.get('/api/workspace?from=2026-10-26&to=2026-11-01')
    ).json();
    expect(
      updated.state.workouts.find((value: { id: string }) => value.id === id).durationSeconds,
    ).toBe(2700);
  } finally {
    await sql`delete from activity_records.records where kind='activity' and id=${run.id}`;
    await sql.end();
    await owner('agent-bridge/revoke', { id: grant.id });
    const state = await (
      await page.request.get('/api/workspace?from=2026-10-26&to=2026-11-01')
    ).json();
    const saved = state.state.workouts.find((value: { id: string }) => value.id === id);
    if (saved)
      await owner('training/mutate', {
        idempotencyKey: randomUUID(),
        commands: [{ action: 'workout.delete', id, expectedRevision: saved.revision }],
      });
  }
});

test('owner reviews a multi-week proposal one line per record, grouped by week', async ({
  page,
  request,
}, info) => {
  await page.goto('/login');
  await page.getByLabel('Password', { exact: true }).fill(password!);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Training calendar', exact: true })).toBeVisible();
  await page.route('**/api/workspace?*', async (route) => {
    const response = await route.fetch(),
      body = await response.json();
    body.state.profile.weekStartsOnPreference = 'monday';
    await route.fulfill({ response, json: body });
  });
  const origin = new URL(page.url()).origin,
    tag = randomUUID().slice(0, 6),
    summary = `Weekly review ${info.project.name} ${tag}`,
    planTitle = `Synthetic base block ${tag}`,
    [planId, intervalsId, longRunId, restId, noteId, movedId, removedId] = Array.from(
      { length: 7 },
      (): string => randomUUID(),
    );
  const owner = (operation: string, data: unknown) =>
    page.request.post('/api/plugins/' + operation, { headers: { Origin: origin }, data });
  const independentRun = (id: string, title: string, date: string, steps: unknown[] = []) => ({
    action: 'workout.create',
    values: {
      id,
      title,
      sport: 'running',
      schedule: { kind: 'independent', date },
      durationSeconds: 2400,
      steps,
    },
  });
  const timedStep = (kind: string, durationSeconds: number) => ({
    kind,
    durationSeconds,
    distanceMeters: null,
    target: null,
    notes: '',
  });
  let grantId: string | undefined, proposalId: string | undefined;
  try {
    expect(
      (
        await owner('training/mutate', {
          idempotencyKey: randomUUID(),
          commands: [
            independentRun(movedId, 'Synthetic moved run', '2027-03-02', [
              timedStep('warmup', 600),
              timedStep('cooldown', 300),
            ]),
            independentRun(removedId, 'Synthetic removed run', '2027-03-04'),
          ],
        })
      ).ok(),
    ).toBe(true);
    const { token, grant } = await pairBrowser(page, {
      label: 'Synthetic weekly reviewer',
      workoutDates: { from: '2027-03-01', to: '2027-03-21' },
    });
    grantId = grant.id;
    const headers = { Authorization: `Bearer ${token}` };
    const context = await (await request.get('/api/agent/context', { headers })).json();
    const revision = (id: string) =>
      context.context.workouts.find((value: { id: string }) => value.id === id).revision;
    const interval = (kind: string, durationSeconds: number) => ({
      kind,
      durationSeconds,
      distanceMeters: null,
      target: null,
      notes: '',
    });
    const proposed = await request.post('/api/agent/propose', {
      headers,
      data: {
        contextDigest: context.contextDigest,
        idempotencyKey: randomUUID(),
        summary,
        commands: [
          {
            action: 'plan.create',
            values: { id: planId, title: planTitle, startDate: '2027-03-02' },
          },
          {
            action: 'workout.create',
            values: {
              id: intervalsId,
              title: 'Synthetic intervals',
              sport: 'running',
              schedule: { kind: 'plan', planId, day: 1 },
              durationSeconds: 3600,
              distanceMeters: 10000,
              steps: [
                interval('warmup', 900),
                {
                  kind: 'repeat',
                  times: 5,
                  steps: [interval('work', 180), interval('recovery', 120)],
                },
                interval('cooldown', 600),
              ],
            },
          },
          {
            action: 'workout.create',
            values: {
              id: longRunId,
              title: 'Synthetic long run',
              sport: 'running',
              schedule: { kind: 'plan', planId, day: 12 },
              durationSeconds: 5400,
            },
          },
          {
            action: 'workout.create',
            values: {
              id: restId,
              title: 'Synthetic rest',
              kind: 'rest',
              sport: null,
              schedule: { kind: 'plan', planId, day: 4 },
            },
          },
          {
            action: 'note.create',
            values: {
              id: noteId,
              title: 'Synthetic travel note',
              body: 'Away for work.',
              schedule: { kind: 'independent', date: '2027-03-11' },
            },
          },
          {
            action: 'workout.update',
            id: movedId,
            expectedRevision: revision(movedId),
            values: {
              schedule: { kind: 'independent', date: '2027-03-10' },
              steps: [timedStep('warmup', 600)],
            },
          },
          { action: 'workout.delete', id: removedId, expectedRevision: revision(removedId) },
        ],
      },
    });
    expect(proposed.ok()).toBe(true);
    proposalId = (await proposed.json()).id;
    if (info.project.name === 'mobile') await page.setViewportSize({ width: 320, height: 740 });
    await page.goto('/agent');
    await page
      .locator('.proposal-row')
      .filter({ hasText: summary })
      .getByRole('button', { name: /^Review .+ · / })
      .click();
    const edits = page.getByRole('dialog').getByRole('region', { name: 'Proposed edits' });
    const week = (name: string) => edits.getByRole('region', { name, exact: true });
    const line = (title: string) =>
      edits.locator('details.proposal-diff').filter({
        has: page.locator('summary.proposal-diff-summary').getByText(title, { exact: true }),
      });
    await expect(edits.getByRole('region')).toHaveCount(3);
    await expect(week('Plans')).toContainText(planTitle);
    await expect(week('Plans')).toContainText('starts Tue 2 Mar');
    await expect(week('Plans').locator('.proposal-week-scan')).toHaveCount(0);
    const first = week('Week of 1 Mar 2027');
    const second = week('Week of 8 Mar 2027');
    const overview = page.getByRole('region', { name: 'Proposal overview' });
    await expect(overview.locator('.proposal-outcomes')).toHaveCount(0);
    await expect(overview.getByRole('heading', { name: /-week totals/ })).toHaveCount(0);
    await expect(edits.getByRole('heading', { name: '7 changes · 2 weeks' })).toBeVisible();
    await expect(first.locator('.proposal-week-duration')).toContainText(/1h 20m →\s+to 1h/);
    await expect(second.locator('.proposal-week-duration')).toContainText(/0m →\s+to 2h 10m/);
    await expect(edits.locator('.proposal-day-chart')).toHaveCount(0);
    await expect(edits.locator('details.proposal-diff')).toHaveCount(1);
    const mobile = info.project.name === 'mobile';
    const openWeek = async (group: Locator) => {
      const heading = group.locator('.proposal-week-heading');
      if (mobile) await heading.tap();
      else await heading.press('Enter');
    };
    await openWeek(first);
    await expect(first.locator('.proposal-week-heading')).toContainText('20m less training');
    await expect(second.locator('.proposal-week-duration')).toBeVisible();
    await expect(second.locator('.proposal-day-chart')).toHaveCount(0);
    await openWeek(second);
    await expect(second.locator('.proposal-week-heading')).toContainText('2h 10m more training');
    await expect(edits.locator('details.proposal-diff')).toHaveCount(7);
    await expect(edits.locator('.proposal-week-scan')).toHaveCount(2);
    const chart = first.getByRole('figure', { name: 'Planned minutes by day' });
    const nextChart = second.getByRole('figure', { name: 'Planned minutes by day' });
    const daily = first.getByRole('button', { name: 'Daily chart' });
    await expect(daily).toHaveAttribute('aria-expanded', 'false');
    await expect(chart).toBeHidden();
    await expect(nextChart).toBeHidden();
    if (mobile) await daily.tap();
    else await daily.press('Enter');
    await expect(chart).toBeVisible();
    await expect(nextChart).toBeHidden();
    await expect(chart.getByRole('button')).toHaveCount(7);
    const tuesday = chart.getByRole('button', { name: /Tue 2 Mar .*Current 40 → Proposed 60 min/ });
    if (mobile) await tuesday.tap();
    else await tuesday.press('Enter');
    await expect(chart.locator('figcaption')).toContainText('Current 40 → Proposed 60 min');
    await second.getByRole('button', { name: 'Daily chart' }).click();
    await expect(nextChart.getByRole('button')).toHaveCount(7);
    await expect(chart).toBeVisible();
    await daily.click();
    await expect(chart).toBeHidden();
    await expect(nextChart).toBeVisible();
    await first.getByRole('button', { name: 'Expand all' }).click();
    await expect(first.locator('details.proposal-diff[open]')).toHaveCount(3);
    await expect(second.locator('details.proposal-diff[open]')).toHaveCount(0);
    await first.getByRole('button', { name: 'Collapse all' }).click();
    await first.locator('.proposal-week-heading').click();
    await expect(first.locator('.proposal-week-duration')).toContainText(/1h 20m →\s+to 1h/);
    await expect(first.locator('.proposal-day-chart')).toHaveCount(0);
    await expect(second.locator('.proposal-day-chart')).toHaveCount(1);
    await first.locator('.proposal-week-heading').click();
    await expect(week('Week of 1 Mar 2027').locator('.proposal-diff-title')).toHaveText([
      'Synthetic intervals',
      'Synthetic removed run',
      'Synthetic rest',
    ]);
    await expect(week('Week of 8 Mar 2027').locator('.proposal-diff-title')).toHaveText([
      'Synthetic moved run',
      'Synthetic travel note',
      'Synthetic long run',
    ]);
    const intervalRow = line('Synthetic intervals');
    await expect(intervalRow.locator('.proposal-row-date')).toHaveText('Tue 2 Mar');
    await expect(intervalRow.locator('.proposal-row-meta')).toContainText('Running');
    await expect(intervalRow.locator('.proposal-row-value')).toContainText('1h · 10.0 km');
    await expect(line('Synthetic removed run').locator('.proposal-action')).toHaveText('Delete');
    await expect(week('Week of 1 Mar 2027').locator('.proposal-group-counts')).toContainText(
      '1 deletion',
    );
    await expect(line('Synthetic moved run').locator('.proposal-row-meta')).toContainText(
      'moved from 2 Mar',
    );
    await expect(line('Synthetic travel note').locator('.proposal-type')).toHaveText('Note');
    await edits.getByRole('button', { name: 'Find changes' }).click();
    const search = edits.getByLabel('Search changes');
    await search.fill('Synthetic travel note');
    await expect(edits.locator('.proposal-week-scan')).toHaveCount(1);
    await expect(second.locator('.proposal-week-load')).toContainText(/0m →\s+to 2h 10m/);
    await expect(page.getByRole('dialog').locator('.proposal-filter-scope')).toContainText(
      '6 hidden by filters. Apply includes all 7 changes.',
    );
    for (const query of ['2027-03-02', '2 Mar', 'Tue 2 Mar']) {
      await search.fill(query);
      await expect(edits.locator('.proposal-diff-title')).toHaveText([
        planTitle,
        'Synthetic intervals',
        'Synthetic moved run',
      ]);
    }
    for (const [query, title] of [
      ['Wed 10 Mar', 'Synthetic moved run'],
      ['4 Mar', 'Synthetic removed run'],
      ['11 Mar', 'Synthetic travel note'],
    ]) {
      await search.fill(query!);
      await expect(edits.locator('.proposal-diff-title')).toHaveText([title!]);
    }
    await search.fill('Mar');
    await expect(edits.locator('details.proposal-diff')).toHaveCount(7);
    await edits.getByRole('button', { name: 'Clear filters' }).click();
    await expect(edits.locator('.proposal-week-duration')).toHaveCount(2);
    await openWeek(first);
    await openWeek(second);
    await expect(edits.locator('details.proposal-diff')).toHaveCount(7);
    for (const details of await edits.locator('details.proposal-diff').all())
      await expect(details).not.toHaveAttribute('open');
    const intervals = line('Synthetic intervals');
    await expect(intervals.getByRole('table')).toBeHidden();
    await intervals.locator('summary.proposal-diff-summary').click();
    await expect(intervals.getByRole('row').filter({ hasText: 'Schedule · Plan' })).toContainText(
      planTitle,
    );
    await expect(intervals.getByRole('table')).not.toContainText(planId!);
    const repeatGroup = intervals.getByRole('row').filter({ hasText: 'Intervals · Step 2' });
    await expect(repeatGroup).toHaveCount(1);
    await expect(repeatGroup).toContainText('Repeat group, 5 times');
    const repeatGroupFields = repeatGroup.locator('.review-item-fields');
    await expect(repeatGroupFields.getByText('Repetitions', { exact: true })).toBeHidden();
    await repeatGroupFields.getByText('Show fields').click();
    await expect(repeatGroupFields.getByText('Repetitions', { exact: true })).toBeVisible();
    await expect(intervals.locator('.review-technical pre').first()).toBeHidden();
    const movedRun = line('Synthetic moved run');
    await movedRun.locator('summary.proposal-diff-summary').click();
    const removedStep = movedRun.getByRole('row').filter({ hasText: 'Intervals · Step 2' });
    await expect(removedStep).toHaveCount(1);
    const beforeCell = removedStep.getByRole('cell').first();
    const afterCell = removedStep.getByRole('cell').last();
    await expect(beforeCell).toContainText('Cool-down, 5 min');
    await expect(afterCell).toContainText('Not present');
    await expect(beforeCell.locator('.review-item-fields')).toHaveCount(1);
    await expect(afterCell.locator('.review-item-fields')).toHaveCount(0);
    await beforeCell.getByText('Show fields').click();
    await expect(beforeCell.getByText('Duration', { exact: true })).toBeVisible();
    for (const theme of ['dark', 'light']) {
      await page.evaluate((value) => {
        document.documentElement.dataset.theme = value;
      }, theme);

      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      expect(
        await page
          .getByRole('dialog')
          .evaluate((dialog) => dialog.scrollWidth <= dialog.clientWidth),
      ).toBe(true);
    }
  } finally {
    if (proposalId) await owner('agent-bridge/reject', { id: proposalId });
    if (grantId) await owner('agent-bridge/revoke', { id: grantId });
    const state = await (
      await page.request.get('/api/workspace?from=2027-03-01&to=2027-03-21')
    ).json();
    const commands = state.state.workouts
      .filter((value: { id: string }) => [movedId, removedId].includes(value.id))
      .map((value: { id: string; revision: number }) => ({
        action: 'workout.delete',
        id: value.id,
        expectedRevision: value.revision,
      }));
    if (commands.length) await owner('training/mutate', { idempotencyKey: randomUUID(), commands });
  }
});

test('instance status explains worker and backup problems', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('Password', { exact: true }).fill(password!);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Training calendar', exact: true })).toBeVisible();
  await page.route('**/api/workspace?*', async (route) => {
    const response = await route.fetch(),
      body = await response.json();
    body.operational = [
      { key: 'worker', value: { lastSeen: '2020-01-01T00:00:00Z' } },
      { key: 'backupAttempt', value: { state: 'failed' } },
    ];
    await route.fulfill({ response, json: body });
  });
  await page.goto('/plugins');
  await expect(page.getByText('Worker is not responding', { exact: true })).toBeVisible();
  await expect(page.getByText('Last backup attempt failed', { exact: true })).toBeVisible();
  await expect(page.getByText('The worker has stopped or failed.', { exact: false })).toBeVisible();
});

test('two changes on the same day show weekly planned load without a daily chart', async ({
  page,
  request,
}, info) => {
  await page.goto('/login');
  await page.getByLabel('Password', { exact: true }).fill(password!);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Training calendar', exact: true })).toBeVisible();
  const origin = new URL(page.url()).origin,
    runId = randomUUID(),
    summary = `Weekly load ${info.project.name} ${runId.slice(0, 6)}`;
  const owner = (operation: string, data: unknown) =>
    page.request.post('/api/plugins/' + operation, { headers: { Origin: origin }, data });
  const created = await owner('training/mutate', {
    idempotencyKey: randomUUID(),
    commands: [
      {
        action: 'workout.create',
        values: {
          id: runId,
          title: 'Synthetic load run',
          sport: 'running',
          schedule: { kind: 'independent', date: '2031-03-05' },
          durationSeconds: 3600,
          distanceMeters: 10000,
        },
      },
    ],
  });
  expect(created.ok()).toBe(true);
  const { token, grant } = await pairBrowser(page, {
    label: 'Synthetic weekly load',
    workoutDates: { from: '2031-03-03', to: '2031-03-09' },
  });
  let proposalId: string | undefined;
  try {
    const headers = { Authorization: `Bearer ${token}` };
    const context = await (await request.get('/api/agent/context', { headers })).json();
    const run = context.context.workouts.find((value: { id: string }) => value.id === runId);
    const proposed = await request.post('/api/agent/propose', {
      headers,
      data: {
        contextDigest: context.contextDigest,
        idempotencyKey: randomUUID(),
        summary,
        commands: [
          {
            action: 'workout.update',
            id: runId,
            expectedRevision: run.revision,
            values: { durationSeconds: 5400, distanceMeters: 15000 },
          },
          {
            action: 'workout.create',
            values: {
              title: 'Synthetic load ride',
              sport: 'cycling',
              schedule: { kind: 'independent', date: '2031-03-05' },
              durationSeconds: 7200,
              distanceMeters: 50000,
            },
          },
        ],
      },
    });
    expect(proposed.ok(), await proposed.text()).toBe(true);
    proposalId = (await proposed.json()).id;
    await page.goto('/agent');
    // A row opened before the review selects its layout would lose the user's click.
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    await page.route('**/api/plugins/agent-bridge/review', async (route) => {
      await gate;
      await route.continue();
    });
    const dialog = page.getByRole('dialog');
    try {
      await page
        .locator('.proposal-row')
        .filter({ hasText: summary })
        .getByRole('button', { name: /^Review .+ · / })
        .click();
      await expect(dialog.getByText('Checking proposal and current context…')).toBeVisible();
      await expect(dialog.locator('.proposal-diff')).toHaveCount(0);
    } finally {
      release();
    }
    const load = dialog.locator('.proposal-week-load');
    await expect(dialog.getByRole('heading', { name: '2 changes', exact: true })).toBeVisible();
    const preview = dialog.locator('.proposal-measures');
    await expect(preview).toContainText('Before 1 h');
    await expect(preview).toContainText('After 1 h 30 min');
    await expect(preview).toContainText('Before 10 km');
    await expect(preview).toContainText('After 15 km');
    await expect(load).toHaveCount(1);
    await expect(dialog.locator('.proposal-chart-toggle, .proposal-day-chart')).toHaveCount(0);
    await expect(dialog.locator('.proposal-outcomes')).toHaveCount(0);
    await expect(load).toContainText('Planned load, now to after proposal');
    await expect(load.getByText('Duration').locator('..')).toContainText(/1h →\s+to 3h 30m/);
    await expect(load.getByText('Running').locator('..')).toContainText(/10\.0 km →\s+to 15\.0 km/);
    await expect(load.getByText('Cycling').locator('..')).toContainText(/0\.0 km →\s+to 50\.0 km/);
    for (const theme of ['dark', 'light']) {
      await page.evaluate((value) => {
        document.documentElement.dataset.theme = value;
        document.documentElement.classList.toggle('dark', value === 'dark');
      }, theme);
      await load.scrollIntoViewIfNeeded();
      await expect(load).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
    }
  } finally {
    if (proposalId) await owner('agent-bridge/reject', { id: proposalId });
    await owner('agent-bridge/revoke', { id: grant.id });
    const state = await (
      await page.request.get('/api/workspace?from=2031-03-03&to=2031-03-09')
    ).json();
    const saved = state.state.workouts.find((value: { id: string }) => value.id === runId);
    if (saved)
      await owner('training/mutate', {
        idempotencyKey: randomUUID(),
        commands: [{ action: 'workout.delete', id: runId, expectedRevision: saved.revision }],
      });
  }
});

const syntheticWorkout = (
  id: string,
  title: string,
  date: string,
  durationSeconds: number,
  distanceMeters: number,
) => ({
  action: 'workout.create',
  values: {
    id,
    title,
    sport: 'running',
    schedule: { kind: 'independent', date },
    durationSeconds,
    distanceMeters,
  },
});

const swapAndStrength = (id: string) => [
  {
    action: 'workout.update',
    id,
    expectedRevision: 1,
    values: {
      title: 'Easy run',
      sport: 'running',
      durationSeconds: 2700,
      distanceMeters: 7000,
    },
  },
  {
    action: 'workout.create',
    values: {
      title: 'Lower-body strength',
      sport: 'fitness_equipment',
      sportSubgroup: 'strength_training',
      schedule: { kind: 'independent', date: '2038-02-16' },
      durationSeconds: 1500,
      exercises: [
        {
          name: 'Romanian deadlift',
          sets: 3,
          repetitions: '8',
          equipment: [{ equipmentId: 'dumbbells', quantity: 2, unitWeightKg: 8 }],
        },
        {
          name: 'Side plank',
          sets: 2,
          repetitions: '20 sec',
          loadKind: 'bodyweight',
          perSide: true,
        },
      ],
    },
  },
];

test('review a sport change and a strength prescription, then open the exact fields', async ({
  page,
  baseURL,
  isMobile,
}) => {
  if (isMobile) await page.setViewportSize({ width: 320, height: 740 });
  await signIn(page, isMobile ? 'dark' : 'light');
  const owner = (op: string, data: unknown) =>
    page.request.post('/api/plugins/' + op, { headers: { Origin: baseURL! }, data });
  const id = randomUUID();
  const ride = syntheticWorkout(id, 'Steady ride', '2038-02-10', 4800, 35000);
  ride.values.sport = 'cycling';
  await expect(
    await owner('training/mutate', { idempotencyKey: randomUUID(), commands: [ride] }),
  ).toBeOK();
  const { token, grant } = await pairBrowser(page, {
    label: 'Synthetic sport change',
    workoutDates: { from: '2038-02-08', to: '2038-02-21' },
  });
  const headers = { Authorization: 'Bearer ' + token };
  let pending: string | undefined;
  try {
    const read = await page.request.get('/api/agent/context', { headers });
    const { contextDigest } = await read.json();
    const draft = await page.request.post('/api/agent/propose', {
      headers,
      data: {
        contextDigest,
        idempotencyKey: randomUUID(),
        summary: 'Replace a ride and add strength',
        commands: swapAndStrength(id),
      },
    });
    await expect(draft).toBeOK();
    pending = (await draft.json()).id;
    await page.goto('/agent?proposal=' + pending);
    const dialog = page.getByRole('dialog', { name: 'Review proposed changes' });
    await expect(dialog.getByRole('heading', { name: '2 changes · 2 weeks' })).toBeVisible();
    await expect(dialog.locator('.proposal-week-duration')).toHaveCount(2);
    await expect(dialog.locator('.proposal-week-load')).toHaveCount(0);
    const rows = dialog.locator('.proposal-diff-summary');
    const open = async (target: Locator) => (isMobile ? target.tap() : target.press('Enter'));
    await open(dialog.locator('.proposal-week-heading').first());
    await expect(rows.first()).toContainText('Cycling → Running');
    await open(rows.first());
    const swap = dialog.getByRole('region', { name: 'Planned sport change' });
    await expect(swap).toContainText('Steady ride');
    await expect(swap).toContainText('Easy run');
    await expect(swap).toContainText('−35 min total');
    await expect(swap).toContainText('−35 km cycling');
    await expect(swap).toContainText('+7 km running');
    await open(dialog.locator('.proposal-week-heading').last());
    await expect(dialog.locator('.proposal-week-load')).toHaveCount(2);
    await expect(rows.last()).toContainText('2 exercises');
    await open(rows.last());
    const exercises = dialog.getByRole('table', { name: 'Exercises in Lower-body strength' });
    await expect(exercises.getByRole('row').nth(1)).toContainText('2 × 8 kg');
    await expect(exercises.getByRole('row').last()).toContainText('2 × 20 sec each side');
    await expect(exercises).toContainText('Bodyweight');
    await expect(dialog.locator('.proposal-exercises')).toContainText('Dumbbells');
    await open(dialog.locator('.proposal-all-fields > summary').last());
    await expect(dialog.getByRole('table', { name: 'Proposed field changes' })).toContainText(
      'Strength exercises',
    );
    for (const area of [
      dialog.locator('.proposal-edits-heading'),
      swap,
      exercises.locator('..'),
      dialog.locator('.proposal-review-body'),
    ])
      expect(await area.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await expect(dialog.getByRole('button', { name: 'Apply all 2 changes' })).toBeEnabled();
    await dialog.getByRole('button', { name: 'Review later' }).click();
  } finally {
    if (pending) await owner('agent-bridge/reject', { id: pending });
    await owner('agent-bridge/revoke', { id: grant.id });
    await owner('training/mutate', {
      idempotencyKey: randomUUID(),
      commands: [{ action: 'workout.delete', id, expectedRevision: 1 }],
    });
  }
});

async function reviewMovedWorkout(
  page: Page,
  destination: string,
  check: (dialog: Locator) => Promise<void>,
) {
  await signIn(page, 'light');
  const origin = new URL(page.url()).origin,
    runId = randomUUID(),
    summary = `Move run to ${destination} ${runId.slice(0, 6)}`;
  const owner = (operation: string, data: unknown) =>
    page.request.post('/api/plugins/' + operation, { headers: { Origin: origin }, data });
  const created = await owner('training/mutate', {
    idempotencyKey: randomUUID(),
    commands: [syntheticWorkout(runId, 'Synthetic moved run', '2032-03-03', 3600, 10000)],
  });
  expect(created.ok()).toBe(true);
  const { token, grant } = await pairBrowser(page, {
    label: 'Synthetic moved out',
    workoutDates: { from: '2032-03-01', to: '2032-03-31' },
  });
  let proposalId: string | undefined;
  try {
    const headers = { Authorization: `Bearer ${token}` };
    const context = await (await page.request.get('/api/agent/context', { headers })).json();
    const run = context.context.workouts.find((value: { id: string }) => value.id === runId);
    const proposed = await page.request.post('/api/agent/propose', {
      headers,
      data: {
        contextDigest: context.contextDigest,
        idempotencyKey: randomUUID(),
        summary,
        commands: [
          {
            action: 'workout.update',
            id: runId,
            expectedRevision: run.revision,
            values: { schedule: { kind: 'independent', date: destination } },
          },
        ],
      },
    });
    expect(proposed.ok(), await proposed.text()).toBe(true);
    proposalId = (await proposed.json()).id;
    await page.goto('/agent');
    await page
      .locator('.proposal-row')
      .filter({ hasText: summary })
      .getByRole('button', { name: /^Review .+ · / })
      .click();
    await check(page.getByRole('dialog', { name: 'Review proposed changes' }));
  } finally {
    if (proposalId) await owner('agent-bridge/reject', { id: proposalId });
    await owner('agent-bridge/revoke', { id: grant.id });
    const state = await (
      await page.request.get('/api/workspace?from=2032-03-01&to=2032-03-31')
    ).json();
    const saved = state.state.workouts.find((value: { id: string }) => value.id === runId);
    if (saved)
      await owner('training/mutate', {
        idempotencyKey: randomUUID(),
        commands: [{ action: 'workout.delete', id: runId, expectedRevision: saved.revision }],
      });
  }
}

test('moving one workout within a week offers a collapsed daily chart in the overview', async ({
  page,
  isMobile,
}) => {
  await reviewMovedWorkout(page, '2032-03-04', async (dialog) => {
    const overview = dialog.getByRole('region', { name: 'Proposal overview' });
    const toggle = overview.getByRole('button', { name: 'Daily chart' });
    const chart = overview.getByRole('figure', { name: 'Planned minutes by day' });
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(chart).toBeHidden();
    if (isMobile) {
      expect((await toggle.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await toggle.tap();
    } else await toggle.press('Enter');
    await expect(
      chart.getByRole('button', { name: /Wed 3 Mar .*Current 60 → Proposed 0 min/ }),
    ).toBeVisible();
    await expect(
      chart.getByRole('button', { name: /Thu 4 Mar .*Current 0 → Proposed 60 min/ }),
    ).toBeVisible();
  });
});

test('a workout moved out of its only week shows that week and the week it joins', async ({
  page,
}) => {
  await reviewMovedWorkout(page, '2032-03-17', async (dialog) => {
    const weeks = dialog.locator('.proposal-week');
    await expect(weeks).toHaveCount(2);
    await expect(weeks.first()).toContainText('1 workout moved out');
    await expect(weeks.locator('.proposal-week-duration')).toHaveCount(2);
    await expect(weeks.locator('.proposal-diff')).toHaveCount(0);
    await weeks.first().locator('.proposal-week-heading').click();
    await weeks.last().locator('.proposal-week-heading').click();
    await expect(weeks.first()).not.toContainText('Synthetic moved run');
    await expect(weeks.getByRole('button', { name: 'Daily chart', expanded: false })).toHaveCount(
      2,
    );
    await expect(weeks.locator('.proposal-day-chart:visible')).toHaveCount(0);
    await expect(weeks.first().locator('.proposal-day-chart button')).toHaveCount(7);
    await expect(
      weeks
        .first()
        .locator('.proposal-day-chart button[aria-label*="Current 60 → Proposed 0 min"]'),
    ).toHaveCount(1);
    await expect(
      weeks.last().locator('.proposal-day-chart button[aria-label*="Current 0 → Proposed 60 min"]'),
    ).toHaveCount(1);
    await expect(weeks.locator('details.proposal-diff')).toHaveCount(1);
    await expect(weeks.first().locator('.proposal-week-load')).toContainText(/1h →\s+to 0m/);
    await expect(weeks.first().locator('.proposal-week-load')).toContainText(
      /10\.0 km →\s+to 0\.0 km/,
    );
    await expect(weeks.last()).toContainText('Synthetic moved run');
    await expect(weeks.last().locator('.proposal-week-load')).toContainText(/0m →\s+to 1h/);
    await expect(weeks.last().locator('.proposal-week-load')).toContainText(
      /0\.0 km →\s+to 10\.0 km/,
    );
  });
});

test('the planned load includes workouts saved after the page loaded, before or after the agent read', async ({
  page,
  request,
}, info) => {
  await page.goto('/login');
  await page.getByLabel('Password', { exact: true }).fill(password!);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Training calendar', exact: true })).toBeVisible();
  const origin = new URL(page.url()).origin,
    runId = randomUUID(),
    laterId = randomUUID(),
    readId = randomUUID(),
    summary = `Saved later ${info.project.name} ${runId.slice(0, 6)}`;
  const owner = (operation: string, data: unknown) =>
    page.request.post('/api/plugins/' + operation, { headers: { Origin: origin }, data });
  const created = await owner('training/mutate', {
    idempotencyKey: randomUUID(),
    commands: [
      syntheticWorkout(runId, 'Synthetic saved run', '2033-03-02', 3600, 10000),
      syntheticWorkout(readId, 'Synthetic saved before read', '2033-03-04', 1800, 5000),
    ],
  });
  expect(created.ok()).toBe(true);
  const { token, grant } = await pairBrowser(page, {
    label: 'Synthetic saved later',
    workoutDates: { from: '2033-03-01', to: '2033-03-31' },
  });
  let proposalId: string | undefined;
  try {
    const headers = { Authorization: `Bearer ${token}` };
    const context = await (await request.get('/api/agent/context', { headers })).json();
    const run = context.context.workouts.find((value: { id: string }) => value.id === runId);
    const proposed = await request.post('/api/agent/propose', {
      headers,
      data: {
        contextDigest: context.contextDigest,
        idempotencyKey: randomUUID(),
        summary,
        commands: [
          {
            action: 'workout.update',
            id: runId,
            expectedRevision: run.revision,
            values: { durationSeconds: 5400 },
          },
        ],
      },
    });
    expect(proposed.ok(), await proposed.text()).toBe(true);
    proposalId = (await proposed.json()).id;
    await page.route('**/api/workspace?*', async (route) => {
      const response = await route.fetch(),
        body = await response.json();
      body.state.workouts = body.state.workouts.filter(
        (value: { id: string }) => value.id !== readId,
      );
      await route.fulfill({ response, json: body });
    });
    await page.goto('/agent');
    await expect(page.locator('.proposal-row').filter({ hasText: summary })).toBeVisible();
    const savedLater = await owner('training/mutate', {
      idempotencyKey: randomUUID(),
      commands: [syntheticWorkout(laterId, 'Synthetic saved later', '2033-03-03', 1800, 5000)],
    });
    expect(savedLater.ok()).toBe(true);
    await page
      .locator('.proposal-row')
      .filter({ hasText: summary })
      .getByRole('button', { name: /^Review .+ · / })
      .click();
    const load = page.getByRole('dialog').locator('.proposal-week-load');
    await expect(load).toContainText(/2h →\s+to 2h 30m/);
    await expect(
      page.getByRole('dialog').locator('.proposal-chart-toggle, .proposal-day-chart'),
    ).toHaveCount(0);
  } finally {
    if (proposalId) await owner('agent-bridge/reject', { id: proposalId });
    await owner('agent-bridge/revoke', { id: grant.id });
    const state = await (
      await page.request.get('/api/workspace?from=2033-03-01&to=2033-03-31')
    ).json();
    for (const id of [runId, laterId, readId]) {
      const saved = state.state.workouts.find((value: { id: string }) => value.id === id);
      if (saved)
        await owner('training/mutate', {
          idempotencyKey: randomUUID(),
          commands: [{ action: 'workout.delete', id, expectedRevision: saved.revision }],
        });
    }
  }
});

async function checkWeeklyProposalDialog(page: Page, ownerPath: string) {
  const dialog = page.getByRole('dialog');
  const evidence = dialog.getByRole('region', { name: 'Weekly evidence' });
  await expect(evidence.getByRole('link', { name: 'Calendar' })).toHaveAttribute(
    'href',
    '/calendar?date=2001-03-19',
  );
  await expect(evidence.getByRole('link', { name: 'Charts' })).toHaveAttribute('href', '/charts');
  await expect(dialog.locator('details.proposal-diff')).toHaveCount(2);
  const run = dialog.locator('details.proposal-diff').filter({ hasText: 'Easy run' });
  for (const theme of ['dark', 'light']) {
    await page.evaluate((value) => {
      document.documentElement.dataset.theme = value;
      document.documentElement.classList.toggle('dark', value === 'dark');
    }, theme);
    await run.locator('summary.proposal-diff-summary').focus();
    await page.keyboard.press('Enter');
    await expect(run).toHaveAttribute('open', '');
    await expect(run).toContainText('Steady run');
    await expect(dialog.getByRole('button', { name: 'Apply all 2 changes' })).toBeDisabled();
    expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await page.keyboard.press('Enter');
    await expect(run).not.toHaveAttribute('open', '');
  }
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  // A workspace can lose Charts after the server generated its evidence links.
  await page.route('**/api/workspace?*', async (route) => {
    const response = await route.fetch();
    const workspace = await response.json();
    workspace.plugins = workspace.plugins.map((p: { id: string }) =>
      p.id === 'charts' ? { ...p, enabled: false } : p,
    );
    await route.fulfill({ response, json: workspace });
  });
  await page.goto(ownerPath);
  await expect(evidence.getByRole('link', { name: 'Calendar' })).toBeVisible();
  await expect(evidence.getByRole('link', { name: 'Charts' })).toHaveCount(0);
  await expect(evidence).toContainText('No sessions recorded');
  await expect(evidence).not.toContainText('0 recorded');
}

test('weekly review links shared evidence and shows two keyboard-readable changes in both themes', async ({
  page,
  request,
  baseURL,
}) => {
  await page.goto('/login');
  await page.getByLabel('Password', { exact: true }).fill(password!);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Training calendar', exact: true })).toBeVisible();
  const owner = (op: string, data: unknown) =>
    page.request.post('/api/plugins/' + op, { headers: { Origin: baseURL! }, data });
  const targets = [
    {
      id: randomUUID(),
      sport: 'running',
      title: 'Steady run',
      date: '2031-04-03',
      durationSeconds: 3000,
    },
    {
      id: randomUUID(),
      sport: 'cycling',
      title: 'Ride',
      date: '2031-04-04',
      durationSeconds: 2700,
    },
  ];
  const setup = await owner('training/mutate', {
    idempotencyKey: randomUUID(),
    commands: targets.map(({ date, ...values }) => ({
      action: 'workout.create',
      values: { ...values, schedule: { kind: 'independent', date } },
    })),
  });
  expect(setup.ok(), await setup.text()).toBe(true);
  const history = {
    from: '2001-03-19',
    to: '2001-03-25',
    categories: ['training', 'activities'],
    weekStartsOn: 1,
  };
  const planning = { from: '2031-03-31', to: '2031-04-06' };
  const { token, grant } = await pairBrowser(page, { label: 'Weekly reviewer' });
  const headers = { Authorization: 'Bearer ' + token };
  let pending: string | undefined;
  try {
    const result = await request.post('/api/agent/weekly-review', {
      headers,
      data: { week: history.from, planningWeek: planning.from },
    });
    expect(result.ok(), await result.text()).toBe(true);
    const { weeklyEvidence } = await result.json();
    const { contextDigest } = await (
      await request.get('/api/agent/context', { headers, params: planning })
    ).json();
    const data = {
      contextDigest,
      weeklyEvidence,
      idempotencyKey: randomUUID(),
      summary: 'Ease up before the weekend race. Check effort during the warm-up.',
      commands: targets.map(({ id }, index) => ({
        action: 'workout.update',
        id,
        expectedRevision: 1,
        values: { durationSeconds: index ? 1200 : 1800, title: index ? 'Easy spin' : 'Easy run' },
      })),
    };
    const check = await request.post('/api/agent/propose-check', { headers, data });
    expect(check.ok(), await check.text()).toBe(true);
    expect((await check.json()).weekly.changes).toHaveLength(2);
    const proposed = await request.post('/api/agent/propose', { headers, data });
    expect(proposed.ok(), await proposed.text()).toBe(true);
    const { id, ownerPath } = await proposed.json();
    pending = id;
    await page.goto(ownerPath);
    await checkWeeklyProposalDialog(page, ownerPath);
  } finally {
    if (pending) await owner('agent-bridge/reject', { id: pending });
    await owner('agent-bridge/revoke', { id: grant.id });
    expect(
      (
        await owner('training/mutate', {
          idempotencyKey: randomUUID(),
          commands: targets.map(({ id }) => ({
            action: 'workout.delete',
            id,
            expectedRevision: 1,
          })),
        })
      ).ok(),
    ).toBe(true);
  }
});
