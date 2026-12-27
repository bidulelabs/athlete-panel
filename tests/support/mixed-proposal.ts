import { randomUUID } from 'node:crypto';
import { expect, type Page } from '@playwright/test';
import postgres from 'postgres';
import { workoutSchema, type Plan, type Workout } from '@athlete-panel/contracts';
import { garminMatchFixture, running } from '../fixtures/garmin-matches';
import { isolatedDatabaseUrl } from './test-database';
import { addDays, effectiveDate } from '../../plugins/training/dates';
import { demoProfileDate } from '../../scripts/lib/demo-plan';

// Use fixed weekdays outside the seeded calendar for screenshots. Grant, context,
// proposal, owner review, Apply and Undo all go through the running instance.
async function runningWeek(sql: postgres.Sql, day: string) {
  // Independent workouts share positions with plan sessions on their effective day.
  // Append each fixture without displacing an existing workout during normalization.
  const plans = await sql<{ data: Plan }[]>`select data from training.records where kind='plan'`;
  const workouts = await sql<
    { data: Workout }[]
  >`select data from training.records where kind='workout'`;
  const calendar = plans.map((p) => p.data);
  const nextOrder = (date: string) =>
    1 + workouts.filter(({ data }) => effectiveDate(data, calendar) === date).length;
  const recoveryDay = addDays(day, 6);
  const fixture = garminMatchFixture();
  const steady = workoutSchema.parse({
    ...fixture.steady,
    id: randomUUID(),
    order: nextOrder(day),
    schedule: { kind: 'independent', date: day },
    completion: { ...fixture.steady.completion, performedDate: day },
  });
  const recovery = workoutSchema.parse({
    ...running,
    id: randomUUID(),
    revision: 1,
    title: 'Recovery run',
    schedule: { kind: 'independent', date: recoveryDay },
    order: nextOrder(recoveryDay),
    durationSeconds: 45 * 60,
  });
  const copy = (recording: typeof fixture.river) => ({
    ...recording,
    id: randomUUID(),
    externalId: randomUUID(),
    localDate: day,
    startedAt: day + recording.startedAt.slice(10),
  });
  const river = copy(fixture.river);
  const town = copy(fixture.town);
  const proposal = {
    title: 'Adjust my running week',
    summary: 'Correct the sport, check the recording and shorten the recovery run.',
    commands: [
      {
        action: 'workout.correctSport',
        id: steady.id,
        expectedRevision: steady.revision,
        expectedActivityRevision: null,
        values: running,
      },
      {
        action: 'workout.update',
        id: recovery.id,
        expectedRevision: recovery.revision,
        values: { durationSeconds: 30 * 60 },
      },
    ],
    workoutMatches: [
      { workoutId: steady.id, expectedRevision: steady.revision, expectedActivityRevision: null },
    ],
  };
  return { steady, recovery, river, town, proposal };
}

export async function mixedProposal(page: Page, { includeNotes = true, day = '2020-10-08' } = {}) {
  const sql = postgres(isolatedDatabaseUrl('E2E_DATABASE_URL'), { max: 1 });
  const { steady, recovery, river, town, proposal } = await runningWeek(sql, day);
  const origin = new URL(page.url()).origin;
  async function owner(operation: string, data: unknown) {
    const response = await page.request.post('/api/plugins/' + operation, {
      headers: { Origin: origin },
      data,
    });
    await expect(response).toBeOK();
    return response.json();
  }
  const today = demoProfileDate();
  const { grant, token } = await owner('agent-bridge/grant', {
    label: 'October running block',
    version: 2,
    planning: {
      from: today,
      to: null,
      workoutDates: { from: null, to: null },
      allowWorkoutSportCorrections: true,
      allowWorkoutActivityLinks: true,
      includeNotes,
    },
    history: {
      from: null,
      to: today,
      categories: ['training', 'activities'],
      includeNotes,
      weekStartsOn: 1,
    },
  });
  for (const a of [river, town])
    await sql`insert into activity_records.records(kind,id,revision,data) values('activity',${a.id},${a.revision},${sql.json(a)})`;
  for (const w of [steady, recovery])
    await sql`insert into training.records(kind,id,revision,data) values('workout',${w.id},${w.revision},${sql.json(w)})`;
  const recordings = [river.id, town.id];
  const workouts = [steady.id, recovery.id];
  const headers = { Authorization: 'Bearer ' + token };
  return {
    steady,
    recovery,
    river,
    town,
    async propose() {
      const read = await page.request.get('/api/agent/context', {
        headers,
        params: { from: addDays(day, -3), to: addDays(day, 10) },
      });
      await expect(read).toBeOK();
      const { contextDigest } = await read.json();
      const data = { ...proposal, contextDigest, idempotencyKey: randomUUID() };
      const checked = await page.request.post('/api/agent/propose-check', { headers, data });
      await expect(checked).toBeOK();
      const response = await page.request.post('/api/agent/propose', { headers, data });
      await expect(response).toBeOK();
      return (await response.json()) as { id: string; digest: string; ownerPath: string };
    },
    async current() {
      const rows = await sql<
        { id: string; data: Workout }[]
      >`select id,data from training.records where id=any(${workouts}::text[])`;
      return {
        steady: rows.find((w) => w.id === steady.id)!.data,
        recovery: rows.find((w) => w.id === recovery.id)!.data,
        otherWorkouts: [
          ...(await sql`select id,revision,data->'order' as position from training.records
            where kind='workout' and id<>all(${workouts}::text[]) order by id`),
        ],
        recordings: [
          ...(await sql`select data,revision from activity_records.records where id=any(${recordings}::text[]) order by id`),
        ],
      };
    },
    revoke: () => owner('agent-bridge/revoke', { id: grant.id }),
    changeRecovery: (expectedRevision = recovery.revision) =>
      owner('training/mutate', {
        idempotencyKey: randomUUID(),
        commands: [
          { ...proposal.commands[1], expectedRevision, values: { durationSeconds: 35 * 60 } },
        ],
      }),
    async dispose() {
      try {
        await owner('agent-bridge/revoke', { id: grant.id });
      } finally {
        await sql`delete from training.records where id=any(${workouts}::text[])`;
        await sql`delete from activity_records.records where id=any(${recordings}::text[])`;
        await sql.end();
      }
    },
  };
}
