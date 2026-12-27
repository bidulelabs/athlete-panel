import { randomUUID } from 'node:crypto';
import { expect, type Page } from '@playwright/test';

const sessions = [
  { title: 'Recovery run', date: '2031-10-14', before: 45, after: 30 },
  { title: 'Steady run', date: '2031-10-16', before: 50, after: 40 },
  { title: 'Long run', date: '2031-10-19', before: 90, after: 75 },
];
const from = '2031-10-13';
const to = '2031-10-19';

// The review recipes use this same fixture on the base and proposed builds.
export async function recoveryWeek(page: Page) {
  const origin = new URL(page.url()).origin;
  const owner = async (operation: string, data: unknown) => {
    const response = await page.request.post('/api/plugins/' + operation, {
      headers: { Origin: origin },
      data,
    });
    await expect(response).toBeOK();
    return response.json();
  };
  const workouts = sessions.map((session) => ({ ...session, id: randomUUID() }));
  const mutate = (commands: unknown[]) =>
    owner('training/mutate', { idempotencyKey: randomUUID(), commands });
  await mutate(
    workouts.map(({ id, title, date, before }) => ({
      action: 'workout.create',
      values: {
        id,
        title,
        sport: 'running',
        schedule: { kind: 'independent', date },
        durationSeconds: before * 60,
      },
    })),
  );
  const { grant, token } = await owner('agent-bridge/grant', {
    label: 'Recovery week',
    from,
    to,
    includeNotes: true,
  });
  const headers = { Authorization: 'Bearer ' + token };
  const current = async () => {
    const response = await page.request.get('/api/workspace?from=' + from + '&to=' + to);
    await expect(response).toBeOK();
    const { state } = await response.json();
    return workouts.map(({ id }) =>
      state.workouts.find((workout: { id: string }) => workout.id === id),
    );
  };
  return {
    workouts,
    current,
    mutate,
    propose: async () => {
      const read = await page.request.get('/api/agent/context', { headers });
      await expect(read).toBeOK();
      const { contextDigest, context } = await read.json();
      const response = await page.request.post('/api/agent/propose', {
        headers,
        data: {
          contextDigest,
          idempotencyKey: randomUUID(),
          title: 'Shorten three runs for recovery',
          summary: 'Keep the same training days and take 40 minutes off the week.',
          commands: workouts.map(({ id, after }) => ({
            action: 'workout.update',
            id,
            expectedRevision: context.workouts.find((workout: { id: string }) => workout.id === id)
              .revision,
            values: { durationSeconds: after * 60 },
          })),
        },
      });
      await expect(response).toBeOK();
      return response.json();
    },
    dispose: async () => {
      await owner('agent-bridge/revoke', { id: grant.id });
      await mutate(
        (await current()).map(({ id, revision }) => ({
          action: 'workout.delete',
          id,
          expectedRevision: revision,
        })),
      );
    },
  };
}
