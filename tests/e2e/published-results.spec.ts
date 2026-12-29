import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import postgres from 'postgres';
import { test, expect, type Page } from '@playwright/test';
import { approveAgentLink } from './pair-agent';
import { ownerCommand, signIn } from './race-helpers';
import { standaloneAgent } from '../support/agent-cli';
import { isolatedDatabaseUrl } from '../support/test-database';
import { syntheticDay } from '../fixtures/historical';

const sql = postgres(isolatedDatabaseUrl('E2E_DATABASE_URL'), { max: 1, onnotice: () => {} });
test.afterAll(() => sql.end());
const date = '2024-06-08';
const url = 'https://timing.example.test/river/415';
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
async function create(page: Page, baseURL: string) {
  const id = randomUUID(),
    title = 'River 20 ' + id.slice(0, 5);
  await ownerCommand(page, baseURL, {
    action: 'event.create',
    values: { id, date, title, kind: 'race', raceType: 'road' },
  });
  return { id, title };
}
for (const theme of ['light', 'dark']) {
  test(
    'owner selects a source, verifies three standings, retries and corrects one field · ' + theme,
    async ({ page, baseURL }, info) => {
      await signIn(page, theme);
      const { id } = await create(page, baseURL!);
      const watch = {
        ...syntheticDay(date, 2).activities[0]!,
        id: randomUUID(),
        externalId: randomUUID(),
        distanceMeters: 20000,
        durationSeconds: 6000,
        title: 'River watch',
      };
      await sql`insert into activity_records.records(kind,id,revision,data) values('activity',${watch.id},1,${sql.json(watch)})`;
      const external: string[] = [];
      page.on('request', (req) => {
        if (req.url().includes('example.test')) external.push(req.url());
      });
      await page.goto('/races?race=' + id + '&tab=review');
      await page.getByText('Select a published result source').press('Enter');
      await page.getByLabel('Provider name').fill('River Timing');
      await page.getByLabel('Public results link').fill(url + '?token=redacted');
      await page.getByLabel('Course variant').fill('20 km');
      await page.getByLabel('My bib or runner ID').fill('415');
      await button(page, 'Confirm source and runner').click();
      await expect(page.getByRole('tabpanel', { name: 'Review' }).getByRole('alert')).toContainText(
        'public results link',
      );
      await page.getByLabel('Public results link').fill(url);
      await button(page, 'Confirm source and runner').click();
      await expect(page.getByText(/Selected source · River Timing/)).toBeVisible();
      await expect(button(page, 'Start the review')).toBeVisible();
      await button(page, 'Record result').press('Enter');
      const dialog = page.getByRole('dialog');
      await dialog.getByRole('radio', { name: 'Finished', exact: true }).check();
      await dialog.getByRole('checkbox', { name: /Use River Timing/ }).check();
      await dialog.getByLabel('Official time', { exact: true }).fill('1:39:50');
      await dialog.getByText('Placing and field sizes').press('Enter');
      const fill = async (label: string, value: string) =>
        dialog.getByLabel(label, { exact: true }).fill(value);
      for (const [label, value] of [
        ['Overall place', '48'],
        ['Overall field size', '600'],
        ['Gender classification', 'Men'],
        ['Gender place', '39'],
        ['Gender field size', '410'],
        ['Category label', 'M40'],
        ['Category place', '7'],
        ['Category field size', '92'],
      ] as const)
        await fill(label, value);
      await dialog.getByText('Published totals and course').click();
      await fill('Starters', '630');
      await fill('Finishers', '600');
      await dialog.getByText('Watch and race clocks').click();
      await dialog.getByRole('combobox', { name: 'Watch activity' }).selectOption(watch.id);
      await button(page, 'Save result').click();
      await expect(dialog.getByText('Watch minus official · +10 s')).toBeVisible();
      await expect(dialog.getByText(/Incomplete totals/)).toBeVisible();
      await expect
        .poll(() => dialog.evaluate((el) => el.scrollWidth - el.clientWidth))
        .toBeLessThanOrEqual(1);
      await page.route(
        '**/api/plugins/race-analysis/review-start',
        (route) =>
          route.fulfill({
            status: 503,
            json: { error: 'unavailable', message: 'Try saving again.' },
          }),
        { times: 1 },
      );
      await button(page, 'Confirm result').click();
      await expect(dialog.getByRole('alert')).toBeVisible();
      await button(page, 'Confirm result').click();
      await expect(dialog).toHaveCount(0);
      await page.reload();
      const result = page.getByLabel('Race result', { exact: true });
      for (const text of ['48 of 600', '39 of 410', '7 of 92', '+10 s'])
        await expect(result).toContainText(text);
      await page.getByText('Published details and sources').click();
      await expect(page.getByLabel('Published result')).toContainText('630');
      await button(page, 'Edit result').click();
      await fill('Official time', '1:40:00');
      await fill('Category label', 'Masters');
      await button(page, 'Save result').click();
      await expect(dialog.getByText('Watch minus official · 0 s')).toBeVisible();
      await dialog.getByRole('radio', { name: /Keep 1:39:50/ }).check();
      await expect(dialog.getByText('Watch minus official · +10 s')).toBeVisible();
      await dialog.getByRole('radio', { name: /Use Masters/ }).check();
      await page.screenshot({
        path: '.runtime/browser/published-conflict-' + info.project.name + '-' + theme + '.png',
      });
      await button(page, 'Confirm result').click();
      await expect(dialog).toHaveCount(0);
      await expect(result).toContainText('Masters');
      await expect(result).toContainText('1:39:50');
      await button(page, 'Edit result').click();
      await fill('Category label', 'M40');
      await button(page, 'Save result').click();
      await dialog.getByRole('radio', { name: /Use M40/ }).check();
      // Same keys, different values with no change event. Never reuse consent.
      await dialog.getByLabel('Category label', { exact: true }).evaluate((el) => {
        (el as HTMLInputElement).value = 'M45';
      });
      await button(page, 'Confirm result').click();
      await expect(dialog.getByRole('alert')).toContainText('The draft changed');
      await button(page, 'Save result').click();
      await expect(dialog.getByRole('radio', { name: /Use M45/ })).not.toBeChecked();
      await button(page, 'Cancel').click();
      // Bulk clearing does not emit a native change on each input.
      await button(page, 'Edit result').click();
      await dialog.getByRole('radio', { name: /Did not finish/ }).check();
      await button(page, 'Save result').click();
      await dialog.getByRole('radio', { name: /Use Did not finish/ }).check();
      await button(page, 'Clear official time and placing').click();
      await expect(button(page, 'Confirm result')).toHaveCount(0);
      await button(page, 'Save result').click();
      await expect(dialog.getByRole('radio', { name: /Keep 1:39:50/ })).toBeVisible();
      await expect(dialog.getByRole('radio', { name: /Keep Masters/ })).toBeVisible();
      await expect(dialog.getByRole('radio', { name: /Use Did not finish/ })).not.toBeChecked();
      await button(page, 'Cancel').click();
      await page.goto('/races?race=' + id + '&tab=overview');
      await expect(page.getByLabel('Published result')).toContainText('39 of 410 Men');
      await expect(page.getByLabel('Published result')).toContainText('7 of 92 Masters');
      expect(external).toEqual([]);
    },
  );
}

