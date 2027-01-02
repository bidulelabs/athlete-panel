import { expandExercise } from './record-details';
import { startPairing } from './pair-agent';
import { demoProfileDate } from '../../scripts/lib/demo-plan';
import { addDays } from '../../plugins/training/dates';
import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import postgres from 'postgres';
import type { Activity, CommandInput, Plan, Workout } from '@athlete-panel/contracts';
import { appleBatch, appleWorkout } from '../fixtures/apple-health';
import { isolatedDatabaseUrl } from '../support/test-database';
import { goToCalendarDate } from './calendar-picker';
import { signIn } from './race-helpers';

const sql = postgres(isolatedDatabaseUrl('E2E_DATABASE_URL'), { max: 1, onnotice: () => {} });
test.beforeEach(async () => {
  await sql`delete from host.request_budgets where namespace='agent-enrollment'`;
});
test.afterAll(() => sql.end());

for (const theme of ['light', 'dark']) {
  for (const kind of [
    'new unplanned',
    'performed later',
    'plan moved',
    'linked',
    'weights-only linked',
  ] as const) {
    const weightsOnly = kind === 'weights-only linked';
    const imported = kind === 'linked' || weightsOnly;
    const planMoved = kind === 'plan moved';
    const performedLater = kind === 'performed later' || planMoved;
    test(`approve, review and inspect a ${kind} workout log in ${theme}`, async ({
      page,
      request,
      baseURL,
    }) => {
      const date = planMoved
        ? demoProfileDate()
        : imported
          ? '2026-12-02'
          : performedLater
            ? '2024-12-04'
            : '2024-12-02';
      const scheduledDate = planMoved ? addDays(date, 90) : performedLater ? '2024-12-02' : date;
      const from = planMoved ? date : scheduledDate;
      const newPlanStart = addDays(scheduledDate, 1);
      const through = planMoved ? newPlanStart : date;
      const planId = randomUUID();
      const id = randomUUID(),
        title = `Strength practice ${id.slice(0, 8)}`;
      const summary = `Log ${title}`;
      const withFile = kind === 'performed later';
      const photo = 'result-' + id.slice(0, 8) + '.gif';
      const watch = appleWorkout(1, {
        uuid: randomUUID(),
        attivita: 'traditional_strength_training',
        inizio: date + 'T08:00:00Z',
        fine: date + 'T08:35:00Z',
        durata_s: 2100,
        distanza_m: null,
      });
      await signIn(page, theme);
      const owner = async (path: string, data: unknown) => {
        const response = await page.request.post('/api/plugins/' + path, {
          headers: { Origin: baseURL! },
          data,
        });
        await expect(response).toBeOK();
        return response.json();
      };
      let watchToken: string | undefined, grantId: string | undefined;
      const upload = async (values: Record<string, unknown>) => {
        const response = await request.post('/api/apple-health/workouts', {
          headers: { Authorization: `Bearer ${watchToken}` },
          data: appleBatch(values),
        });
        await expect(response).toBeOK();
      };
      const create: CommandInput = {
        action: 'workout.create',
        values: {
          id,
          title,
          sport: 'fitness_equipment',
          sportSubgroup: 'strength_training',
          schedule: planMoved
            ? { kind: 'plan', planId, day: 1 }
            : { kind: 'independent', date: scheduledDate },
          durationSeconds: 2700,
          exercises: [
            { name: 'Split squat', sets: 3, repetitions: '10 per side' },
            { name: 'Step-down' },
          ],
        },
      };
      try {
        if (kind !== 'new unplanned')
          await owner('training/mutate', {
            commands: [
              ...(planMoved
                ? [
                    {
                      action: 'plan.create',
                      values: { id: planId, title: 'Review plan', startDate: scheduledDate },
                    },
                  ]
                : []),
              create,
            ],
            idempotencyKey: randomUUID(),
          });
        if (imported) {
          watchToken = (await owner('apple-health/issue-token', {})).token;
          await upload({ allenamenti: [watch] });
          const { state } = await (
            await page.request.get(`/api/workspace?from=${date}&to=${date}`)
          ).json();
          const planned = (state.workouts as Workout[]).find((row) => row.id === id)!;
          if (!planned.completion?.activityId) {
            const recording = (state.activities as Activity[]).find(
              (row) => row.externalId === 'apple-health:' + watch.uuid,
            )!;
            await owner('training/mutate', {
              commands: [
                {
                  action: 'workout.link',
                  id,
                  expectedRevision: planned.revision,
                  activityId: recording.id,
                },
              ],
              idempotencyKey: randomUUID(),
            });
          }
        }
        const pending = await startPairing(request, 'Synthetic workout logger');
        await page.goto('/agent?connect=' + pending.id);
        await expect(page.getByRole('radio', { name: /^Full coaching/ })).toBeChecked();
        await page.getByText('Access boundaries').click();
        await page.getByRole('checkbox', { name: 'Limit workout dates' }).check();
        await page.getByLabel('Workouts from').fill(from);
        await page.getByLabel('Workouts through').fill(through);
        await page.getByLabel('Approval code', { exact: true }).fill(pending.code);
        const approving = page.waitForResponse((r) => r.url().endsWith('/approve-connection'));
        await page.getByRole('button', { name: 'Connect assistant', exact: true }).click();
        grantId = (await (await approving).json()).grant.id;
        const headers = { Authorization: `Bearer ${pending.token}` };
        const context = await (
          await request.get('/api/agent/context?from=' + from + '&to=' + through, {
            headers,
          })
        ).json();
        const session = (context.context.workouts as Workout[]).find((w) => w.id === id);
        if (imported)
          expect(session?.completion).toMatchObject({
            source: 'apple-health',
            durationSeconds: 2100,
          });
        const expectedRevision = session?.revision ?? 1;
        const complete: CommandInput = {
          action: 'workout.complete',
          id,
          expectedRevision,
          values: {
            status: 'partial',
            performedDate: date,
            rpe: 7,
            reason: 'Ran out of time',
            ...(imported ? {} : { durationSeconds: 2100 }),
          },
          exerciseSets: [
            {
              exerciseId: 'slot-1',
              exerciseName: 'Split squat',
              sets: { reps: [8, 8, 6], perSide: true },
            },
          ],
        };
        const commands: CommandInput[] = [
          ...(kind === 'new unplanned' ? [create] : []),
          ...(planMoved
            ? [
                {
                  action: 'plan.update' as const,
                  id: planId,
                  expectedRevision: 1,
                  values: { startDate: newPlanStart },
                },
              ]
            : []),
          ...(weightsOnly ? [] : [complete]),
          {
            action: 'workout.logStrengthLoads',
            id,
            expectedRevision,
            loads: [
              {
                exerciseId: 'slot-1',
                exerciseName: 'Split squat',
                load: { weightKg: 12, equipment: '2 × 6 kg kettlebells' },
              },
              { exerciseId: 'slot-2', exerciseName: 'Step-down', load: { weightKg: 0 } },
            ],
          },
        ];
        const data = {
          commands,
          summary,
          contextDigest: context.contextDigest,
          idempotencyKey: randomUUID(),
        };
        const submit = async () => {
          const response = await request.post(
            '/api/agent/propose',
            withFile
              ? {
                  headers,
                  multipart: {
                    proposal: JSON.stringify({
                      ...data,
                      attachments: [
                        { workoutId: id, exerciseId: 'slot-1', usage: 'log', upload: photo },
                      ],
                    }),
                    file: {
                      name: photo,
                      mimeType: 'image/gif',
                      buffer: Buffer.from(
                        'R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==',
                        'base64',
                      ),
                    },
                  },
                }
              : { headers, data },
          );
          await expect(response).toBeOK();
          return response.json();
        };
        const first = await submit();
        expect((await submit()).id).toBe(first.id);
        await page.goto('/agent');
        await page
          .locator('.proposal-row')
          .filter({ hasText: summary })
          .getByRole('button', { name: /^Review .+ · / })
          .click();
        const dialog = page.getByRole('dialog', { name: 'Review proposed changes' });
        const diff = dialog
          .locator('.proposal-diff[data-type="workout"]')
          .filter({ hasText: title });
        if (performedLater) {
          await expect(diff.locator('summary')).toContainText(
            planMoved ? /Performed/ : /Performed.*4 Dec/,
          );
          if (planMoved) {
            await expect(diff.locator('summary')).toContainText(/moved from/);
          } else await expect(diff.locator('summary')).not.toContainText('moved from');
        }
        await diff.locator('summary').first().click();
        if (performedLater) {
          const calendarRow = diff.getByRole('row').filter({ hasText: 'Calendar date' });
          if (planMoved) {
            await expect(calendarRow).toContainText(scheduledDate);
            await expect(calendarRow).toContainText(newPlanStart);
          } else await expect(calendarRow).toHaveCount(0);
          await expect(diff.getByRole('row').filter({ hasText: /performed date/i })).toContainText(
            date,
          );
        }
        const repsChange = diff.getByRole('row').filter({ hasText: 'Reps per set · Split squat' });
        if (weightsOnly) await expect(repsChange).toHaveCount(0);
        else await expect(repsChange).toContainText('8, 8, 6 reps per side');
        await expect(diff).toContainText('2 × 6 kg kettlebells');
        if (withFile) {
          const region = dialog.getByRole('region', { name: 'Proposed workout files' });
          await expect(region).toContainText('Workout log · Split squat (#1)');
          await expect(region.locator('img')).toBeVisible();
          await region.getByRole('checkbox').check();
          await dialog.getByRole('checkbox', { name: /I have reviewed/ }).check();
        } else await expect(dialog.getByRole('checkbox')).toHaveCount(0);
        const application = page.waitForResponse((r) => r.url().endsWith('/agent-bridge/apply'));
        await dialog
          .getByRole('button', {
            name: planMoved
              ? /^Apply all [2-9] changes$/
              : withFile
                ? 'Apply all 1 change'
                : 'Apply 1 change',
          })
          .click();
        const applied = await application;
        expect(applied.ok(), await applied.text()).toBe(true);
        const audit = await applied.json();
        await page.goto('/calendar');
        await goToCalendarDate(page, planMoved ? newPlanStart : scheduledDate);
        await page
          .getByRole('button', { name: new RegExp(title) })
          .first()
          .click();
        await page.getByRole('button', { name: 'Edit log', exact: true }).click();
        const edit = page.getByRole('dialog', { name: 'Log completion' });
        await expandExercise(edit, /Split squat/);
        const squat = edit.getByRole('group', { name: 'Split squat' });
        if (withFile) await expect(edit.getByText(photo, { exact: true })).toBeVisible();
        await expect(squat).toContainText('3 sets · 10 per side');
        await expect(squat.getByLabel('Reps per set')).toHaveValue(weightsOnly ? '' : '8, 8, 6');
        await expect(squat.getByLabel('Reps counted per side')).toBeChecked({
          checked: !weightsOnly,
        });
        await edit.getByRole('button', { name: 'Review log' }).click();
        if (imported) await edit.locator('.completion-measurements summary').click();
        await expect(edit.getByLabel('Actual duration · minutes')).toHaveValue('35');
        if (imported)
          await expect(edit.getByLabel('Actual duration · minutes')).toHaveAttribute(
            'readonly',
            '',
          );
        expect(await edit.evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
        await edit.getByRole('button', { name: 'Back to sets' }).click();
        await squat.scrollIntoViewIfNeeded();

        if (planMoved) {
          await squat.getByLabel('Reps per set').fill('');
          await edit.getByRole('button', { name: 'Review log' }).click();
          await expect(edit.getByRole('alert')).toContainText(
            'Enter reps per set for Split squat when counting per side.',
          );
        }
        const links = withFile
          ? await owner('training/workout-files', { workoutIds: [id], preparationOnly: false })
          : [];
        await owner('agent-bridge/undo', { id: audit.id, idempotencyKey: randomUUID() });
        if (planMoved) {
          const { state } = await (
            await page.request.get(`/api/workspace?from=${from}&to=${through}`)
          ).json();
          expect((state.plans as Plan[]).find((p) => p.id === planId)?.startDate).toBe(
            scheduledDate,
          );
          expect((state.workouts as Workout[]).find((w) => w.id === id)?.completion).toBeNull();
        }
        if (withFile) {
          expect(links).toHaveLength(1);
          const { file } = links[0];
          await owner('training/manage-file', {
            id: file.id,
            revision: file.revision,
            action: 'delete',
            confirm: true,
            idempotencyKey: randomUUID(),
          });
        }
      } finally {
        if (grantId) await owner('agent-bridge/revoke', { id: grantId });
        if (watchToken) await upload({ eliminati: [watch.uuid] });
        const state = await (
          await page.request.get(`/api/workspace?from=${from}&to=${through}`)
        ).json();
        const row = (state.state.workouts as Workout[]).find((w) => w.id === id);
        if (row)
          await owner('training/mutate', {
            idempotencyKey: randomUUID(),
            commands: [
              ...(row.completion
                ? [{ action: 'workout.clearCompletion', id, expectedRevision: row.revision }]
                : []),
              { action: 'workout.delete', id, expectedRevision: row.revision },
            ],
          });
        const plan = (state.state.plans as Plan[]).find((p) => p.id === planId);
        if (plan)
          await owner('training/mutate', {
            idempotencyKey: randomUUID(),
            commands: [{ action: 'plan.delete', id: planId, expectedRevision: plan.revision }],
          });
      }
    });
  }
}
