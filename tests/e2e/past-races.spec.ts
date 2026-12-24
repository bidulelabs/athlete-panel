import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test, expect, type Page } from '@playwright/test';
import postgres from 'postgres';
import { demoProfileDate } from '../../scripts/lib/demo-plan';
import { syntheticDay } from '../fixtures/historical';
import { standaloneAgent } from '../support/agent-cli';
import { isolatedDatabaseUrl } from '../support/test-database';
import { signIn, ownerCommand } from './race-helpers';

const sql = postgres(isolatedDatabaseUrl('E2E_DATABASE_URL'), { max: 1, onnotice: () => {} });
test.afterAll(() => sql.end());
const btn = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const shot = async (page: Page, name: string) =>
  page.screenshot({ path: '.runtime/browser/past-races-' + name + '.png' });
async function unusedDays() {
  const rows = await sql<
    { date: string }[]
  >`select d::date::text as date from generate_series('2010-01-01'::date,'2018-12-31'::date,'1 day'::interval) d where not exists(select 1 from training.records where kind='event' and data->>'date'=d::date::text) and not exists(select 1 from activity_records.records where kind='activity' and data->>'localDate'=d::date::text) order by d limit 5`;
  return () => rows.shift()!.date;
}
for (const theme of ['light', 'dark']) {
  test(
    'preview a mixed past-race list, recover and create only chosen races in ' + theme,
    async ({ page, baseURL }, info) => {
      await signIn(page, theme);
      const tag = randomUUID().slice(0, 6);
      const existing = 'Amber ' + tag,
        first = 'Canal ' + tag,
        manual = 'Harbor ' + tag;
      const newDate = await unusedDays();
      const day = newDate(),
        other = newDate(),
        earlier = newDate(),
        conflict = newDate();
      await ownerCommand(page, baseURL!, {
        action: 'event.create',
        values: { title: existing, kind: 'race', date: earlier, raceType: 'road' },
      });
      for (const n of [10, 20])
        await ownerCommand(page, baseURL!, {
          action: 'event.create',
          values: {
            title: 'Park ' + tag + ' ' + n,
            kind: 'race',
            date: conflict,
            raceType: 'trail',
          },
        });
      const run = {
        ...syntheticDay(day, 15).activities[0]!,
        id: randomUUID(),
        externalId: randomUUID(),
        title: 'Recorded run ' + tag,
      };
      await sql`insert into activity_records.records(kind,id,revision,data) values('activity',${run.id},1,${sql.json(run)})`;
      const outgoing: string[] = [];
      page.on('request', (req) => {
        if (/example\.test|garmin\//.test(req.url())) outgoing.push(req.url());
      });
      await page.goto('/races?history=1&search=' + tag);
      await btn(page, 'Add past race').press('Enter');
      const dialog = page.getByRole('dialog', { name: 'Add past race' });
      await dialog.getByRole('button', { name: 'Paste a list' }).press('Enter');
      const raw = [
        day + ',' + first + ',road,5,0,https://example.test/athlete/results,A-' + tag,
        other + ',' + manual + ',trail',
        earlier + ',' + existing + ',road',
        '2024-02-31,Wrong day,trail',
        conflict + ',Park ' + tag + ',trail',
      ].join('\n');
      await dialog.getByLabel('Results table', { exact: false }).fill(raw);
      await page.route('**/api/plugins/race-analysis/past-races', (r) => r.abort(), { times: 1 });
      await btn(page, 'Preview entries').click();
      await expect(dialog.getByRole('alert')).toBeVisible();
      await expect(dialog.locator('textarea')).toHaveValue(raw);
      await btn(page, 'Retry preview').click();
      await expect(dialog.locator('article header strong')).toHaveText([
        'New race',
        'New race',
        'Existing race',
        'Invalid row',
        'Check identity',
      ]);
      await expect(dialog.getByRole('link', { name: /Reuse/ }).first()).toHaveAttribute(
        'target',
        '_blank',
      );
      const failed = dialog.getByRole('article', { name: 'Wrong day' });
      await failed.getByRole('button', { name: 'Correct' }).click();
      await expect(dialog.getByText(/Original row · 2024-02-31/)).toBeVisible();
      await dialog.getByLabel('Race date', { exact: true }).fill(newDate());
      await btn(page, 'Preview entries').click();
      await failed.getByRole('button', { name: 'Skip' }).click();
      await expect(failed).toContainText('Skipped');
      const one = dialog.getByRole('article', { name: first });
      await one.getByRole('checkbox').click();
      await expect(one.getByRole('checkbox')).toBeChecked();
      await one.getByRole('button', { name: 'Review creation' }).press('Enter');
      await expect(one.getByRole('checkbox')).toBeChecked();
      const confirm = one.getByRole('button', { name: 'Confirm creation' });
      await confirm.scrollIntoViewIfNeeded();
      await shot(page, info.project.name + '-' + theme + '-confirm');
      await page.route('**/api/plugins/race-analysis/create-past-race', (r) => r.abort(), {
        times: 1,
      });
      await confirm.click();
      await expect(dialog.getByRole('alert')).toBeVisible();
      await btn(page, 'Retry preview').click();
      await expect(dialog.locator('article')).toHaveCount(5);
      for (const name of [first, manual]) {
        const target = dialog.getByRole('article', { name });
        await target.getByRole('button', { name: 'Review creation' }).click();
        await target.getByRole('button', { name: 'Confirm creation' }).click();
        await expect(target).toContainText('Created');
      }
      await expect(dialog.getByRole('button', { name: 'Undo creation' })).toHaveCount(2);
      expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThan(2);
      expect(outgoing).toEqual([]);
      const overview = await one.getByRole('link', { name: 'Overview' }).getAttribute('href');
      await btn(page, 'Done').click();
      await page.goto(overview!);
      await expect(page.getByRole('region', { name: 'Race overview' })).toContainText(
        'Awaiting result',
      );
      const records =
        await sql`select data from training.records where kind='event' and data->'pastRace' is not null and data->>'title' like ${'%' + tag}`;
      expect(records).toHaveLength(2);
      expect(records.map((e) => e.data.date).sort()).toEqual([day, other].sort());
      await page.goto('/races?history=1&fromRun=' + run.id);
      await expect(dialog.getByLabel('Race name', { exact: true })).toHaveValue(run.title);
      await expect(dialog).toContainText('Remove recording evidence');
      await page.keyboard.press('Escape');
    },
  );
}
for (const allow of [false, true]) {
  test(
    allow
      ? 'approved historical creation via standalone CLI and exact owner confirmation'
      : 'read-only standalone CLI denies historical creation',
    async ({ page, baseURL }, info) => {
      await signIn(page, allow ? 'light' : 'dark');
      await sql`delete from host.request_budgets where namespace='agent-enrollment'`;
      const agent = await standaloneAgent(baseURL!);
      const pairing = agent.invoke(
        'connect',
        '--no-open',
        '--label',
        'Past race ' + randomUUID().slice(0, 5),
      );
      let connected = false;
      try {
        await expect.poll(pairing.output).toContain('Approval code:');
        await page.goto(pairing.output().match(/Open: (http[^\s]+)/)![1]);
        await page.getByText('Customize permissions', { exact: true }).click();
        await page.getByText('Shared data', { exact: true }).click();
        const manage = page.getByRole('checkbox', { name: 'Manage past races', exact: true });
        // January 1 has no earlier day in the preset. The owner can still share an older year.
        const checkPreset = async () => {
          if (demoProfileDate().endsWith('-01-01')) await expect(manage).toHaveCount(0);
          else await expect(manage).toBeChecked();
        };
        await checkPreset();
        if (await manage.count()) await manage.uncheck();
        await btn(page, 'Reset to recommended permissions').click();
        await checkPreset();
        await page.getByRole('radio', { name: /^Analyse/ }).check();
        await expect(manage).toHaveCount(0);
        await page.getByRole('radio', { name: /^Full coaching/ }).check();
        await checkPreset();
        const day = (await unusedDays())(),
          title = 'Tamarisk ' + randomUUID().slice(0, 6);
        await page.getByLabel('First race date', { exact: true }).fill('2009-01-01');
        await manage.uncheck();
        if (allow) {
          await manage.check();
          await page
            .getByLabel('First date for new past races', { exact: true })
            .fill('2010-01-01');
          await page.getByLabel('First race date', { exact: true }).fill('2008-01-01');
          await expect(
            page.getByLabel('First date for new past races', { exact: true }),
          ).toHaveValue('2010-01-01');
          await shot(page, info.project.name + '-permission');
        }
        await btn(page, 'Connect assistant').click();
        expect(await pairing.done, pairing.output()).toBe(0);
        connected = true;
        await expect(page.locator('.permission-receipt')).toContainText(
          allow ? 'Manage past races' : 'Past race creation excluded',
        );
        const value = { draftRef: randomUUID(), title, raceType: 'road', date: day };
        await writeFile(join(agent.home, 'rows.json'), JSON.stringify({ rows: [value] }));
        const read = async () =>
          JSON.parse(await agent.success('past-races', '--file', 'rows.json'));
        await writeFile(
          join(agent.home, 'bad.json'),
          JSON.stringify({ rows: [{ ...value, date: '2024-02-31' }] }),
        );
        const malformed = agent.invoke('past-races', '--file', 'bad.json');
        expect(await malformed.done).not.toBe(0);
        const check = await read();
        const row = check.rows[0];
        expect(row.disposition).toBe('new');
        const input = {
          idempotencyKey: randomUUID(),
          summary: 'Reconstruct ' + title,
          contextDigest: row.contextDigest ?? 'x'.repeat(64),
          commands: [{ action: 'pastRace.create', values: value }],
        };
        await writeFile(join(agent.home, 'draft.json'), JSON.stringify(input));
        if (!allow) {
          expect(check.windows.create).toBeNull();
          expect(row.contextDigest).toBeUndefined();
          const denied = agent.invoke('propose', '--check', '--file', 'draft.json');
          expect(await denied.done).not.toBe(0);
          expect(denied.output()).toMatch(/Manage past races|forbidden/);
          return;
        }
        expect(check.windows.create.from).toBe('2010-01-01');
        expect(
          JSON.parse(await agent.success('propose', '--check', '--file', 'draft.json')).pastRace
            .before,
        ).toBeNull();
        const rejected = JSON.parse(await agent.success('propose', '--file', 'draft.json'));
        await page.goto(rejected.ownerPath);
        await page.getByText('Correct a field', { exact: true }).click();
        await btn(page, 'Reject and correct').click();
        const field = page
          .getByRole('dialog', { name: 'Add past race' })
          .getByLabel('Race name', { exact: true });
        await expect(field).toHaveValue(title);
        await field.fill(title + ' corrected');
        await btn(page, 'Preview entries').click();
        await expect(page.getByRole('article', { name: title + ' corrected' })).toContainText(
          'New race',
        );
        await btn(page, 'Done').click();
        expect((await read()).rows[0].disposition).toBe('new');
        await writeFile(
          join(agent.home, 'draft.json'),
          JSON.stringify({ ...input, idempotencyKey: randomUUID() }),
        );
        const saved = JSON.parse(await agent.success('propose', '--file', 'draft.json'));
        expect((await read()).rows[0].disposition).toBe('new');
        await page.goto(saved.ownerPath);
        const modal = page.getByRole('dialog');
        await expect(modal.getByRole('region', { name: 'Past race evidence' })).toContainText(
          title,
        );
        const approve = modal.getByRole('checkbox', { name: /I confirm this new past race/ });
        await approve.check();
        await shot(page, info.project.name + '-agent-confirm');
        await modal.getByRole('button', { name: 'Apply all 1 change', exact: true }).click();
        await expect(modal).toHaveCount(0);
        const applied = (await read()).rows[0];
        expect(applied.disposition).toBe('existing');
        expect(applied.existing[0].title).toBe(title);
      } finally {
        if (connected) await agent.success('disconnect');
        else pairing.child.kill();
        await agent.dispose();
      }
    },
  );
}