for (const allow of [false, true]) {
  test('standalone published result permission ' + allow, async ({ page, baseURL }, info) => {
    await signIn(page, 'light');
    const title = 'River 20 ' + randomUUID().slice(0, 5);
    const date = '2024-06-' + ((info.project.name === 'desktop' ? 10 : 20) + Number(allow));
    const editionId = ('tr 7 / North: ' + date + ' (20 km) #7 ').padEnd(120, '1');
    const variant = 'Along the river: north / south #7, course B (alternate) '.padEnd(120, 'X');
    const values = {
      draftRef: randomUUID(),
      title,
      date,
      raceType: 'road',
      variant,
      editionId,
      sourceUrl: url,
    };
    const request = async (operation: string, data: unknown) => {
      const response = await page.request.post('/api/plugins/race-analysis/' + operation, {
        headers: { Origin: baseURL! },
        data,
      });
      expect(response.ok(), await response.text()).toBe(true);
      return response.json();
    };
    const preview = (await request('past-races', { rows: [values] })).rows[0];
    const { raceId: id } = await request('create-past-race', {
      idempotencyKey: randomUUID(),
      values,
      contextDigest: preview.contextDigest,
      ...(preview.disposition === 'ambiguous' && { confirmedDistinct: true }),
    });
    const selection = {
      kind: 'directory',
      provider: 'River Timing',
      url,
      eventName: title,
      date,
      variant,
      editionRef: editionId,
      runnerRef: '415',
    };
    await page.goto('/races?race=' + id + '&tab=review');
    await page.getByText('Select a published result source').press('Enter');
    await page.getByLabel('Source type').selectOption(selection.kind);
    await page.getByLabel('Provider name').fill(selection.provider);
    await page.getByLabel('Public results link').fill(selection.url);
    await page.getByLabel('My bib or runner ID').fill(selection.runnerRef);
    await expect(page.getByLabel('Edition ID')).toHaveValue(editionId);
    await expect(page.getByLabel('Course variant')).toHaveValue(variant);
    await button(page, 'Confirm source and runner').click();
    await expect(page.getByText(/Selected source · River Timing/)).toBeVisible();
    await sql`delete from host.request_budgets where namespace='agent-enrollment'`;
    const agent = await standaloneAgent(baseURL!);
    const pairing = agent.invoke('connect', '--no-open', '--label', 'Published timing');
    let connected = false;
    try {
      await expect.poll(pairing.output).toContain('Approval code:');
      await page.goto(pairing.output().match(/Open: (http[^\s]+)/)![1]);
      if (!allow) await approveAgentLink(page, { role: 'Analyse' });
      else {
        await page.getByText('Access boundaries').click();
        await page.getByLabel('First race date').fill('2024-01-01');
        await button(page, 'Connect assistant').click();
      }
      expect(await pairing.done, pairing.output()).toBe(0);
      connected = true;
      await expect(page.locator('.permission-receipt')).toContainText(
        allow ? 'selected competitor references shared' : 'Analyse',
      );
      await writeFile(join(agent.home, 'read.json'), JSON.stringify({ raceIds: [id] }));
      const read = async () =>
        JSON.parse(await agent.success('race-history', '--file', 'read.json'));
      let digest = '0'.repeat(64);
      if (allow) {
        const row = (await read()).rows[0];
        expect(row.result.designation).toEqual(selection);
        digest = row.result.contextDigest;
      } else {
        const denied = agent.invoke('race-history', '--file', 'read.json');
        expect(await denied.done).not.toBe(0);
        expect(denied.output()).not.toContain(title);
        expect(denied.output()).not.toContain(selection.url);
      }
      const input = {
        idempotencyKey: randomUUID(),
        summary: 'Review published standings',
        contextDigest: digest,
        commands: [
          {
            action: 'raceResult.patch',
            raceId: id,
            source: { ...selection, checkedOn: date },
            values: {
              outcome: 'finished',
              officialSeconds: 5990,
              genderLabel: 'Men',
              genderRank: 39,
              genderFieldSize: 410,
            },
          },
        ],
      };
      await writeFile(join(agent.home, 'draft.json'), JSON.stringify(input));
      if (!allow) {
        for (const flags of [['--check'], []]) {
          const denied = agent.invoke('propose', ...flags, '--file', 'draft.json');
          expect(await denied.done).not.toBe(0);
          expect(denied.output()).toMatch(
            /outside the approved role|forbidden|no permission to submit/i,
          );
        }
        return;
      }
      const check = JSON.parse(await agent.success('propose', '--check', '--file', 'draft.json'));
      expect(check.raceResult.fields).toContainEqual({
        key: 'genderRank',
        before: null,
        after: 39,
      });
      const draft = JSON.parse(await agent.success('propose', '--file', 'draft.json'));
      await page.goto(draft.ownerPath);
      const modal = page.getByRole('dialog');
      await expect(modal).toContainText('Selected directory · River Timing');
      await expect(modal).toContainText('Runner 415');
      const ack = modal.getByRole('checkbox', {
        name: 'I confirm the selected source, runner and official facts.',
        exact: true,
      });
      await ack.check();
      await page.screenshot({
        path: '.runtime/browser/published-proposal-' + info.project.name + '.png',
      });
      await modal.getByRole('button', { name: 'Apply result', exact: true }).click();
      await expect(modal).toHaveCount(0);
      const result = (await read()).rows[0].result;
      expect(result).toMatchObject({
        genderRank: 39,
        genderFieldSize: 410,
        categoryRank: null,
        categoryLabel: null,
        evidence: [{ source: { ...selection, checkedOn: date } }],
      });
    } finally {
      if (connected) await agent.success('disconnect');
      else pairing.child.kill();
      await agent.dispose();
    }
  });
}
