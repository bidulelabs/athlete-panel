import sharp from 'sharp';
import { PDFDocument } from 'pdf-lib';
import { yearBeforeInclusive } from '@athlete-panel/contracts';
import { signIn } from './race-helpers';
import { randomUUID } from 'node:crypto';
import { addDays } from '../../plugins/training/dates';
import { demoProfileDate } from '../../scripts/lib/demo-plan';
import { isolatedDatabaseUrl } from '../support/test-database';
import { checkSetupDialog, cli, standaloneAgent } from '../support/agent-cli';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import postgres from 'postgres';

const password = process.env.E2E_PASSWORD;
if (!password) throw new Error('E2E_PASSWORD is required for the synthetic instance.');
const database = isolatedDatabaseUrl('E2E_DATABASE_URL');
const sql = postgres(database, { max: 1, onnotice: () => {} });
test.beforeEach(async () => {
  await sql`delete from host.request_budgets where namespace='agent-enrollment'`;
});
test.afterAll(() => sql.end());

async function sharedSquatImage(request: APIRequestContext, origin: { Origin: string }) {
  const shared = await request.post('/api/plugins/training/uploads/file', {
    headers: origin,
    multipart: {
      file: {
        name: 'Squat.png',
        mimeType: 'image/png',
        buffer: await sharp(
          Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="240" height="180" viewBox="0 0 240 180">
              <rect width="240" height="180" fill="#ecf3ff"/>
              <g stroke="#19395d" stroke-width="10" stroke-linejoin="round" stroke-linecap="round" fill="none">
                <path d="M72 63L96 90L113 123L94 154H117M96 90L145 102L140 154H163M96 90L116 47L159 77L178 51"/>
                <circle cx="126" cy="27" r="11" fill="#19395d"/>
                <path d="M54 51H193" stroke-width="6"/>
                <path d="M60 34V68M185 34V68" stroke="#d85a0e" stroke-width="16"/>
              </g></svg>`),
        )
          .png()
          .toBuffer(),
      },
      metadata: JSON.stringify({ idempotencyKey: randomUUID() }),
    },
  });
  await expect(shared).toBeOK();
  return shared.json();
}

// Use a bounded read for the distant workout on both creation and replacement.
async function circuitContext(agent: Awaited<ReturnType<typeof standaloneAgent>>) {
  const date = addDays(demoProfileDate(), 240);
  const context = JSON.parse(await agent.success('context', '--from', date, '--to', date));
  expect(context.workoutWindow).toEqual({ from: date, to: date });
  return context;
}

async function proposeCircuit(
  agent: Awaited<ReturnType<typeof standaloneAgent>>,
  image: { id: string },
  id: string,
  label: string,
): Promise<string> {
  const context = await circuitContext(agent);
  expect(context.sharedWorkoutFiles).toEqual([image]);
  const pdf = await PDFDocument.create();
  pdf.addPage().drawText('Synthetic strength circuit');
  await writeFile(join(agent.home, 'circuit.pdf'), await pdf.save());
  const exerciseId = randomUUID();
  const target = { workoutId: id, usage: 'preparation' };
  const data = {
    contextDigest: context.contextDigest,
    summary: label,
    idempotencyKey: randomUUID(),
    commands: [
      {
        action: 'workout.create',
        values: {
          id,
          title: 'Lower body strength',
          sport: 'fitness_equipment',
          sportSubgroup: 'strength_training',
          schedule: { kind: 'independent', date: context.workoutWindow.from },
          exercises: [{ id: exerciseId, name: 'Squat' }],
        },
      },
    ],
    attachments: [
      { ...target, exerciseId: null, upload: 'circuit.pdf' },
      { ...target, exerciseId, fileId: image.id },
    ],
  };
  await writeFile(join(agent.home, 'proposal.json'), JSON.stringify(data));
  const args = ['--file', 'proposal.json', '--attach', 'circuit.pdf'];
  await agent.success('propose', '--check', ...args);
  return JSON.parse(await agent.success('propose', ...args)).id;
}

async function replaceCircuit(
  agent: Awaited<ReturnType<typeof standaloneAgent>>,
  page: Page,
  image: { id: string },
  id: string,
  label: string,
  screen: string,
) {
  const dialog = page.getByRole('dialog', { name: 'Review proposed changes' });
  const region = dialog.getByRole('region', { name: 'Proposed workout files' });
  const context = await circuitContext(agent);
  const [link] = context.sharedWorkoutFileLinks;
  expect(link).toMatchObject({ workoutId: id, fileId: image.id });
  const swap = {
    contextDigest: context.contextDigest,
    summary: 'Replace ' + label,
    idempotencyKey: randomUUID(),
    commands: [
      {
        action: 'workout.update',
        id,
        expectedRevision: 1,
        values: { title: 'Lower body strength' },
      },
    ],
    attachments: [
      {
        workoutId: id,
        exerciseId: link.exerciseId,
        usage: link.usage,
        upload: 'circuit.pdf',
        replacesFileId: image.id,
      },
    ],
    deleteUnusedFileIds: [image.id],
  };
  await writeFile(join(agent.home, 'proposal.json'), JSON.stringify(swap));
  const args = ['--file', 'proposal.json', '--attach', 'circuit.pdf'];
  await agent.success('propose', '--check', ...args);
  await agent.success('propose', ...args);
  await page.goto('/agent');
  await page
    .locator('.proposal-row')
    .filter({ hasText: swap.summary })
    .getByRole('button', { name: /^Review / })
    .click();
  await expect(region).toContainText('Preparation · Squat');
  await expect(region.getByRole('button', { name: 'Preview circuit.pdf' })).toBeVisible();
  await expect(region.getByRole('button', { name: 'Preview Squat.png' })).toBeVisible();
  const deletion = dialog.getByRole('checkbox', { name: 'Permanently delete Squat.png' });
  await expect(deletion).not.toBeChecked();
  await expect(dialog).toContainText('0 remaining uses');
  await deletion.scrollIntoViewIfNeeded();
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.screenshot({
    path: '.runtime/agentfiles/replace-' + screen + '.png',
    scale: 'css',
  });
  await region.getByRole('checkbox', { name: 'I approve these attachment changes.' }).check();
  await dialog.getByRole('checkbox', { name: /I have reviewed the changes/ }).check();
  const replacing = page.waitForResponse((r) => r.url().endsWith('/agent-bridge/apply'));
  await dialog.getByRole('button', { name: 'Apply selected changes' }).click();
  const replaced = await replacing;
  expect(replaced.ok(), await replaced.text()).toBe(true);
  return (await replaced.json()).id as string;
}

async function deleteUnusedImage(
  agent: Awaited<ReturnType<typeof standaloneAgent>>,
  page: Page,
  image: { id: string; revision: number },
  label: string,
) {
  const context = JSON.parse(await agent.success('context'));
  if (!context.scope.workoutFiles.library) expect(context.sharedWorkoutFiles).toContainEqual(image);
  const proposal = {
    ...(context.scope.workoutFiles.library
      ? { libraryRevisions: [{ id: image.id, revision: image.revision }] }
      : {}),
    contextDigest: context.contextDigest,
    commands: [],
    deleteUnusedFileIds: [image.id],
    idempotencyKey: randomUUID(),
    summary: 'Clean up ' + label,
  };
  await writeFile(join(agent.home, 'proposal.json'), JSON.stringify(proposal));
  await agent.success('propose', '--check', '--file', 'proposal.json');
  await agent.success('propose', '--file', 'proposal.json');
  await page.goto('/agent');
  await page
    .locator('.proposal-row')
    .filter({ hasText: proposal.summary })
    .getByRole('button', { name: /^Review / })
    .click();
  const dialog = page.getByRole('dialog', { name: 'Review proposed changes' });
  const approve = dialog.getByRole('checkbox', { name: /I have reviewed the changes/ });
  const apply = dialog.getByRole('button', { name: 'Apply selected changes' });
  await approve.check();
  await expect(apply).toBeDisabled();
  await dialog.getByRole('checkbox', { name: 'Permanently delete Squat.png' }).check();
  await expect(approve).not.toBeChecked();
  await approve.check();
  await apply.click();
  const result = page.getByRole('region', { name: 'Proposal result' });
  await expect(result).toContainText('Permanently deleted 1 file.');
  await expect(result.getByRole('button', { name: /Undo/ })).toHaveCount(0);
  expect(JSON.parse(await agent.success('context')).sharedWorkoutFiles).toEqual([]);
}

test('full library access discovers new originals and keeps deletion behind owner confirmation', async ({
  page,
  baseURL,
}, info) => {
  await signIn(page, info.project.name === 'desktop' ? 'dark' : 'light');
  const agent = await standaloneAgent(baseURL!);
  const label = 'Library ' + randomUUID().slice(0, 8);
  const pairing = agent.invoke('connect', '--no-open', '--label', label);
  try {
    await expect.poll(pairing.output).toContain('Approval code:');
    await page.goto(pairing.output().match(/Open: (http[^\s]+)/)![1]);
    const summary = page.getByRole('region', { name: 'Access summary' });
    await expect(summary).toContainText('Full file library');
    await page.getByText('Access boundaries').click();
    await expect(page.getByRole('checkbox', { name: 'All active library files' })).toBeChecked();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.screenshot({
      path: '.runtime/agentfiles/library-' + info.project.name + '.png',
      scale: 'css',
    });
    await page.getByRole('button', { name: 'Connect assistant', exact: true }).click();
    expect(await pairing.done, pairing.output()).toBe(0);
    await page.getByText('Shared data details', { exact: true }).click();
    await expect(page.getByText(/Workout file proposals · Can search and download/)).toBeVisible();
    const image = await sharedSquatImage(page.request, { Origin: baseURL! });
    await writeFile(
      join(agent.home, 'filters.json'),
      JSON.stringify({ search: 'squat', format: 'images' }),
    );
    const library = JSON.parse(await agent.success('file-library', '--file', 'filters.json'));
    expect(library.items).toContainEqual(expect.objectContaining({ ...image, unused: true }));
    const args = [
      'file-download',
      '--id',
      image.id,
      '--revision',
      String(image.revision),
      '--out',
      'local.png',
    ];
    expect(await agent.success(...args)).toBe('');
    const path = join(agent.home, 'local.png');
    expect((await stat(path)).mode & 0o077).toBe(0);
    expect((await sharp(await readFile(path)).metadata()).format).toBe('png');
    expect(await agent.invoke(...args).done).toBe(1);
    await deleteUnusedImage(agent, page, image, label);
    expect(JSON.parse(await agent.success('file-library')).items).not.toContainEqual(
      expect.objectContaining({ id: image.id }),
    );
  } finally {
    if (pairing.child.exitCode === null) pairing.child.kill('SIGTERM');
    if (pairing.child.exitCode === 0) await agent.success('disconnect');
    await agent.dispose();
  }
});

for (const theme of ['light', 'dark']) {
  test(
    'agent proposes a new PDF and a selected workout image in ' + theme,
    async ({ page, baseURL }, info) => {
      await signIn(page, theme);
      const origin = { Origin: baseURL! };
      const agent = await standaloneAgent(baseURL!);
      const id = randomUUID(),
        label = 'Strength ' + id.slice(0, 8);
      const image = await sharedSquatImage(page.request, origin);
      const pairing = agent.invoke('connect', '--no-open', '--label', label);
      const post = (op: string, data: unknown) =>
        page.request.post('/api/plugins/' + op, { headers: origin, data });
      const cleanup = [image];
      let changeId: string | undefined;
      let swapId: string | undefined;
      let proposalId: string | undefined;
      try {
        await expect.poll(pairing.output).toContain('Approval code:');
        await page.goto(pairing.output().match(/Open: (http[^\s]+)/)![1]);
        await page.getByText('Access boundaries').click();
        await page.getByRole('checkbox', { name: 'All active library files' }).uncheck();
        const selectImage = async () => {
          await page.getByRole('button', { name: 'Choose library files' }).click();
          const picker = page.getByRole('dialog', { name: 'File library' });
          await picker.getByLabel('Search files').fill(image.name);
          await picker
            .locator('.file-item')
            .filter({ hasText: image.name })
            .first()
            .getByRole('button', { name: 'Attach' })
            .click();
        };
        await expect(
          page.getByRole('button', { name: 'Connect assistant', exact: true }),
        ).toBeDisabled();
        await selectImage();
        await page.getByRole('radio', { name: /^Plan/ }).check();
        await page.getByRole('radio', { name: /^Full coaching/ }).check();
        await page.getByText('Access boundaries').click();
        await expect(
          page.getByRole('button', { name: 'Remove ' + image.name, exact: true }),
        ).toBeVisible();
        await page.getByRole('button', { name: 'Connect assistant', exact: true }).click();
        await page.getByText('Shared data details', { exact: true }).click();
        await expect(
          page.getByText(
            /Workout file proposals · 1 selected library file · Can propose replacement/,
          ),
        ).toBeVisible();
        expect(await pairing.done, pairing.output()).toBe(0);
        proposalId = await proposeCircuit(agent, image, id, label);
        await page.goto('/agent');
        await page
          .locator('.proposal-row')
          .filter({ hasText: label })
          .getByRole('button', { name: /^Review / })
          .click();
        const dialog = page.getByRole('dialog', { name: 'Review proposed changes' });
        const region = dialog.getByRole('region', { name: 'Proposed workout files' });
        await expect(region).toContainText('Preparation · Squat');
        await expect(region.locator('img')).toBeVisible();
        await region.getByRole('button', { name: 'Preview circuit.pdf' }).click();
        const preview = page.getByRole('dialog', { name: 'circuit.pdf' });
        await expect(preview.locator('canvas')).toBeVisible();
        await preview.getByRole('button', { name: 'Close preview' }).click();
        await dialog.getByRole('checkbox', { name: /I have reviewed all/ }).check();
        const apply = dialog.getByRole('button', { name: /Apply all/ });
        await expect(apply).toBeDisabled();
        await region.getByRole('checkbox', { name: /I approve these files/ }).check();
        await region.scrollIntoViewIfNeeded();
        expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
        await page.screenshot({
          path: '.runtime/agentfiles/review-' + info.project.name + '-' + theme + '.png',
        });
        const applying = page.waitForResponse((r) => r.url().endsWith('/agent-bridge/apply'));
        await apply.click();
        const applied = await applying;
        expect(applied.ok(), await applied.text()).toBe(true);
        changeId = (await applied.json()).id;
        const links = await (
          await post('training/workout-files', { workoutIds: [id], preparationOnly: false })
        ).json();
        expect(links).toHaveLength(2);
        cleanup.push(links.find((l: { exerciseId: string | null }) => !l.exerciseId).file);
        swapId = await replaceCircuit(
          agent,
          page,
          image,
          id,
          label,
          info.project.name + '-' + theme,
        );
        const after = await (
          await post('training/workout-files', { workoutIds: [id], preparationOnly: false })
        ).json();
        expect(after).toHaveLength(2);
        cleanup.push(after.find((l: { exerciseId: string | null }) => l.exerciseId).file);
        expect(cleanup.at(-1).name).toBe('circuit.pdf');
        expect(JSON.parse(await agent.success('context')).sharedWorkoutFiles).toContainEqual(image);
        await deleteUnusedImage(agent, page, image, label);
        cleanup.shift();
      } finally {
        if (pairing.child.exitCode === null) pairing.child.kill('SIGTERM');
        if (swapId)
          await post('training/mutate', {
            commands: [{ action: 'workout.delete', id, expectedRevision: 2 }],
            idempotencyKey: randomUUID(),
          });
        else if (changeId)
          await post('agent-bridge/undo', { id: changeId, idempotencyKey: randomUUID() });
        else if (proposalId) await post('agent-bridge/reject', { id: proposalId });
        if (pairing.child.exitCode === 0) await agent.success('disconnect');
        await agent.dispose();
        for (const { id, revision } of cleanup)
          await post('training/manage-file', {
            id,
            revision,
            action: 'delete',
            confirm: true,
            idempotencyKey: randomUUID(),
          });
      }
    },
  );
}

test('standalone agent submits, keeps its profile after a decline and disconnects after pairing cleanup', async ({
  page,
  baseURL,
}, info) => {
  const agent = await standaloneAgent(baseURL!);
  const label = 'Standalone ' + randomUUID().slice(0, 8);
  const pairing = agent.invoke('connect', '--no-open', '--label', label);
  let decline: typeof pairing | undefined;
  let proposalId: string | undefined;
  try {
    await expect.poll(pairing.output).toContain('Approval code:');
    await page.goto(pairing.output().match(/Open: (http[^\s]+)/)![1]);
    await page.getByLabel('Password', { exact: true }).fill(password!);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page.getByLabel('Approval code', { exact: true })).toHaveValue(
      pairing.output().match(/Approval code: ([A-F0-9-]+)/)![1],
    );
    await expect(page.getByLabel('Access duration')).toHaveValue('720');
    await page.getByRole('button', { name: 'Connect assistant', exact: true }).click();
    expect(await pairing.done).toBe(0);
    expect(pairing.output()).toContain(baseURL + '/agent-setup/planning.md');
    await agent.checkSourceInfo(page);
    expect(await agent.success('connect', '--no-open')).toContain('Already connected');
    await page.goto('/agent');
    for (const theme of ['light', 'dark']) {
      await page.evaluate((value) => {
        document.documentElement.dataset.theme = value;
        document.documentElement.classList.toggle('dark', value === 'dark');
      }, theme);
      await page.getByRole('button', { name: 'Connect an agent', exact: true }).click();
      await checkSetupDialog(page, baseURL!, `private-connect-${info.project.name}-${theme}`);
    }

    await agent.success('history', 'discover', '--out', 'discovery.json');
    await writeFile(
      join(agent.home, 'week.json'),
      JSON.stringify({ week: 'last', planningWeek: 'next' }),
    );
    const week = JSON.parse(await agent.success('weekly-review', '--file', 'week.json'));
    expect(week.basis).toMatchObject({ training: true, activities: true, inProgress: false });
    expect(week.planning.sessions).toBeInstanceOf(Array);
    expect(week.weeklyEvidence.digest).toHaveLength(64);
    await agent.success('history', 'summary', '--period', 'week', '--out', 'history.json');
    expect(pairing.output()).toContain('benchmarks --file');
    await writeFile(join(agent.home, 'definitions.json'), '{}');
    const pageOfTests = JSON.parse(await agent.success('benchmarks', '--file', 'definitions.json'));
    expect(pageOfTests.definitions).toBeInstanceOf(Array);
    expect(pageOfTests.results).toBeUndefined();
    expect(pairing.output()).toContain('coaching-history');
    expect(JSON.parse(await agent.success('coaching-history'))).toBeInstanceOf(Array);
    expect(
      await sql`select 1 from host.grants g where g.label=${label} and
      (exists(select 1 from agent_bridge.planning_reads where grant_id=g.id)
       or exists(select 1 from host.proposals where grant_id=g.id))`,
    ).toHaveLength(0);
    proposalId = await agent.propose(label);
    await page.goto('/agent');
    await expect(page.locator(`[data-review="${proposalId}"]`)).toBeVisible();

    // The next enrollment prunes the expired pairing while its proposal is still pending.
    const [grant] = await sql`update host.grants set expires_at=now()-interval '1 hour'
      where id=(select grant_id from host.proposals where id=${proposalId}) returning id`;
    await sql`update agent_bridge.connections set created_at=now()-interval '2 days',
      expires_at=now()-interval '1 day' where grant_id=${grant.id}`;
    decline = agent.invoke('connect', '--no-open');
    await expect.poll(decline.output).toContain('Approval code:');
    await page.goto(decline.output().match(/Open: (http[^\s]+)/)![1]);
    await page.getByRole('button', { name: 'Decline', exact: true }).click();
    expect(await decline.done).toBe(1);
    expect(decline.output()).toContain('declined');
    expect(
      await sql`select id from agent_bridge.connections where grant_id=${grant.id}`,
    ).toHaveLength(0);
    await agent.success('disconnect');
    await page.goto('/agent');
    await page.getByRole('tab', { name: 'Connected agents' }).click();
    await page.locator('.agent-archive > summary').click();
    await expect(page.locator('.agent-connection-row').filter({ hasText: label })).toContainText(
      'Disconnected',
    );
    const disconnected = agent.invoke('context');
    expect(await disconnected.done).toBe(1);
    expect(disconnected.output()).toContain('No agent connection');
  } finally {
    for (const command of [pairing, decline])
      if (command?.child.exitCode === null) command.child.kill('SIGTERM');
    await agent.dispose();
    if (proposalId) {
      const cleanup = await page.request.post('/api/plugins/agent-bridge/reject', {
        headers: { Origin: baseURL! },
        data: { id: proposalId },
      });
      expect(cleanup.ok()).toBe(true);
    }
  }
});

test('connect signs in, approves scope, saves privately, exports context and disconnects', async ({
  page,
  baseURL,
}, info) => {
  const directory = await mkdtemp(join(tmpdir(), 'athlete-panel-connect-e2e-'));
  const config = join(directory, 'agent.json');
  const label = `Synthetic ${info.project.name} ${Date.now()}`;
  const process = await cli(baseURL!, config, ['connect', '--no-open', '--label', label]);
  try {
    await expect.poll(process.output).toContain('Approval code:');
    const code = process.output().match(/Approval code: ([A-F0-9-]+)/)![1];
    const link = process.output().match(/Open: (http[^\s]+)/)![1];
    const requestUrl = link.split('#')[0];
    expect(requestUrl).toMatch(/\/agent\?connect=[a-f0-9-]{36}$/);
    expect(link).toBe(`${requestUrl}#code=${code}`);
    await page.goto(link);
    await expect(page).toHaveURL(
      `/login?next=${encodeURIComponent(requestUrl.slice(baseURL!.length))}`,
    );
    await page.getByLabel('Password', { exact: true }).fill(password!);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(
      page.getByRole('heading', { name: 'Connect your training assistant' }),
    ).toBeVisible();
    await expect(page).toHaveURL(requestUrl);
    await expect(page.getByText('Check that this code matches', { exact: false })).toBeVisible();
    const approve = page.getByRole('button', { name: 'Connect assistant', exact: true });
    const codeField = page.getByLabel('Approval code', { exact: true });
    await expect(codeField).toHaveValue(code);
    const expiry = page.getByLabel('Access duration');
    const summary = page.getByRole('region', { name: 'Access summary' });
    const today = demoProfileDate();
    const statusText = 'Race proposal status and review links shared for this connection only.';
    const firstRaceDate = today.slice(0, 4) + '-01-01';
    const resultPermissions = 'Result proposals allowed. Lesson suggestions allowed.';
    await expect(summary).toContainText('Exact GPS coordinates shared');
    await expect(summary).toContainText('Future features');
    await expect(summary).toContainText('Private notes included');
    await expect(page.getByRole('radio')).toHaveCount(3);
    await expect(page.getByRole('radio', { name: /^Full coaching/ })).toBeChecked();
    const customize = page.getByText('Access boundaries', { exact: true });
    await expect(page.locator('.approval-options > details')).toHaveCount(1);
    await expect(page.locator('.approval-options > details[open]')).toHaveCount(0);
    await expiry.selectOption('168');
    await expect(approve).toBeEnabled();
    await expiry.selectOption('720');
    await customize.click();
    await expect(page.getByLabel('Injury changes from')).toHaveValue(yearBeforeInclusive(today));
    const limit = page.getByRole('checkbox', { name: 'Limit workout dates' });
    await limit.check();
    await expect(page.getByLabel('Workouts from')).toHaveValue(today);
    await page.getByLabel('Workouts through').fill(addDays(today, 2));
    await expect(summary).not.toContainText('All past and future workouts');
    await page.getByLabel('Workouts from').fill(addDays(today, 3));
    await expect(approve).toBeDisabled();
    await page.getByLabel('Workouts from').fill(addDays(today, -4));
    await expect(approve).toBeEnabled();
    await limit.uncheck();
    await customize.click();
    await expect(summary).toContainText('All past and future workouts');
    await page.evaluate(() => window.scrollTo(0, 0));
    if (info.project.name === 'mobile') {
      await expect(approve).toBeInViewport({ ratio: 1 });
      await page.getByRole('button', { name: /Full coaching · 30 days.*Review access/ }).click();
      await expect(summary).toBeFocused();
      await expect(summary.getByRole('heading', { name: 'Access summary' })).toBeInViewport({
        ratio: 1,
      });
      expect(
        await approve.evaluate((button) => {
          const box = button.getBoundingClientRect();
          return button.contains(
            document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2),
          );
        }),
      ).toBe(true);
    }
    const approvalFields = await page.locator('form').filter({ has: codeField }).boundingBox();
    for (const theme of ['light', 'dark']) {
      await page.evaluate((value) => {
        document.documentElement.dataset.theme = value;
        document.documentElement.classList.toggle('dark', value === 'dark');
      }, theme);
      await page.screenshot({
        path: `.runtime/browser/agent-connect-${info.project.name}-${theme}.png`,
        // Capture the phone summary as seen above the fixed navigation after jumping to it.
        ...(info.project.name === 'desktop' && { fullPage: true, clip: approvalFields! }),
        scale: 'css',
        animations: 'disabled',
      });
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await expiry.selectOption({ label: '30 days' });
    const preview = await summary.locator('time').getAttribute('datetime');
    expect(preview).toBeTruthy();
    await codeField.fill(code === '0000-0000' ? '1111-1111' : '0000-0000');
    await approve.click();
    await expect(page.getByText('The connection code does not match.')).toBeVisible();
    await codeField.fill(` ${code.replace('-', ' ').toLowerCase()} `);
    await expect(summary.locator('time')).toHaveAttribute('datetime', preview!);
    await approve.focus();
    await page.keyboard.press('Enter');
    await expect(
      page.getByRole('heading', { level: 1, name: `Access approved for ${label}` }),
    ).toBeFocused();
    await expect(
      page.getByRole('complementary', { name: 'Continue where you started' }),
    ).toContainText('Return to your AI conversation or terminal');
    await page.keyboard.press('Tab');
    const sharedDetails = page.getByText('Shared data details', { exact: true });
    await expect(sharedDetails).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('details[open]')).toContainText(
      'Create and change races and goals: permitted',
    );
    await expect(page.locator('details[open]')).toContainText('Log workouts: permitted');
    await expect(page.locator('.permission-receipt')).toContainText(
      'Past race matching for all past races in shared history',
    );
    await expect(page.locator('.permission-receipt')).toContainText(
      'Race feedback proposals allowed.',
    );
    await expect(page.locator('.permission-receipt')).toContainText(
      'Recorded strength sets, equipment, loads and holds shared',
    );
    await expect(page.locator('.permission-receipt')).toContainText(
      'Corrections to reported weights and sets allowed',
    );
    await expect(page.locator('.permission-receipt')).toContainText(
      'Phase objectives · Read and propose',
    );
    await expect(page.locator('.permission-receipt')).toContainText(
      'outcomes in shared training history',
    );
    await expect(page.locator('.permission-receipt')).toContainText('propose repeat dates');
    await expect(page.locator('.permission-receipt')).toContainText(resultPermissions);
    await expect(page.locator('.permission-receipt')).toContainText(statusText);
    await page.locator('.permission-receipt-scope').screenshot({
      path: `.runtime/browser/race-proposal-receipt-${info.project.name}.png`,
      scale: 'css',
    });
    expect(await process.done).toBe(0);
    expect(process.output()).toContain('Connected. Your credential was saved privately.');
    const saved = JSON.parse(await readFile(config, 'utf8'));
    const monthMs = 30 * 24 * 60 * 60 * 1000;
    expect(saved.expiresAt).toBe(preview);
    await expect(page.locator('.permission-receipt time')).toHaveAttribute(
      'datetime',
      saved.expiresAt,
    );
    expect(Date.parse(saved.expiresAt)).toBeGreaterThanOrEqual(Date.now() + monthMs - 600000);
    expect(Date.parse(saved.expiresAt)).toBeLessThanOrEqual(Date.now() + monthMs);
    expect((await stat(config)).mode & 0o777).toBe(0o600);
    expect(process.output()).not.toContain(saved.token);
    expect(await page.content()).not.toContain(saved.token);
    const context = await cli(baseURL!, config, [
      'context',
      '--out',
      join(directory, 'context.json'),
    ]);
    expect(await context.done).toBe(0);
    const exported = JSON.parse(await readFile(join(directory, 'context.json'), 'utf8'));
    expect(exported.capabilities.raceProposalStatus).toBe(true);
    expect(exported.capabilities.raceHistory).toEqual({
      from: firstRaceDate,
      to: today,
      ...(firstRaceDate < today && {
        managePastRaces: { from: firstRaceDate, to: addDays(today, -1) },
      }),
      raceIds: 'all',
      read: true,
      raceIntake: { read: true },
      raceFeedback: { read: true, propose: true },
      raceResults: { read: true, structured: true, published: true, propose: true },
      raceLessons: { propose: true },
      raceAnalysis: { read: true, intervals: true, splits: true },
      raceSensors: { read: true, intervals: true, splits: true },
    });
    expect(exported.capabilities.raceMatching).toMatchObject({
      read: true,
      propose: true,
      importRoutes: true,
    });
    const strengthFile = join(directory, 'sets.json');
    await writeFile(
      strengthFile,
      JSON.stringify({
        target: {
          name: 'Split squat',
          equipment: [],
          measure: 'reps',
          perSide: true,
          loadKind: 'unknown',
        },
      }),
    );
    const strength = await cli(baseURL!, config, [
      'strength-history',
      '--file',
      strengthFile,
      '--out',
      join(directory, 'result.json'),
    ]);
    expect(await strength.done).toBe(0);
    expect(JSON.parse(await readFile(join(directory, 'result.json'), 'utf8'))).toMatchObject({
      sessions: [],
      next: null,
    });
    const batch = await cli(baseURL!, config, [
      'race-matches',
      '--batch',
      '2',
      '--out',
      join(directory, 'matches.json'),
    ]);
    expect(await batch.done).toBe(0);
    const matches = JSON.parse(await readFile(join(directory, 'matches.json'), 'utf8'));
    expect(matches.races.length).toBeLessThanOrEqual(20);
    expect(matches.capabilities.importRoutes).toBe(true);
    expect(exported.scope.includeNotes).toBe(true);
    expect(exported.scope.workoutFiles).toEqual({ shared: [], library: true, manage: true });
    expect(exported.sharedWorkoutFiles).toEqual([]);
    expect(exported.scope.allowEventCreation).toBe(true);
    expect(exported.scope.allowPhaseChanges).toBe(true);
    expect(exported.scope.objectives).toEqual({ read: true, propose: true, outcomes: true });
    expect(exported.scope.allowStrengthLogs).toBe(true);
    expect(exported.scope.allowWorkoutLogs).toBe(true);
    expect(exported.scope.allowWorkoutSportCorrections).toBe(true);
    expect(exported.scope).toMatchObject({
      includeEquipmentPreferences: true,
      allowEquipmentPreferences: true,
    });
    expect(process.output()).toContain('Log workouts: permitted');
    expect(process.output()).toContain(
      'Create and change races and goals: permitted within the proposal dates',
    );
    expect(process.output()).toContain(
      'Change plan phases: permitted for phases within the proposal dates',
    );
    const headers = { Authorization: `Bearer ${saved.token}` };
    const discovery = await page.request.post('/api/agent/history-discover', { headers, data: {} });
    expect(discovery.ok()).toBe(true);
    const readScope = (await discovery.json()).scope;
    expect(readScope).toMatchObject({ from: null, to: today, includeNotes: true });
    expect(exported.scope).toMatchObject({ from: today, to: null });
    expect(process.output()).toContain(`All history through ${today}`);
    expect(process.output()).toContain(`From ${today} onward`);
    expect(exported.scope.workoutDates).toEqual({ from: null, to: null });
    expect(exported.scope.allowWorkoutSportCorrections).toBe(true);
    expect(exported.scope.allowWorkoutActivityLinks).toBe(true);
    const yesterday = addDays(today, -1);
    const windowExport = await cli(baseURL!, config, [
      'context',
      '--from',
      yesterday,
      '--to',
      today,
      '--out',
      join(directory, 'window.json'),
    ]);
    expect(await windowExport.done).toBe(0);
    const scoped = JSON.parse(await readFile(join(directory, 'window.json'), 'utf8'));
    expect(scoped.workoutWindow).toEqual({ from: yesterday, to: today });
    // A broad grant still requires a current read for the dates being edited.
    const outOfScope = await page.request.post('/api/agent/propose', {
      headers,
      data: {
        summary: 'Synthetic grant must not widen the planning snapshot',
        contextDigest: scoped.contextDigest,
        idempotencyKey: randomUUID(),
        commands: [
          {
            action: 'workout.create',
            values: {
              title: 'Outside proposal dates',
              sport: 'running',
              schedule: { kind: 'independent', date: addDays(yesterday, -1) },
            },
          },
        ],
      },
    });
    expect(outOfScope.ok()).toBe(false);
    expect((await outOfScope.json()).error.code).toBe('out_of_scope');
    await page.getByRole('button', { name: 'View connected agents' }).click();
    const connectedTab = page.getByRole('tab', { name: 'Connected agents' });
    await expect(connectedTab).toHaveAttribute('aria-selected', 'true');
    await expect(connectedTab).toBeFocused();
    const row = page.locator('.agent-connection-row').filter({ hasText: label });
    await expect(row).toContainText('All past and future workouts');
    await expect(row).toContainText('Includes new records while connected.');
    await row.screenshot({
      path: `.runtime/browser/race-proposal-connection-${info.project.name}.png`,
      scale: 'css',
    });
    const currentExpiry = row.locator('.workout-coverage time');
    await expect(currentExpiry).toHaveAttribute('datetime', saved.expiresAt);
    const nextExpiry = new Date(Date.parse(saved.expiresAt) + monthMs).toISOString();
    await expect(row.locator('.renew-access time')).toHaveAttribute('datetime', nextExpiry);
    await row.getByRole('button', { name: 'Renew for 30 days' }).click();
    await expect(row.getByRole('status')).toContainText('Permissions and exclusions are unchanged');
    await expect(currentExpiry).toHaveAttribute('datetime', nextExpiry);
    await expect(row.locator('.workout-coverage')).toContainText('sport corrections');
    await expect(row.locator('.workout-coverage')).toContainText('Garmin links');
    const renewedAccess = await page.request.get('/api/agent/access', { headers });
    expect(renewedAccess.ok()).toBe(true);
    expect((await renewedAccess.json()).grant.planning).toMatchObject({
      allowWorkoutSportCorrections: true,
      allowWorkoutActivityLinks: true,
    });
    await expect(row.getByRole('button', { name: /Renew/ })).toHaveCount(0);
    const reused = await cli(baseURL!, config, [
      'connect',
      '--no-open',
      '--label',
      'Another conversation',
    ]);
    expect(await reused.done).toBe(0);
    expect(reused.output()).toContain('Already connected');
    expect(reused.output()).not.toContain('Approval code:');
    expect(reused.output()).not.toContain(saved.token);
    expect(JSON.parse(await readFile(config, 'utf8'))).toEqual(saved);
    await row.getByRole('button', { name: 'Access details' }).click();
    await expect(row).toContainText('Race proposal status and links · this connection only');
    await expect(row).toContainText(`All history through ${today}`);
    await expect(row).toContainText(`From ${today} onward`);
    await expect(row).toContainText('Compare recorded sets, equipment and holds');
    await expect(row).toContainText('Propose corrections to reported weights and sets');
    await expect(row).toContainText(
      'Create and change races and goals: permitted within the proposal dates',
    );
    await row.getByRole('button', { name: 'Disconnect', exact: true }).click();
    await page
      .getByRole('alertdialog')
      .getByRole('button', { name: 'Disconnect agent', exact: true })
      .click();
    await page.locator('.agent-archive > summary').click();
    await expect(row).toContainText('Disconnected');
    await page.goto(link);
    await expect(
      page.getByRole('heading', { name: 'This connection is no longer active' }),
    ).toBeVisible();
    await expect(page.getByRole('region', { name: 'Approved permissions' })).toHaveCount(0);
    const disconnected = await cli(baseURL!, config, [
      'context',
      '--out',
      join(directory, 'denied.json'),
    ]);
    expect(await disconnected.done).toBe(1);
    expect(disconnected.output()).toContain('pnpm agent connect');
  } finally {
    if (process.child.exitCode === null) {
      process.child.kill('SIGTERM');
      await process.done;
    }
    await rm(directory, { recursive: true, force: true });
  }
});

function proposePeriod(
  request: APIRequestContext,
  headers: Record<string, string>,
  contextDigest: string,
  date: string,
) {
  return request.post('/api/agent/propose', {
    headers,
    data: {
      summary: 'Synthetic denied period',
      idempotencyKey: randomUUID(),
      contextDigest,
      commands: [
        {
          action: 'period.create',
          values: {
            name: 'Denied base',
            role: 'base',
            startDate: date,
            endDate: date,
            weeklyDurationSeconds: {
              firstWeek: { min: 3600, max: 7200 },
              lastWeek: { min: 3600, max: 7200 },
            },
          },
        },
      ],
    },
  });
}

test('Analyse denies event and phase proposals', async ({ page, request, baseURL }) => {
  const started = await request.post('/api/agent/connect', {
    data: { label: 'Synthetic event opt-out' },
  });
  expect(started.ok()).toBe(true);
  const pending = await started.json();
  let grantId: string | undefined;
  try {
    await page.goto(`/agent?connect=${pending.id}`);
    await page.getByLabel('Password', { exact: true }).fill(password!);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.getByRole('radio', { name: /^Analyse/ }).check();
    const codeField = page.getByLabel('Approval code', { exact: true });
    await expect(codeField).toHaveValue('');
    await codeField.fill(pending.code);
    const response = page.waitForResponse((r) =>
      r.url().endsWith('/agent-bridge/approve-connection'),
    );
    await page.getByRole('button', { name: 'Connect assistant', exact: true }).click();
    const approved = await (await response).json();
    grantId = approved.grant.id;
    const permissions = page.getByRole('region', { name: 'Approved permissions' });
    await expect(
      permissions.locator('dt', { hasText: 'Propose changes' }).locator('+ dd'),
    ).toHaveText('Off');
    expect(approved.grant.planning).toBeNull();
    const headers = { Authorization: `Bearer ${pending.token}` };
    const contextResponse = await request.get('/api/agent/context', { headers });
    expect(contextResponse.status()).toBe(403);
    const denied = await request.post('/api/agent/propose', {
      headers,
      data: {
        summary: 'Synthetic denied event',
        idempotencyKey: randomUUID(),
        contextDigest: 'a'.repeat(64),
        commands: [
          {
            action: 'event.create',
            values: {
              title: 'Denied race',
              kind: 'race',
              date: '2026-11-08',
            },
          },
        ],
      },
    });
    expect(denied.status()).toBe(403);
    expect((await denied.json()).error.code).toBe('forbidden');
    const deniedPeriod = await proposePeriod(request, headers, 'a'.repeat(64), '2026-11-08');
    expect(deniedPeriod.status()).toBe(403);
    expect((await deniedPeriod.json()).error.code).toBe('forbidden');
  } finally {
    if (grantId)
      await page.request.post('/api/plugins/agent-bridge/revoke', {
        headers: { Origin: baseURL! },
        data: { id: grantId },
      });
    else
      await request.post('/api/agent/connect-cancel', {
        headers: { Authorization: `Bearer ${pending.token}` },
        data: {},
      });
  }
});

test.describe('reopening a permission receipt', () => {
  test.use({ timezoneId: 'America/Los_Angeles' });

  test('shows legacy access in the athlete’s time zone until the grant expires', async ({
    page,
    request,
  }) => {
    const started = await request.post('/api/agent/connect', {
      data: { label: 'Legacy assistant' },
    });
    const pending = await started.json();
    try {
      await page.goto(`/agent?connect=${pending.id}`);
      await page.getByLabel('Password', { exact: true }).fill(password!);
      await page.getByRole('button', { name: 'Sign in', exact: true }).click();
      await expect(page.getByRole('button', { name: 'Connect assistant' })).toBeVisible();
      const label = 'A'.repeat(100);
      const grant = await seedLegacy(pending, label);
      await page.clock.install();
      await page.setViewportSize({ width: 320, height: 800 });
      await page.reload();
      const heading = page.getByRole('heading', { level: 1, name: `Access approved for ${label}` });
      await expect(heading).toBeVisible();
      await expect(heading).not.toBeFocused();
      const earlyHandoff = page.getByRole('complementary', { name: 'Continue where you started' });
      await expect(earlyHandoff).toBeVisible();
      const scope = page.getByRole('region', { name: 'Approved permissions' });
      await expect(scope.locator('dd').nth(0)).toHaveText('Off');
      await expect(scope.locator('dd').nth(1)).toContainText('2 Feb 2026');
      const instant = new Date(grant.expiresAt);
      const profileZone = 'Europe/Paris';
      await expect(scope.locator('time')).toHaveAttribute('datetime', grant.expiresAt);
      await expect(scope.locator('time')).toHaveText(
        `${instant.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: profileZone })} · ${instant.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZoneName: 'short', timeZone: profileZone })}`,
      );
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      const details = page.getByText('Shared data details', { exact: true });
      await details.focus();
      await page.clock.fastForward(11 * 60_000);
      const lateHandoff = page.getByRole('complementary', { name: 'Check your connection' });
      await expect(earlyHandoff).toHaveCount(0);
      await expect(lateHandoff).toContainText(
        'Check your original AI conversation or terminal for “Connected.”',
      );
      await expect(lateHandoff).toContainText(
        'If the command timed out, start again with Connect an agent',
      );
      await expect(details).toBeFocused();
      await expect(scope).toBeVisible();

      await sql`update agent_bridge.connections set expires_at=now()-interval '1 second' where id=${pending.id}`;
      await page.reload();
      await expect(lateHandoff).toBeVisible();
      await expect(heading).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );

      const dayMs = 24 * 60 * 60_000;
      await page.clock.fastForward(25 * dayMs);
      await expect(heading).toBeVisible();
      await page.clock.fastForward(5 * dayMs);
      const inactive = page.getByRole('heading', { name: 'This connection is no longer active' });
      await expect(inactive).toBeVisible();
      await expect(scope).toHaveCount(0);
      await sql`update host.grants set expires_at=now()-interval '1 second' where id=${grant.id}`;
      await page.reload();
      await expect(inactive).toBeVisible();
      await expect(scope).toHaveCount(0);
    } finally {
      await request.post('/api/agent/connect-cancel', {
        headers: { Authorization: `Bearer ${pending.token}` },
        data: {},
      });
    }
  });
});

test('declining preserves an existing local credential and never issues agent access', async ({
  page,
  baseURL,
}) => {
  const directory = await mkdtemp(join(tmpdir(), 'athlete-panel-connect-deny-'));
  const config = join(directory, 'agent.json');
  const existing = JSON.stringify({ url: baseURL, token: 'A'.repeat(43) });
  await writeFile(config, existing, { mode: 0o600 });
  const process = await cli(baseURL!, config, ['connect', '--new', '--no-open']);
  try {
    await expect.poll(process.output).toContain('Open:');
    await page.goto(process.output().match(/Open: (http[^\s]+)/)![1]);
    await page.getByLabel('Password', { exact: true }).fill(password!);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.getByRole('button', { name: 'Decline', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Connection declined' })).toBeVisible();
    expect(await process.done).toBe(1);
    expect(process.output()).toContain('declined');
    expect(await readFile(config, 'utf8')).toBe(existing);
  } finally {
    if (process.child.exitCode === null) {
      process.child.kill('SIGTERM');
      await process.done;
    }
    await rm(directory, { recursive: true, force: true });
  }
});

test('a malformed code is cleared and opening a complete link grants no access', async ({
  page,
  request,
  baseURL,
}) => {
  const started = await request.post('/api/agent/connect', {
    data: { label: 'Synthetic link check' },
  });
  expect(started.ok()).toBe(true);
  const pending = await started.json();
  const headers = { Authorization: `Bearer ${pending.token}` };
  const url = `/agent?connect=${pending.id}`;
  const codeField = page.getByLabel('Approval code', { exact: true });
  try {
    const login = await page.request.post('/api/auth/login', {
      headers: { Origin: baseURL! },
      data: { password },
    });
    expect(login.ok()).toBe(true);
    await page.goto(`${url}#code=${pending.code}&code=AAAA-AAAA`);
    await expect(codeField).toHaveValue('');
    await expect(page).toHaveURL(url);
    await expect(
      page.getByText('Enter the code from your AI conversation or terminal.'),
    ).toBeVisible();

    await page.goto('/agent');
    await page.goto(`${url}#code=${pending.code}`);
    await expect(codeField).toHaveValue(pending.code);
    await expect(page).toHaveURL(url);
    const status = await request.get('/api/agent/connect', { headers });
    expect(await status.json()).toMatchObject({ status: 'pending', grant: null });
    await page.reload();
    await expect(codeField).toHaveValue('');
  } finally {
    await request.post('/api/agent/connect-cancel', { headers, data: {} });
  }
});

test('connection approval requires an owner session and the correct origin', async ({
  page,
  request,
  baseURL,
}) => {
  const started = await request.post('/api/agent/connect', {
    data: { label: 'Synthetic authorization check' },
  });
  expect(started.status()).toBe(200);
  const pending = await started.json();
  const body = {
    id: pending.id,
    code: pending.code,
    label: 'Scoped',
    from: '2026-10-01',
    to: '2026-10-31',
    expiresInHours: 1,
  };
  try {
    const ownerless = await request.post('/api/plugins/agent-bridge/approve-connection', {
      headers: { Origin: baseURL!, Authorization: `Bearer ${pending.token}` },
      data: body,
    });
    expect(ownerless.status()).toBe(401);
    await page.goto('/login');
    await page.getByLabel('Password', { exact: true }).fill(password!);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(
      page.getByRole('heading', { name: 'Training calendar', exact: true }),
    ).toBeVisible();
    const foreign = await page.request.post('/api/plugins/agent-bridge/approve-connection', {
      headers: { Origin: 'https://untrusted.invalid' },
      data: body,
    });
    expect(foreign.status()).toBe(403);
    const context = await request.get('/api/agent/context', {
      headers: { Authorization: `Bearer ${pending.token}` },
    });
    expect(context.status()).toBe(401);
    const browserStart = await page.request.post('/api/agent/connect', {
      headers: { Origin: baseURL! },
      data: { label: 'Unwanted browser request' },
    });
    expect(browserStart.status()).toBe(403);
  } finally {
    await request.post('/api/agent/connect-cancel', {
      headers: { Authorization: `Bearer ${pending.token}` },
      data: {},
    });
  }
});

test('cancelling from the terminal closes its pending request without saving a credential', async ({
  page,
  baseURL,
}) => {
  const directory = await mkdtemp(join(tmpdir(), 'athlete-panel-connect-cancel-'));
  const config = join(directory, 'agent.json');
  const terminal = await cli(baseURL!, config, ['connect', '--no-open']);
  try {
    await expect.poll(terminal.output).toContain('Open:');
    const link = terminal.output().match(/Open: (http[^\s]+)/)![1];
    const id = new URL(link).searchParams.get('connect');
    terminal.child.kill('SIGINT');
    expect(await terminal.done).toBe(1);
    expect(terminal.output()).toContain('Connection cancelled.');
    await expect(stat(config)).rejects.toMatchObject({ code: 'ENOENT' });
    await page.goto('/login');
    await page.getByLabel('Password', { exact: true }).fill(password!);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(
      page.getByRole('heading', { name: 'Training calendar', exact: true }),
    ).toBeVisible();
    const result = await page.request.post('/api/plugins/agent-bridge/connection', {
      headers: { Origin: baseURL! },
      data: { id },
    });
    expect(result.status()).toBe(200);
    expect((await result.json()).status).toBe('cancelled');
  } finally {
    if (terminal.child.exitCode === null) {
      terminal.child.kill('SIGTERM');
      await terminal.done;
    }
    await rm(directory, { recursive: true, force: true });
  }
});

test('Plan can propose training without logging or private data', async ({
  page,
  request,
  baseURL,
}) => {
  const started = await request.post('/api/agent/connect', {
    data: { label: 'Benchmark reviewer' },
  });
  expect(started.ok()).toBe(true);
  const pending = await started.json();
  let grantId: string | undefined;
  try {
    await page.goto('/agent?connect=' + pending.id);
    await page.getByLabel('Password', { exact: true }).fill(password!);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.getByLabel('Approval code', { exact: true }).fill(pending.code);
    await page.getByRole('radio', { name: /^Plan/ }).check();
    const approval = page.waitForResponse((r) =>
      r.url().endsWith('/agent-bridge/approve-connection'),
    );
    await page.getByRole('button', { name: 'Connect assistant', exact: true }).click();
    const { grant } = await (await approval).json();
    grantId = grant.id;
    expect(grant.planning.allowStrengthLogs).toBeFalsy();
    expect(grant.planning.allowWorkoutLogs).toBeFalsy();
    expect(grant.planning.allowEventCreation).toBe(true);
    expect(grant.history.includeNotes).toBe(false);
    await expect(page.getByRole('region', { name: 'Approved permissions' })).toContainText('Plan');
  } finally {
    if (grantId)
      await page.request.post('/api/plugins/agent-bridge/revoke', {
        headers: { Origin: baseURL! },
        data: { id: grantId },
      });
    else
      await request.post('/api/agent/connect-cancel', {
        headers: { Authorization: `Bearer ${pending.token}` },
        data: {},
      });
  }
});

async function seedLegacy(pending: { id: string; code: string }, label: string) {
  const id = randomUUID();
  const scope = { from: '2026-02-02', to: '2026-02-02', includeNotes: false };
  const original = { ...scope, id: pending.id, code: pending.code, label, expiresInHours: 720 };
  const [row] = await sql`insert into host.grants(id,token_hash,label,scope,expires_at)
 select ${id},token_hash,${label},${sql.json(scope)},now()+interval '30 days' from agent_bridge.connections where id=${pending.id}
 returning expires_at`;
  await sql`update agent_bridge.connections set grant_id=${id},status='approved',approval=${sql.json(original)} where id=${pending.id}`;
  return { id, expiresAt: row!.expires_at.toISOString() };
}

test('legacy renewal can be cancelled or switched without replacing the credential', async ({
  page,
  request,
  baseURL,
}) => {
  const label = 'Legacy coach ' + randomUUID().slice(-6);
  const pending = await (await request.post('/api/agent/connect', { data: { label } })).json();
  const grant = await seedLegacy(pending, label);
  await signIn(page, 'light');
  try {
    await page.goto('/agent');
    await page.getByRole('tab', { name: 'Connected agents' }).click();
    const row = page.locator('.agent-connection-row').filter({ hasText: label });
    await expect(row).toContainText('Legacy access');
    const change = row.getByRole('button', { name: 'Switch role and renew' });
    await change.click();
    await expect(row).toContainText('Exact GPS coordinates shared');
    await expect(row).toContainText('Full file library');
    await row.getByRole('button', { name: 'Cancel', exact: true }).click();
    const read = async () =>
      (
        await (
          await request.get('/api/agent/discover', {
            headers: { Authorization: 'Bearer ' + pending.token },
          })
        ).json()
      ).role;
    expect(await read()).toBeNull();
    await change.click();
    await row.getByRole('button', { name: 'Confirm switch and renewal' }).click();
    await expect(row.locator('.agent-capability')).toHaveText('Full coaching');
    expect(await read()).toBe('Full coaching');
    await expect(row).not.toContainText('Permissions and exclusions are unchanged');
  } finally {
    await page.request.post('/api/plugins/agent-bridge/revoke', {
      headers: { Origin: baseURL! },
      data: { id: grant.id },
    });
  }
});
