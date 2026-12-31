import { pairAgent } from '../support/agent-pair';
import { seedProviders } from '../support/providers';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  activitySchema,
  activitySamplesResultSchema,
  libraryFileSchema,
  type CommandInput,
  type OperationInput,
} from '@athlete-panel/contracts';
import { POST } from '../../apps/web/app/api/apple-health/workouts/route';
import { POST as agentPost } from '../../apps/web/app/api/agent/[operation]/route';
import { loadWorkspace } from '../../instance/services';
import { canonical, decrypt, encrypt } from '../../packages/host/src/crypto';
import {
  closeDatabase,
  connection,
  isIsolatedTestInstance,
  transaction,
} from '../../packages/host/src/db';
import { migrate } from '../../packages/host/src/migrations';
import { recordsRepository } from '../../plugins/activity-records/repository';
import {
  importedActivitiesById,
  readRecordsHistory,
  saveActivityRoute,
  savePowerStream,
} from '../../plugins/activity-records/public/server';
import records from '../../plugins/activity-records/server';
import {
  activityOptionsForToken,
  activitySamplesForToken,
} from '../../plugins/agent-bridge/public/server';
import { importHeartRateSamples } from '../../plugins/apple-health/heart-rate-store';
import { startConnection, inspectConnection } from '../../plugins/agent-bridge/connections';
import { previewRole, approveConnection } from '../../plugins/agent-bridge/role-approval';
import { discoverForToken } from '../../plugins/agent-bridge/discovery';
import { readHistory } from '../../plugins/agent-bridge/history';
import {
  applyProposal,
  contextForToken,
  reviewProposal,
  revokeGrant,
  submitProposal,
} from '../../plugins/agent-bridge/service';
import apple from '../../plugins/apple-health/server';
import { normalizeWorkout } from '../../plugins/apple-health/normalize';
import { disconnect, issueToken, status } from '../../plugins/apple-health/repository';
import { mutate, undoChange } from '../../plugins/training/service';
import { weeklySummary } from '../../plugins/training/summary';
import { historyFields } from '../../plugins/training/history-summary';
import {
  changeDetails,
  historyPage,
  olderChanges,
  recentChanges,
} from '../../plugins/training/history-read';
import { libraryOperations, libraryUpload } from '../../plugins/training/file-library';
import { planningActivity } from '../../plugins/agent-bridge/proposal-validation';
import charts from '../../plugins/charts/server';
import {
  appleBatch,
  appleConnectionTest,
  appleHeartRate,
  appleRoutePoints,
  appleTreadmill,
  appleOutdoorRun,
  appleBeltRun,
  outdoorHeart,
  appleUuid,
  appleWorkout,
  appleWorkoutDate,
  overlappingAppleWorkouts,
  pausedStravaPair,
  sameIntervalPair,
} from '../fixtures/apple-health';
import { steadyRideStream } from '../fixtures/power';
import { isolatedDatabaseUrl } from '../support/test-database';

const databaseUrl = isolatedDatabaseUrl();
const origin = 'https://athlete.example';
const owner = { actor: 'owner' } as const;
const skiTour = { sport: 'winter_sports', sportSubgroup: 'backcountry_skiing' };
const save = (...commands: CommandInput[]) => mutate({ commands, idempotencyKey: randomUUID() });

function strengthPlan(id: number, date = appleWorkoutDate): CommandInput {
  return {
    action: 'workout.create',
    values: {
      id: appleUuid(id),
      title: 'Planned strength',
      sport: 'fitness_equipment',
      sportSubgroup: 'strength_training',
      durationSeconds: 1800,
      schedule: { kind: 'independent', date },
    },
  };
}

function watchStrength(id: number, date = appleWorkoutDate) {
  return appleWorkout(id, {
    attivita: 'traditional_strength_training',
    inizio: `${date}T13:17:00Z`,
    fine: `${date}T13:43:00Z`,
    durata_s: 1560,
    distanza_m: null,
  });
}

function request(token: string, body: unknown) {
  return new Request(`${origin}/api/apple-health/workouts`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
}

async function upload(token: string, body: unknown) {
  const response = await POST(request(token, appleBatch(body as Record<string, unknown>)));
  expect(response.status, await response.text()).toBe(204);
}

const source = (name: string, excluded: boolean) =>
  apple.operations['set-source']({ name, excluded });
const heartRateZones = (activityId: string) => apple.operations['heart-rate-zones']({ activityId });
const setSport = (
  id: string,
  expectedRevision: number,
  selection: OperationInput<'activity-records', 'set-sport'>['selection'],
) =>
  records.operations['set-sport'](
    { id, expectedRevision, selection, idempotencyKey: randomUUID() },
    owner,
  );

const plannedRun = (date = appleWorkoutDate, id = 90, durationSeconds = 2700) =>
  save({
    action: 'workout.create',
    values: {
      id: appleUuid(id),
      title: 'Run',
      sport: 'running',
      durationSeconds,
      schedule: { kind: 'independent', date },
    },
  });

async function readAgentSamplePage(token: string, body: unknown) {
  const operation = 'activity-samples';
  const response = await agentPost(
    new Request(origin + '/api/agent/' + operation, {
      method: 'POST',
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ operation }) },
  );
  expect(response.status).toBe(200);
  const page = await response.json();
  expect(JSON.stringify(page)).not.toMatch(
    /Bluetooth|Watchletic|Synthetic Apple Watch|workout_uuid|reviewed_writer/,
  );
  return activitySamplesResultSchema.parse(page);
}

async function selectOnlyRun(agent: string) {
  const { options } = await activityOptionsForToken(agent, { sport: 'running' });
  expect(options).toHaveLength(1);
  const { id, revision } = options[0]!;
  return { id, revision, streams: ['heartRate'] };
}

async function appleSampleCounts() {
  return connection()`select workout_uuid, count(*)::int as n
    from apple_health.heart_rate_samples group by workout_uuid order by workout_uuid`;
}

async function setZones(running: number[], cycling: number[] = []) {
  await save({
    action: 'profile.set',
    expectedRevision: (await loadWorkspace()).profile?.revision ?? null,
    values: { heartRateZones: { running, cycling } },
  });
}

describe('Apple Health workout imports', () => {
  beforeAll(async () => {
    await closeDatabase();
    vi.stubEnv('DATABASE_URL', databaseUrl);
    vi.stubEnv('APP_ORIGIN', origin);
    vi.stubEnv('ENCRYPTION_KEY', Buffer.alloc(32, 7).toString('base64'));
    await migrate();
    await seedProviders('apple-health');
  });
  beforeEach(async () => {
    const sql = connection();
    await sql`truncate apple_health.connection, apple_health.sources, apple_health.workouts,
      apple_health.deleted_samples,apple_health.workout_windows,apple_health.heart_rate_samples,
      activity_records.power_curves,activity_records.power_streams,
      activity_records.routes,activity_records.records,training.records,athlete.records,
      training.workout_files,training.file_history,training.files,
      host.idempotency,host.changes,agent_bridge.proposal_files,agent_bridge.coaching_decisions,host.proposals,host.grants,agent_bridge.planning_reads`;
    await sql`insert into apple_health.connection default values`;
    await sql`delete from host.settings where key='maintenance'`;
  });
  afterAll(async () => {
    await closeDatabase();
    vi.unstubAllEnvs();
  });

  it('corrects one two-hour Apple hike, preserves its route on replay and restores the latest imported sport', async () => {
    const { token } = await issueToken();
    const hike = appleWorkout(1, {
      attivita: 'hiking',
      durata_s: 7200,
      fine: `${appleWorkoutDate}T11:12:00Z`,
    });
    await save({
      action: 'workout.create',
      values: {
        ...skiTour,
        title: 'Summit tour',
        schedule: { kind: 'independent', date: appleWorkoutDate },
      },
    });
    await upload(token, { allenamenti: [{ ...hike, percorso: appleRoutePoints }] });
    const initial = await loadWorkspace();
    const [activity] = initial.activities;
    const { id } = activity!;
    const route = () => records.operations['download-gpx']({ id }, owner);
    const originalRoute = await route();
    const volume = (state: typeof initial) => weeklySummary(state, appleWorkoutDate);
    expect(
      volume(initial).sportBreakdown.find((row) => row.sport === 'hiking')?.actual.durationSeconds
        .value,
    ).toBe(7200);
    const edit = { id, expectedRevision: 1, selection: skiTour, idempotencyKey: randomUUID() };
    const write = records.operations['set-sport'];
    await expect(write(edit, { actor: 'agent' })).rejects.toMatchObject({ status: 403 });
    await expect(
      write({ ...edit, selection: { ...skiTour, sport: 'hiking' } }, owner),
    ).rejects.toThrow();
    expect(await write(edit, owner)).toEqual({ revision: 2 });
    expect(await write(edit, owner)).toEqual({ revision: 2 });
    await expect(write({ ...edit, idempotencyKey: randomUUID() }, owner)).rejects.toMatchObject({
      code: 'STALE_REVISION',
    });
    await upload(token, { allenamenti: [hike] });
    const state = await loadWorkspace();
    expect(state.activities).toHaveLength(1);
    expect(state.activities[0]).toMatchObject({
      ...activity,
      ...skiTour,
      id,
      revision: 2,
      title: 'Ski touring',
      importedSport: { sport: 'hiking', sportResolution: 'resolved' },
    });
    expect(state.workouts[0]?.completion).toBeNull();
    expect(await route()).toEqual(originalRoute);
    expect(volume(state).actual).toEqual(volume(initial).actual);
    expect(volume(state).sportBreakdown.some((row) => row.sport === 'hiking')).toBe(false);
    expect(
      volume(state).sportBreakdown.find((row) => row.sportSubgroup === skiTour.sportSubgroup)
        ?.actual,
    ).toMatchObject({ sessions: 1, durationSeconds: { value: 7200 } });
    const chart = await charts.operations.summary({
      template: 'volume-and-climbing',
      weekStart: appleWorkoutDate,
      weeks: 1,
    });
    expect(chart.volume!.buckets[0]!.recordedSecondsBySport).toMatchObject({
      hiking: { value: 0, knownCount: 0 },
      winter_sports: { value: 7200, knownCount: 1 },
    });
    expect(planningActivity(state.activities[0]!)).toMatchObject({ ...skiTour, externalId: id });
    expect(planningActivity(state.activities[0]!)).not.toHaveProperty('importedSport');
    const history = await transaction((tx) =>
      readRecordsHistory(tx, {
        category: 'activities',
        from: appleWorkoutDate,
        to: appleWorkoutDate,
        sport: skiTour.sport,
        subgroup: skiTour.sportSubgroup,
        section: 'core',
        facts: true,
        take: 10,
      }),
    );
    expect(history).toHaveLength(1);
    const plan = state.workouts[0]!;
    await save({
      action: 'workout.link',
      id: plan.id,
      expectedRevision: plan.revision,
      activityId: id,
    });
    await upload(token, { allenamenti: [{ ...hike, attivita: 'snow_sports', durata_s: 7100 }] });
    const updated = await loadWorkspace();
    expect(updated.activities[0]).toMatchObject({
      id,
      ...skiTour,
      importedSport: { sport: 'snow_sports', sportResolution: 'unresolved' },
      appleHealth: { workoutType: 'snow_sports' },
      durationSeconds: 7100,
      revision: 3,
    });
    expect(updated.workouts[0]?.completion).toMatchObject({
      activityId: id,
      durationSeconds: 7100,
    });
    const reset = { id, expectedRevision: 3, selection: null, idempotencyKey: randomUUID() };
    await expect(write(reset, owner)).rejects.toMatchObject({ status: 409 });
    await write(
      { ...reset, confirmUnlink: { id: plan.id, expectedRevision: updated.workouts[0]!.revision } },
      owner,
    );
    const restored = await loadWorkspace();
    expect(restored.activities[0]).toMatchObject({
      id,
      sport: 'snow_sports',
      title: 'Snow sports',
      sportResolution: 'unresolved',
    });
    expect(restored.activities[0]).not.toHaveProperty('importedSport');
    expect(restored.workouts[0]?.completion).toBeNull();
  });

  it('resumes following Apple after the athlete picks the latest imported group and subgroup', async () => {
    const { token } = await issueToken();
    const hike = appleWorkout(1, { attivita: 'hiking' });
    await upload(token, { allenamenti: [hike] });
    const original = (await loadWorkspace()).activities[0]!;
    const { id } = original;
    await setSport(id, original.revision, skiTour);
    await upload(token, {
      allenamenti: [
        { ...hike, attivita: 'cycling', metadati: { ...hike.metadati, HKIndoorWorkout: '1' } },
      ],
    });
    const indoor = { sport: 'cycling', sportSubgroup: 'indoor_cycling' };
    const synced = (await loadWorkspace()).activities[0]!;
    expect(synced).toMatchObject({ ...skiTour, importedSport: indoor });
    const groupOnly = { sport: 'cycling', sportSubgroup: null };
    const groupEdit = await setSport(id, synced.revision, groupOnly);
    expect((await loadWorkspace()).activities[0]).toMatchObject({
      ...groupOnly,
      importedSport: indoor,
    });
    await setSport(id, groupEdit.revision, indoor);
    const restored = (await loadWorkspace()).activities[0]!;
    expect(restored).toMatchObject({ id, ...indoor, sportResolution: 'resolved' });
    expect(restored).not.toHaveProperty('importedSport');
    expect((await recentChanges())[0]).toMatchObject({
      summary: 'activity.resetSport',
      title: 'Restored the imported sport for Indoor cycling',
    });
    await upload(token, { allenamenti: [hike] });
    expect((await loadWorkspace()).activities[0]).toMatchObject({
      id,
      sport: 'hiking',
      title: 'Hiking',
    });
  });

  it('keeps the activity revision and audit untouched for fresh no-op saves, resets and invalid groups', async () => {
    const { token } = await issueToken();
    await upload(token, { allenamenti: [appleWorkout(1, { attivita: 'hiking' })] });
    const original = (await loadWorkspace()).activities[0]!;
    const { id, revision } = original;
    const priorHistory = await recentChanges();
    expect(await setSport(id, revision, { sport: 'hiking', sportSubgroup: null })).toEqual({
      revision,
    });
    expect(await setSport(id, revision, null)).toEqual({ revision });
    await expect(
      setSport(id, revision, { sport: 'unknown_sport', sportSubgroup: null }),
    ).rejects.toThrow('Choose a sport and a subgroup that belongs to it.');
    expect((await loadWorkspace()).activities[0]).toEqual(original);
    expect(await recentChanges()).toEqual(priorHistory);
  });

  it('undoes an unlinked correction and preserves an active one across source exclusion and restoration', async () => {
    const { token } = await issueToken();
    const hike = appleWorkout(1, { attivita: 'hiking' });
    await upload(token, { allenamenti: [hike] });
    const original = (await loadWorkspace()).activities[0]!;
    const write = (expectedRevision: number) =>
      records.operations['set-sport'](
        {
          id: original.id,
          expectedRevision,
          selection: skiTour,
          idempotencyKey: randomUUID(),
        },
        owner,
      );
    await write(original.revision);
    const [first] = await recentChanges();
    await undoChange({ id: first!.id, idempotencyKey: randomUUID() });
    expect((await loadWorkspace()).activities[0]).toEqual({ ...original, revision: 3 });
    await write(3);
    const [second] = await recentChanges();
    await source(hike.fonte, true);
    await expect(write(4)).rejects.toMatchObject({ status: 404 });
    await source(hike.fonte, false);
    await upload(token, { allenamenti: [{ ...hike, distanza_m: 8100 }] });
    const restored = await loadWorkspace();
    expect(restored.activities).toHaveLength(1);
    expect(restored.activities[0]).toMatchObject({
      id: original.id,
      ...skiTour,
      distanceMeters: 8100,
      importedSport: { sport: 'hiking' },
    });
    await expect(
      undoChange({ id: second!.id, idempotencyKey: randomUUID() }),
    ).rejects.toMatchObject({ code: 'undo_conflict' });
    expect((await loadWorkspace()).activities).toEqual(restored.activities);
    await upload(token, { eliminati: [hike.uuid] });
    await upload(token, { allenamenti: [hike] });
    expect((await loadWorkspace()).activities).toHaveLength(0);
  });

  it.each(['correction', 'deletion', 'exclusion'])(
    'detaches only log files and audits the unlink on activity %s',
    async (reason) => {
      const { token } = await issueToken();
      const id = appleUuid(90);
      const recording = watchStrength(1);
      const file = libraryFileSchema.parse(
        await libraryUpload.handle(
          {
            name: 'strength.gif',
            bytes: Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', 'base64'),
          },
          { idempotencyKey: randomUUID() },
          owner,
        ),
      );
      const target = { workoutId: id, exerciseId: null, fileId: file.id, remove: false };
      const links = () =>
        libraryOperations['workout-files']({ workoutIds: [id], preparationOnly: false }, owner);
      await mutate({
        commands: [strengthPlan(90)],
        fileEdits: [{ ...target, usage: 'preparation' }],
        idempotencyKey: randomUUID(),
      });
      await mutate({
        commands: [
          {
            action: 'workout.complete',
            id,
            expectedRevision: 1,
            values: { status: 'completed', performedDate: appleWorkoutDate },
          },
        ],
        fileEdits: [{ ...target, usage: 'log' }],
        idempotencyKey: randomUUID(),
      });
      await upload(token, { allenamenti: [recording] });
      const {
        workouts: [linked],
        activities: [activity],
      } = await loadWorkspace();
      expect(linked!.completion?.activityId).toBe(activity!.id);
      const before = await links();
      expect(before).toHaveLength(2);
      if (reason === 'correction') {
        await records.operations['set-sport'](
          {
            id: activity!.id,
            expectedRevision: activity!.revision,
            selection: skiTour,
            confirmUnlink: { id, expectedRevision: linked!.revision },
            idempotencyKey: randomUUID(),
          },
          owner,
        );
      } else if (reason === 'deletion') {
        await upload(token, { eliminati: [recording.uuid] });
      } else {
        await source(recording.fonte, true);
      }
      const planned = (await loadWorkspace()).workouts[0]!;
      expect(planned.completion).toBeNull();
      const prep = before.filter((link) => link.usage === 'preparation');
      expect(await links()).toEqual(prep);
      const [entry] = await recentChanges();
      expect((await changeDetails({ id: entry!.id })).workoutFileChanges).toEqual([id]);
      if (reason === 'correction') {
        await undoChange({ id: entry!.id, idempotencyKey: randomUUID() });
        expect((await loadWorkspace()).workouts[0]!.completion).toEqual(linked!.completion);
        const restored = await links();
        expect(restored).toHaveLength(before.length);
        expect(restored).toEqual(expect.arrayContaining(before));
      } else {
        await save({
          action: 'workout.complete',
          id,
          expectedRevision: planned.revision,
          values: { status: 'completed', performedDate: appleWorkoutDate },
        });
        expect(await links()).toEqual(prep);
      }
    },
  );

  it('checks both reviewed revisions and undoes a sport correction and unlink together', async () => {
    const { token } = await issueToken();
    const workoutId = appleUuid(900);
    await save({
      action: 'workout.create',
      values: {
        id: workoutId,
        sport: 'hiking',
        title: 'Ridge hike',
        schedule: { kind: 'independent', date: appleWorkoutDate },
      },
    });
    await save({
      action: 'workout.complete',
      id: workoutId,
      expectedRevision: 1,
      values: {
        status: 'partial',
        performedDate: appleWorkoutDate,
        rpe: 6,
        reason: 'Cold',
        notes: 'Turned back early',
      },
    });
    await upload(token, { allenamenti: [appleWorkout(1, { attivita: 'hiking' })] });
    const state = await loadWorkspace();
    const workout = state.workouts[0]!;
    const activity = state.activities[0]!;
    expect(workout.completion?.activityId).toBe(activity.id);
    const edit = {
      id: activity.id,
      expectedRevision: activity.revision,
      selection: skiTour,
      idempotencyKey: randomUUID(),
    };
    const write = records.operations['set-sport'];
    for (const confirmUnlink of [
      undefined,
      { id: workout.id, expectedRevision: workout.revision - 1 },
      { id: randomUUID(), expectedRevision: workout.revision },
    ])
      await expect(write({ ...edit, confirmUnlink }, owner)).rejects.toMatchObject({
        code: 'STALE_REVISION',
      });
    expect(await loadWorkspace()).toEqual(state);
    const confirmed = {
      ...edit,
      confirmUnlink: { id: workout.id, expectedRevision: workout.revision },
    };
    await write(confirmed, owner);
    await write(confirmed, owner);
    expect((await loadWorkspace()).workouts[0]?.completion).toBeNull();
    const edits = (await recentChanges()).filter((item) => item.summary === 'activity.setSport');
    expect(edits).toHaveLength(1);
    expect(edits[0]).toMatchObject({ affectedCount: 2 });
    await undoChange({ id: edits[0]!.id, idempotencyKey: randomUUID() });
    const undone = await loadWorkspace();
    expect(undone.activities[0]).toEqual({ ...activity, revision: activity.revision + 2 });
    expect(undone.workouts[0]?.completion).toEqual(workout.completion);
  });

  it('offers a phone-reachable HTTPS pairing URL and permits loopback only in an isolated browser test', async () => {
    const originalFlag = process.env.ATHLETE_PANEL_E2E;
    try {
      vi.stubEnv('ATHLETE_PANEL_E2E', 'false');
      for (const appOrigin of [
        'http://127.0.0.1:3000',
        'https://localhost',
        'https://127.0.0.8',
        'https://[::1]',
        'https://watch.localhost',
        'https://[::ffff:127.0.0.1]',
        'https://0.0.0.0',
        'https://[::]',
        'https://phone:password@athlete.example',
        'http://athlete.example',
      ]) {
        vi.stubEnv('APP_ORIGIN', appOrigin);
        expect((await status()).uploadUrl).toBeNull();
        await expect(issueToken()).rejects.toMatchObject({ code: 'upload_url_unavailable' });
      }
      vi.stubEnv('APP_ORIGIN', origin);
      expect((await issueToken()).status.uploadUrl).toBe(origin + '/api/apple-health/workouts');
      vi.stubEnv('APP_ORIGIN', 'http://127.0.0.1:3000');
      vi.stubEnv('ATHLETE_PANEL_E2E', 'true');
      expect((await issueToken()).status.uploadUrl).toBe(
        'http://127.0.0.1:3000/api/apple-health/workouts',
      );
      vi.stubEnv('DATABASE_URL', databaseUrl.replace(/_test$/, '_owner'));
      expect(isIsolatedTestInstance()).toBe(false);
    } finally {
      vi.stubEnv('APP_ORIGIN', origin);
      vi.stubEnv('DATABASE_URL', databaseUrl);
      vi.stubEnv('ATHLETE_PANEL_E2E', originalFlag);
    }
  });

  it('upgrades already imported sports while preserving their identity and unknown workout types', async () => {
    const types = ['swim_bike_run', 'pilates', 'elliptical', 'activity_444'];
    const records = types.map((attivita, i) => {
      const facts = normalizeWorkout(appleWorkout(i + 1, { attivita }), 'UTC')!.facts;
      return { ...facts, id: appleUuid(i + 50), revision: 1 };
    });
    await transaction(async (tx) => {
      for (const record of records) {
        const type = record.appleHealth.workoutType;
        await recordsRepository.save(
          'activity',
          {
            ...record,
            sport: type,
            sportSubgroup: null,
            sportResolution: 'unresolved',
            title: type === 'swim_bike_run' ? 'Swim bike run' : record.title,
          },
          tx,
        );
      }
      await tx.unsafe(
        await readFile('plugins/activity-records/migrations/005-apple-workout-sports.sql', 'utf8'),
      );
    });
    const after = (await loadWorkspace()).activities;
    expect(after).toHaveLength(4);
    for (const record of records)
      expect(after.find((item) => item.id === record.id)).toMatchObject({
        ...record,
        revision: record.sportResolution === 'resolved' ? 2 : 1,
      });
  });

  it('backfills tennis, rowing and HIIT in place and keeps history resends idempotent', async () => {
    const { token } = await issueToken();
    const types = ['tennis', 'rowing', 'high_intensity_interval_training', 'activity_444'];
    const workouts = types.map((attivita, index) =>
      appleWorkout(index + 1, { attivita, percorso: appleRoutePoints }),
    );
    await upload(token, { allenamenti: workouts });
    const original = (await loadWorkspace()).activities;
    const routes = () =>
      connection()`select activity_id,gpx from activity_records.routes order by activity_id`;
    const originalRoutes = await routes();
    const recordsMigration = await readFile(
      'plugins/activity-records/migrations/006-apple-sport-aliases.sql',
      'utf8',
    );
    const windowsMigration = await readFile(
      'plugins/apple-health/migrations/004-workout-window-sports.sql',
      'utf8',
    );
    await transaction(async (tx) => {
      for (const activity of original) {
        const type = activity.appleHealth!.workoutType;
        await recordsRepository.save(
          'activity',
          {
            ...activity,
            sport: type,
            sportSubgroup: null,
            sportResolution: 'unresolved',
            title:
              type === 'high_intensity_interval_training'
                ? 'High intensity interval training'
                : activity.title,
          },
          tx,
        );
      }
      for (const workout of workouts)
        await tx`update apple_health.workout_windows set sport=${workout.attivita} where workout_uuid=${workout.uuid}`;
      await tx.unsafe(recordsMigration);
      await tx.unsafe(windowsMigration);
    });
    const migrated = (await loadWorkspace()).activities;
    expect(migrated).toEqual(
      original.map((activity) => ({
        ...activity,
        revision: activity.sportResolution === 'resolved' ? 2 : 1,
      })),
    );
    expect(
      await connection()`select sport from apple_health.workout_windows order by workout_uuid`,
    ).toEqual(
      ['racket_sports', 'water_sports', 'fitness_equipment', 'activity_444'].map((sport) => ({
        sport,
      })),
    );
    await upload(token, { allenamenti: workouts });
    expect((await loadWorkspace()).activities).toEqual(migrated);
    expect(await routes()).toEqual(originalRoutes);
  });

  it('remembers early deletions across retries without reporting an unrelated sample as a workout', async () => {
    const { token } = await issueToken();
    await upload(token, { eliminati: [appleUuid(1), appleUuid(1)] });
    await upload(token, { eliminati: [appleUuid(1)] });
    expect(await status()).toMatchObject({ lastUploadAt: null, lastBatch: null, sources: [] });
    expect(await connection()`select uuid from apple_health.workouts`).toHaveLength(0);
    expect(await connection()`select uuid_hash from apple_health.deleted_samples`).toEqual([
      { uuid_hash: expect.stringMatching(/^[a-f0-9]{64}$/) },
    ]);
    for (const inviato of ['2026-11-26T10:00:00Z', '2026-11-28T10:00:00Z'])
      await upload(token, { inviato, allenamenti: [appleWorkout(1)] });
    expect((await loadWorkspace()).activities).toHaveLength(0);
    expect(await status()).toMatchObject({ lastUploadAt: null, sources: [] });
    await upload(token, { allenamenti: [appleWorkout(2, { fonte: 'Copied watch' })] });
    await source('Copied watch', true);
    const excluded = appleWorkout(3, { fonte: 'Copied watch' });
    await upload(token, { allenamenti: [excluded] });
    const received = (await status()).lastUploadAt;
    await upload(token, { eliminati: [appleUuid(3)] });
    expect((await status()).lastUploadAt).toBe(received);
    await source('Copied watch', false);
    await upload(token, { allenamenti: [excluded] });
    expect((await loadWorkspace()).activities).toHaveLength(0);
  });

  it('uses the same approved coach for Apple climb evidence, a reviewed zone change and a strength log', async () => {
    await setZones([125, 135, 160]);
    const workoutId = randomUUID();
    await save(
      {
        action: 'workout.create',
        values: {
          id: workoutId,
          title: 'Strength',
          sport: 'fitness_equipment',
          schedule: { kind: 'independent', date: appleWorkoutDate },
          exercises: [{ name: 'Step-up' }],
        },
      },
      {
        action: 'workout.complete',
        id: workoutId,
        expectedRevision: 1,
        values: { status: 'completed', performedDate: appleWorkoutDate },
      },
    );
    const device = await issueToken();
    const start = Date.parse(appleWorkoutDate + 'T09:12:00Z');
    // Known constant pace and slope, with a 15 minute warm-up outside the chosen hour.
    const climbing = appleWorkout(1, {
      durata_s: 4510,
      fine: new Date(start + 4510000).toISOString(),
      percorso: Array.from({ length: 451 }, (_, i) => ({
        lat: 45 + i * 0.00015,
        lon: 9,
        alt: 120 + i,
        t: new Date(start + i * 10000).toISOString(),
      })),
    });
    await upload(device.token, {
      allenamenti: [climbing, watchStrength(2)],
      campioni: Array.from({ length: 3601 }, (_, i) =>
        appleHeartRate(100 + i, 900 + i, i < 1800 ? 140 : 146),
      ),
    });
    async function pair(recordings: 'all' | { id: string; sensors: string[] }[]) {
      const label = 'Uphill coach',
        { id, token, code } = await startConnection({ label });
      const { reviewedAt } = await inspectConnection({ id });
      const choice = {
        kind: 'pair',
        id,
        terms: 1,
        label,
        role: 'Full coaching',
        reviewedAt,
        weekStartsOn: 1,
        expiresInHours: 24,
        recordings,
      };
      const { review } = await previewRole(choice);
      await approveConnection({ choice, review, code });
      return token;
    }
    const token = await pair('all');
    expect((await discoverForToken(token)).skills).toContain('athlete-panel-threshold-tests');
    const { options } = await activityOptionsForToken(token, {});
    const { id, revision } = options.find((o) => o.sport === 'running')!;
    const query = { id, revision, streams: ['heartRate', 'gps'], window: { from: 900, to: 4500 } };
    const first = await activitySamplesForToken(token, query);
    const rest = await activitySamplesForToken(token, { ...query, after: first.next });
    expect(rest.next).toBeNull();
    expect(first.heartRate!.readings.length + rest.heartRate!.readings.length).toBe(3601);
    const { whole, firstHalf, secondHalf, heartRateChangePercent } = first.summary!;
    expect(whole.heartRate!.coveredSeconds).toBe(3600);
    expect(whole.gps!.coveredSeconds).toBe(3600);
    expect(firstHalf.gps!.distanceMeters).toBeCloseTo(secondHalf.gps!.distanceMeters!);
    expect(heartRateChangePercent).toBeCloseTo(4.29);
    const startBpm = first.heartRate!.readings[0]!.bpm;
    expect(startBpm).toBe(140);
    const zones = [125, startBpm, 160];
    const { context, contextDigest } = await contextForToken(token);
    const change = await submitProposal(token, {
      summary:
        'Running AeT estimate from the steady 60-minute Apple climb on ' +
        appleWorkoutDate +
        ' at 4.29% HR drift and 140 bpm starting HR. Review the running boundary.',
      contextDigest,
      idempotencyKey: randomUUID(),
      commands: [
        {
          action: 'profile.set',
          expectedRevision: context.profile!.revision,
          values: {
            heartRateZones: { running: zones, cycling: context.profile!.heartRateZones.cycling },
          },
        },
      ],
    });
    await reviewProposal({ id: change.id, digest: change.digest });
    expect((await loadWorkspace()).profile!.heartRateZones.running).toEqual([125, 135, 160]);
    await applyProposal({ id: change.id, digest: change.digest, idempotencyKey: randomUUID() });
    expect((await loadWorkspace()).profile!.heartRateZones.running).toEqual(zones);
    const strength = await contextForToken(token, { from: appleWorkoutDate, to: appleWorkoutDate });
    const entry = strength.context.workouts.find((w) => w.id === workoutId)!;
    const log = await submitProposal(token, {
      contextDigest: strength.contextDigest,
      summary: 'Log the athlete-reported Step-up load',
      idempotencyKey: randomUUID(),
      commands: [
        {
          action: 'workout.logStrengthLoads',
          id: workoutId,
          expectedRevision: entry.revision,
          loads: [{ exerciseId: 'slot-1', exerciseName: 'Step-up', load: { weightKg: 12 } }],
        },
      ],
    });
    expect(log.id).toBeTruthy();
    expect(
      (await loadWorkspace()).workouts.find((w) => w.id === workoutId)?.completion?.strengthLoads?.[
        'slot-1'
      ],
    ).toBeUndefined();
    const restricted = await pair([
      { id: options.find((o) => o.id !== id)!.id, sensors: ['heartRate'] },
    ]);
    await expect(activitySamplesForToken(restricted, query)).rejects.toMatchObject({
      code: 'forbidden',
    });
    await expect(
      activitySamplesForToken(restricted, { ...query, after: first.next }),
    ).rejects.toThrow();
  });

  describe('automatic cross-source heart rate', () => {
    const donor = 'Synthetic Apple Watch';
    const { workout, campioni, window } = appleTreadmill(donor);
    const register = appleWorkout(2, {
      attivita: 'swimming',
      inizio: appleWorkoutDate + 'T13:00:00Z',
      fine: appleWorkoutDate + 'T13:45:00Z',
    });
    const allenamenti = [register, workout];
    async function matched() {
      const { token } = await issueToken();
      await upload(token, { allenamenti, campioni });
      expect(await appleSampleCounts()).toEqual([{ workout_uuid: workout.uuid, n: 451 }]);
      return token;
    }

    it('recovers fresh pre-upgrade staging on the worker without replay and respects expiry', async () => {
      const token = await matched();
      // Include a pre-upgrade heart-only recording in a separate window.
      const offset = (value: string) => new Date(Date.parse(value) + 86400000).toISOString();
      const { workout: run, belt, watch } = appleBeltRun();
      const second = {
        ...run,
        uuid: appleUuid(20),
        inizio: offset(run.inizio),
        fine: offset(run.fine),
        percorso: undefined,
      };
      await upload(token, { allenamenti: [second] });
      const samples = [...belt, ...watch].map((s) => ({
        ...s,
        inizio: offset(s.inizio),
        fine: offset(s.fine),
      }));
      for (let i = 0; i < samples.length; i += 5000)
        await upload(token, { campioni: samples.slice(i, i + 5000) });
      // Recreate the state left by the former exact-only importer.
      const sql = connection();
      await sql`update apple_health.heart_rate_samples set workout_uuid=null`;
      await sql`update apple_health.workout_windows set reviewed_writer=null,mean_per_second=false`;
      await sql`update apple_health.heart_rate_samples set received_at=now()-interval '49 hours' where uuid=${campioni[0]!.uuid}`;
      const before =
        await sql`select uuid, received_at from apple_health.heart_rate_samples where uuid<>${campioni[0]!.uuid} order by uuid`;
      await apple.schedule();
      await apple.schedule();
      expect(await appleSampleCounts()).toEqual([
        { workout_uuid: workout.uuid, n: 450 },
        { workout_uuid: second.uuid, n: 10010 },
        { workout_uuid: null, n: 7 },
      ]);
      expect(
        await sql`select uuid,received_at from apple_health.heart_rate_samples order by uuid`,
      ).toEqual(before);
      await upload(token, { campioni });
      expect(await appleSampleCounts()).toEqual([
        { workout_uuid: workout.uuid, n: 451 },
        { workout_uuid: second.uuid, n: 10010 },
        { workout_uuid: null, n: 7 },
      ]);
    });

    it.each(['workout first', 'Heart first'])(
      'matches automatically in batches, %s',
      async (order) => {
        const { token } = await issueToken();
        const batches = [
          { allenamenti },
          { campioni: campioni.slice(0, 200) },
          { campioni: campioni.slice(200) },
        ];
        if (order === 'Heart first') batches.reverse();
        for (const batch of batches) await upload(token, batch);
        expect(await appleSampleCounts()).toEqual([{ workout_uuid: workout.uuid, n: 451 }]);
        await upload(token, { allenamenti, campioni });
        expect(await appleSampleCounts()).toEqual([{ workout_uuid: workout.uuid, n: 451 }]);
        const { token: agent, grant } = await pairAgent({
          role: 'Full coaching',
          recordings: 'all',
        });
        const query = { ...(await selectOnlyRun(agent)), window };
        await setZones([130, 143]);
        expect(await heartRateZones(query.id)).toMatchObject({ secondsByZone: [900, 1800, 1800] });
        const result = await activitySamplesForToken(agent, query);
        expect(result.heartRate?.total).toBe(361);
        expect(result.summary?.firstHalf.heartRate).toEqual({
          averageBpm: 140,
          coveredSeconds: 1800,
        });
        expect(result.summary?.secondHalf.heartRate).toEqual({
          averageBpm: 146,
          coveredSeconds: 1800,
        });
        expect(result.summary?.heartRateChangePercent).toBeCloseTo(4.2857, 4);
        expect(JSON.stringify(result)).not.toMatch(
          /Synthetic Apple Watch|Watchletic|recordingSource|workout_uuid/,
        );
        for (const role of ['Analyse', 'Plan'] as const) {
          const denied = await pairAgent({ role });
          await expect(activitySamplesForToken(denied.token, query)).rejects.toMatchObject({
            code: 'forbidden',
          });
        }
        const limited = await pairAgent({ recordings: [{ id: query.id, sensors: [] }] });
        await expect(activitySamplesForToken(limited.token, query)).rejects.toMatchObject({
          code: 'forbidden',
        });
        await revokeGrant({ id: grant.id });
        await expect(activitySamplesForToken(agent, query)).rejects.toMatchObject({
          code: 'invalid_grant',
        });
      },
    );

    const review = (activityId: string) => apple.operations['heart-review']({ activityId });
    const decide = (activityId: string, stamp: string, decision: 'use' | 'withdraw' = 'use') =>
      apple.operations['decide-heart-review']({ activityId, stamp, decision });

    it('matches a full page once when statistics still describe an empty staging table', async () => {
      const { token } = await issueToken();
      const { workout: run, belt } = appleBeltRun();
      await upload(token, { allenamenti: [run] });
      await transaction(async (tx) => {
        // Simulate cleanup and ANALYZE immediately before another history import.
        // Leave allocated pages so the planner estimates a single stored row.
        await tx`insert into apple_health.heart_rate_samples (uuid,recording_source,started_at,ended_at,bpm)
          select gen_random_uuid(),'Old sensor',now(),now(),140 from generate_series(1,5000)`;
        await tx`delete from apple_health.heart_rate_samples`;
        await tx`analyze apple_health.heart_rate_samples`;
        await tx`analyze apple_health.workout_windows`;
        await tx`set local statement_timeout='5s'`;
        for (const start of [0, 5000]) {
          expect(
            await importHeartRateSamples(tx, belt.slice(start, start + 5000), { ranges: [] }),
          ).toMatchObject({
            received: 5000,
            staged: start === 0 ? 5000 : 0,
            matched: start,
            reconciled: start,
          });
        }
      });
      expect(await appleSampleCounts()).toEqual([{ workout_uuid: run.uuid, n: 10000 }]);
    });

    it.each(['workout first', 'belt first'])(
      'automatically matches the Decathlon belt and keeps Apple Watch out of agent pages, %s',
      async (order) => {
        const { token } = await issueToken();
        const { workout: run, belt, watch } = appleBeltRun();
        expect(belt).toHaveLength(10010);
        const workouts = { allenamenti: [register, run] };
        if (order === 'workout first') await upload(token, workouts);
        for (let i = 0; i < belt.length; i += 2100)
          await upload(token, { campioni: belt.slice(i, i + 2100) });
        if (order === 'belt first') {
          await upload(token, { campioni: watch });
          await upload(token, workouts);
        }
        const { token: agent, grant } = await pairAgent({
          role: 'Full coaching',
          recordings: 'all',
        });
        const q = await selectOnlyRun(agent);
        // The authorized agent can read the entire series before any owner UI is opened.
        expect((await activitySamplesForToken(agent, q)).heartRate?.total).toBe(10010);
        if (order === 'workout first') await upload(token, { campioni: watch });
        expect(await review(q.id)).toMatchObject({
          status: 'automatic',
          expiresAt: null,
          writer: 'Appareil Bluetooth',
          count: 10010,
          otherSources: [{ writer: donor, count: 7 }],
          perSecond: true,
          coverage: 4999 / 5007,
        });
        expect((await apple.operations.status()).heartRateReviews).toBeUndefined();
        await upload(token, { campioni: belt.slice(0, 2000) });
        await upload(token, { campioni: [appleHeartRate(30008, 88, 103)] });
        await upload(token, workouts);
        expect(await appleSampleCounts()).toEqual([
          { workout_uuid: run.uuid, n: 10010 },
          { workout_uuid: null, n: 8 },
        ]);
        await setZones([143, 150]);
        expect(await heartRateZones(q.id)).toMatchObject({ secondsByZone: [1800, 1800, 1405] });
        const { commands } = await discoverForToken(agent);
        expect(commands).toContain('activity-samples');
        expect(commands).not.toContain('decide-heart-review');
        const first = await readAgentSamplePage(agent, q);
        expect(first.heartRate).toMatchObject({ total: 10010, aggregation: 'mean-per-second' });
        let page = first,
          raw = 0,
          means = 0;
        for (;;) {
          expect(page.heartRate!.readings.every((r) => r.bpm !== 103)).toBe(true);
          raw += page.heartRate!.readings.length;
          means += page.heartRate!.secondMeans!.length;
          if (!page.next) break;
          page = await readAgentSamplePage(agent, { ...q, after: page.next });
        }
        expect({ raw, means }).toEqual({ raw: 10010, means: 4999 });
        const result = await readAgentSamplePage(agent, {
          ...q,
          window,
          streams: ['heartRate', 'gps'],
        });
        expect(result.summary).toMatchObject({
          whole: {
            heartRate: {
              coveredSeconds: 3600,
              observedSeconds: 3598,
              averageBpm: 143,
              observedAverageBpm: 143,
            },
            gps: { coveredSeconds: 3580 },
          },
          firstHalf: { heartRate: { observedSeconds: 1799, averageBpm: 140 } },
          secondHalf: { heartRate: { observedSeconds: 1799, averageBpm: 146 } },
        });
        expect(result.summary?.heartRateChangePercent).toBeCloseTo(4.2857, 4);
        expect(result.summary?.observedHeartRateChangePercent).toBeCloseTo(4.2857, 4);
        for (const role of ['Analyse', 'Plan'] as const) {
          const denied = await pairAgent({ role });
          await expect(activitySamplesForToken(denied.token, q)).rejects.toMatchObject({
            code: 'forbidden',
          });
        }
        const limited = await pairAgent({ recordings: [{ id: q.id, sensors: [] }] });
        await expect(activitySamplesForToken(limited.token, q)).rejects.toMatchObject({
          code: 'forbidden',
        });
        const current = await review(q.id);
        if (current.status !== 'automatic') throw new Error('Automatic match lost on replay');
        if (order === 'belt first') {
          await upload(token, {
            campioni: [appleHeartRate(30009, 250, 195, { fonte: 'Appareil Bluetooth' })],
          });
          expect(await review(q.id)).toMatchObject({ status: 'blocked', reason: 'quality' });
        } else {
          expect(await decide(q.id, current.stamp, 'withdraw')).toMatchObject({
            status: 'pending',
          });
          await upload(token, workouts);
          await upload(token, { campioni: belt.slice(0, 2000) });
          expect((await apple.operations.status()).heartRateReviews).toBeUndefined();
        }
        await expect(
          activitySamplesForToken(agent, { ...q, after: first.next }),
        ).rejects.toMatchObject({ code: 'stale_context' });
        expect((await activitySamplesForToken(agent, q)).heartRate?.total).toBe(0);
        await revokeGrant({ id: grant.id });
        await expect(activitySamplesForToken(agent, q)).rejects.toMatchObject({
          code: 'invalid_grant',
        });
      },
    );

    it('keeps a confirmed link past staging expiry and withdraws it after a sample deletion', async () => {
      const { token } = await issueToken();
      const alt = campioni.map((s) => ({ ...s, fonte: 'Heart only' }));
      const extra = appleHeartRate(7042, 450, 103);
      await upload(token, { allenamenti, campioni: [...alt, extra] });
      const { token: agent } = await pairAgent();
      const q = await selectOnlyRun(agent);
      const pending = await review(q.id);
      if (pending.status !== 'pending') throw new Error(JSON.stringify(pending));
      await decide(q.id, pending.stamp);
      await connection()`update apple_health.heart_rate_samples set received_at=now()-interval '49 hours'`;
      await apple.schedule();
      await upload(token, { allenamenti });
      expect(await appleSampleCounts()).toEqual([{ workout_uuid: workout.uuid, n: 451 }]);
      expect((await activitySamplesForToken(agent, q)).heartRate?.total).toBe(451);
      await upload(token, { eliminati: [alt[10]!.uuid] });
      expect((await activitySamplesForToken(agent, q)).heartRate?.total).toBe(0);
      await apple.schedule();
      await upload(token, { campioni: alt });
      expect(await appleSampleCounts()).toEqual([{ workout_uuid: null, n: 450 }]);
      await expect(decide(q.id, pending.stamp)).rejects.toMatchObject({ code: 'stale_context' });
    });

    it('prevents a withdrawn choice from being automatically restored after a competing writer disappears', async () => {
      const { token } = await issueToken();
      const extra = appleHeartRate(8000, 200, 125, { fonte: 'Second source' });
      await upload(token, { allenamenti, campioni: [...campioni, extra] });
      const { token: agent } = await pairAgent();
      const q = await selectOnlyRun(agent);
      const pending = await review(q.id);
      if (pending.status !== 'pending') throw new Error(JSON.stringify(pending));
      const linked = await decide(q.id, pending.stamp);
      if (linked.status !== 'reviewed') throw new Error(JSON.stringify(linked));
      const firstRemoval = await decide(q.id, linked.stamp, 'withdraw');
      if (firstRemoval.status !== 'pending') throw new Error('Expected unlinked readings');
      const relinked = await decide(q.id, firstRemoval.stamp);
      if (relinked.status !== 'reviewed') throw new Error('Expected confirmed link');
      const secondRemoval = await decide(q.id, relinked.stamp, 'withdraw');
      expect(secondRemoval).toMatchObject({
        status: 'pending',
        stamp: expect.not.stringMatching(firstRemoval.stamp),
      });
      await expect(decide(q.id, firstRemoval.stamp)).rejects.toMatchObject({
        code: 'stale_context',
      });
      expect((await activitySamplesForToken(agent, q)).heartRate?.total).toBe(0);
      await upload(token, { eliminati: [extra.uuid] });
      await upload(token, { allenamenti, campioni });
      expect((await activitySamplesForToken(agent, q)).heartRate?.total).toBe(0);
      expect(await review(q.id)).toMatchObject({ status: 'pending', otherSources: [] });
    });

    it('rechecks an automatic belt for late competition, exact readings, retention and exclusion', async () => {
      const { token } = await issueToken();
      const { workout: run, belt, watch } = appleBeltRun();
      await upload(token, { allenamenti: [run, register], campioni: watch });
      for (let i = 0; i < belt.length; i += 5000)
        await upload(token, { campioni: belt.slice(i, i + 5000) });
      const { token: agent } = await pairAgent();
      const q = await selectOnlyRun(agent);
      const automatic = await review(q.id);
      if (automatic.status !== 'automatic') throw new Error(JSON.stringify(automatic));
      const extra = Array.from({ length: 3 }, (_, i) => appleHeartRate(33000 + i, 200 + i, 121));
      await upload(token, { campioni: extra });
      expect((await activitySamplesForToken(agent, q)).heartRate?.total).toBe(0);
      expect(await review(q.id)).toMatchObject({ status: 'pending', count: 10010 });
      await upload(token, { eliminati: extra.map((s) => s.uuid) });
      expect(await review(q.id)).toMatchObject({ status: 'automatic', count: 10010 });
      await expect(decide(q.id, automatic.stamp, 'withdraw')).rejects.toMatchObject({
        code: 'stale_context',
      });
      const exact = appleHeartRate(34000, 50, 123, { fonte: run.fonte });
      await upload(token, { campioni: [exact] });
      expect((await activitySamplesForToken(agent, q)).heartRate?.total).toBe(1);
      await upload(token, { eliminati: [exact.uuid] });
      await connection()`update apple_health.heart_rate_samples set received_at=now()-interval '49 hours'`;
      await apple.schedule();
      expect(await appleSampleCounts()).toEqual([{ workout_uuid: run.uuid, n: 10010 }]);
      expect((await activitySamplesForToken(agent, q)).heartRate?.total).toBe(10010);
      await upload(token, {
        allenamenti: [{ ...register, uuid: appleUuid(4), fonte: 'Appareil Bluetooth' }],
      });
      await source('Appareil Bluetooth', true);
      await upload(token, { campioni: belt.slice(0, 5000) });
      expect(await appleSampleCounts()).toEqual([]);
      expect((await activitySamplesForToken(agent, q)).heartRate?.total).toBe(0);
    });

    it('pauses a dense automatic match for another credible writer until the owner picks one', async () => {
      const { token } = await issueToken();
      const belt = Array.from({ length: 4501 }, (_, i) =>
        appleHeartRate(10000 + i, i, 140, { fonte: 'Heart only' }),
      );
      await upload(token, { allenamenti, campioni: belt });
      const { token: agent } = await pairAgent();
      const q = await selectOnlyRun(agent);
      const first = await activitySamplesForToken(agent, q);
      expect(first.heartRate?.total).toBe(4501);
      expect(await review(q.id)).toMatchObject({ status: 'automatic', perSecond: false });
      await upload(token, { campioni });
      await expect(
        activitySamplesForToken(agent, { ...q, after: first.next }),
      ).rejects.toMatchObject({ code: 'stale_context' });
      expect((await activitySamplesForToken(agent, q)).heartRate?.total).toBe(0);
      const result = await review(q.id);
      if (result.status !== 'ambiguous') throw new Error(JSON.stringify(result));
      expect(result.choices.map((c) => c.writer).sort()).toEqual(['Heart only', donor]);
      expect((await apple.operations.status()).heartRateReviews).toMatchObject([
        { activityId: q.id },
      ]);
      const choice = result.choices.find((c) => c.writer === donor)!;
      expect(await decide(q.id, choice.stamp)).toMatchObject({
        status: 'reviewed',
        writer: donor,
        count: 451,
      });
      await expect(
        decide(q.id, result.choices.find((c) => c.writer !== donor)!.stamp),
      ).rejects.toMatchObject({ code: 'stale_context' });
      await upload(token, { allenamenti });
      expect((await activitySamplesForToken(agent, q)).heartRate?.total).toBe(451);
      expect(await appleSampleCounts()).toEqual([
        { workout_uuid: workout.uuid, n: 451 },
        { workout_uuid: null, n: 4501 },
      ]);
    });

    it('fills ten actionable heart-rate reminders past blocked, hidden and unresolved workouts', async () => {
      const { token } = await issueToken();
      // The first twelve series span a workout but disagree with its average.
      // The next two match, but one import has an issue and the other is hidden.
      const runs = Array.from({ length: 25 }, (_, i) => ({
        ...workout,
        uuid: appleUuid(9000 + i),
        durata_s: 301,
        inizio: appleHeartRate(1, i * 600, 140).inizio,
        fine: appleHeartRate(1, i * 600 + 301, 140).inizio,
        percorso: i === 12 ? [] : undefined,
      }));
      const samples = runs.flatMap((_, i) =>
        Array.from({ length: 31 }, (_, j) =>
          appleHeartRate(10000 + i * 31 + j, i * 600 + j * 10, i < 12 ? 120 : 140, {
            fonte: 'Heart only',
          }),
        ),
      );
      await upload(token, { allenamenti: runs, campioni: samples });
      const sql = connection();
      const rows = await sql<{ activity_id: string; issues: Record<string, string> }[]>`
        select activity_id,issues from apple_health.workouts order by uuid`;
      expect(rows).toHaveLength(runs.length);
      expect(rows[12]!.issues).not.toEqual({});
      await sql`update activity_records.records set deleted=true
        where kind='activity' and id=${rows[13]!.activity_id}`;
      // The last recording expires first, regardless of workout order.
      await sql`update apple_health.heart_rate_samples set received_at=now()-interval '1 hour'
        where started_at>=${runs[24]!.inizio}`;
      const reminders = (await status()).heartRateReviews;
      expect(reminders?.map((row) => row.activityId)).toEqual(
        [rows[24]!, ...rows.slice(14, 23)].map((r) => r.activity_id),
      );
      for (const row of reminders!) {
        expect(await review(row.activityId)).toMatchObject({
          status: 'pending',
          expiresAt: row.expiresAt,
        });
      }
      const first = await review(rows[24]!.activity_id);
      if (first.status !== 'pending') throw new Error('Expected reviewable heart rate');
      await decide(rows[24]!.activity_id, first.stamp);
      expect((await status()).heartRateReviews?.map((row) => row.activityId)).toEqual(
        rows.slice(14, 24).map((r) => r.activity_id),
      );
    });

    it('rechecks competing sources, overlaps, exclusions and expiry before confirming one writer', async () => {
      const { token } = await issueToken();
      const alt = campioni.map((s, i) => ({ ...s, uuid: appleUuid(10000 + i), fonte: 'Belt' }));
      await upload(token, { allenamenti, campioni: [...alt, ...campioni] });
      const { token: agent } = await pairAgent();
      const q = await selectOnlyRun(agent);
      expect(await review(q.id)).toMatchObject({ status: 'ambiguous' });
      await source(donor, true);
      const pending = await review(q.id);
      if (pending.status !== 'pending') throw new Error(JSON.stringify(pending));
      await upload(token, { allenamenti: [{ ...workout, uuid: appleUuid(3), fonte: 'Strava' }] });
      await expect(decide(q.id, pending.stamp)).rejects.toMatchObject({ code: 'stale_context' });
      await upload(token, { eliminati: [appleUuid(3)] });
      const active = await review(q.id);
      if (active.status !== 'pending') throw new Error(JSON.stringify(active));
      await connection()`update apple_health.heart_rate_samples set received_at=now()-interval '49 hours'`;
      await expect(decide(q.id, active.stamp)).rejects.toMatchObject({ code: 'stale_context' });
      expect(await review(q.id)).toEqual({ status: 'unavailable' });
      await upload(token, { campioni: alt });
      const fresh = await review(q.id);
      if (fresh.status !== 'pending') throw new Error(JSON.stringify(fresh));
      await decide(q.id, fresh.stamp);
      await upload(token, { allenamenti: [{ ...register, uuid: appleUuid(4), fonte: 'Belt' }] });
      await source('Belt', true);
      await upload(token, { campioni: alt });
      expect((await activitySamplesForToken(agent, q)).heartRate?.total).toBe(0);
      expect(await appleSampleCounts()).toEqual([]);
    });

    const outdoorRun = appleOutdoorRun();
    const outdoorSamples = (gap: boolean, fonte = donor) =>
      outdoorHeart(gap).map(({ elapsedSeconds, bpm }, i) =>
        appleHeartRate(100 + i, elapsedSeconds, bpm, { fonte }),
      );

    it.each([
      { writer: 'exact', gap: false, attached: 1002, covered: 5005 },
      { writer: 'alternate', gap: false, attached: 1002, covered: 5005 },
      { writer: 'exact', gap: true, attached: 996, covered: 4968 },
      { writer: 'alternate', gap: true, attached: 0, covered: 0 },
    ])(
      'outdoor run with 103 seconds off the timer reads $attached from $writer writer, cooldown gap $gap',
      async ({ writer, gap, attached, covered }) => {
        const { token } = await issueToken();
        const heart = outdoorSamples(gap, writer === 'exact' ? outdoorRun.fonte : donor);
        await upload(token, { allenamenti: [register, outdoorRun], campioni: heart });
        expect(await appleSampleCounts()).toEqual([
          { workout_uuid: attached ? outdoorRun.uuid : null, n: heart.length },
        ]);
        const { token: agent } = await pairAgent({ role: 'Full coaching', recordings: 'all' });
        const query = await selectOnlyRun(agent);
        const all = await activitySamplesForToken(agent, query);
        expect(all.heartRate).toMatchObject({
          total: attached,
          source: attached ? 'apple-health' : null,
        });
        const both = { ...query, streams: ['heartRate', 'gps'] };
        const complete = { ...both, window: { from: 0, to: 5007 } };
        const full = await activitySamplesForToken(agent, complete);
        expect(full).toMatchObject({
          durationSeconds: 4904,
          elapsedSeconds: 5007,
          gps: { total: 4904 },
          summary: {
            whole: {
              gps: { coveredSeconds: 4949, distanceMeters: expect.any(Number) },
              heartRate: { coveredSeconds: covered },
            },
          },
        });
        expect(full.heartRate).toEqual(all.heartRate);
        if (!attached) {
          const times = full.gps!.points.map((p) => p.elapsedSeconds);
          let after = full.next;
          while (after) {
            const page = await activitySamplesForToken(agent, { ...complete, after });
            times.push(...page.gps!.points.map((p) => p.elapsedSeconds));
            after = page.next;
          }
          expect(times).toHaveLength(4904);
          expect(times.length - new Set(times).size).toBe(7);
          expect(times.filter((t, i) => i && t! - times[i - 1]! > 15)).toEqual([4153, 4681]);
        }
        const effort = await activitySamplesForToken(agent, { ...both, window });
        expect(effort).toMatchObject({
          heartRate: { total: attached ? 721 : 0 },
          summary: {
            whole: {
              heartRate: { coveredSeconds: attached ? 3600 : 0 },
              gps: { coveredSeconds: 3580 },
            },
          },
        });
      },
    );

    it('withholds alternate HR on an invalid route update even when the previous GPX survives', async () => {
      const { token } = await issueToken();
      await upload(token, { allenamenti: [register, outdoorRun], campioni: outdoorSamples(false) });
      const log = vi.spyOn(console, 'info').mockImplementation(() => {});
      try {
        await upload(token, { allenamenti: [{ ...outdoorRun, percorso: [] }] });
        expect(JSON.parse(log.mock.calls.at(-1)![0])).toEqual({
          event: 'apple_heart_rate_import',
          received: 0,
          matched: 0,
          staged: 0,
          skipped: 0,
          reconciled: 0,
          crossSource: 0,
          detached: 1002,
        });
      } finally {
        log.mockRestore();
      }
      const { token: agent } = await pairAgent();
      const query = await selectOnlyRun(agent);
      const result = await activitySamplesForToken(agent, {
        ...query,
        streams: ['gps', 'heartRate'],
      });
      expect(result.gps?.total).toBe(4904);
      expect(result.heartRate?.source).toBeNull();
      await upload(token, { allenamenti: [{ ...outdoorRun, percorso: undefined }] });
      expect(await appleSampleCounts()).toEqual([{ workout_uuid: null, n: 1002 }]);
      await upload(token, { allenamenti: [outdoorRun] });
      expect(await appleSampleCounts()).toEqual([{ workout_uuid: outdoorRun.uuid, n: 1002 }]);
    });

    it('loses the whole series on a single late secondary writer and recovers after deletion', async () => {
      const { token } = await issueToken();
      const other = {
        ...register,
        uuid: appleUuid(3),
        fonte: 'Another sensor',
        inizio: appleWorkoutDate + 'T15:00:00Z',
        fine: appleWorkoutDate + 'T15:45:00Z',
      };
      const incidental = appleHeartRate(9000, 4851, 146, { fonte: other.fonte });
      await upload(token, {
        allenamenti: [register, outdoorRun, other],
        campioni: outdoorSamples(false),
      });
      expect(await appleSampleCounts()).toEqual([{ workout_uuid: outdoorRun.uuid, n: 1002 }]);
      await upload(token, { campioni: [incidental] });
      expect(await appleSampleCounts()).toEqual([{ workout_uuid: null, n: 1003 }]);
      await upload(token, { eliminati: [incidental.uuid] });
      await upload(token, { campioni: [incidental] });
      expect(await appleSampleCounts()).toEqual([{ workout_uuid: outdoorRun.uuid, n: 1002 }]);
    });

    it('detaches alternate HR when a hidden Strava copy counts the full elapsed time', async () => {
      const { token } = await issueToken();
      await upload(token, { allenamenti: [register, outdoorRun], campioni: outdoorSamples(false) });
      expect(await appleSampleCounts()).toEqual([{ workout_uuid: outdoorRun.uuid, n: 1002 }]);
      const copy = {
        ...outdoorRun,
        uuid: appleUuid(4),
        fonte: 'Strava',
        durata_s: 5007,
        percorso: undefined,
      };
      await upload(token, { allenamenti: [copy] });
      const [retained] = await connection()`
          select a.deleted as hidden, not i.deleted as live from apple_health.workouts i
          join apple_health.workout_windows w on i.uuid=w.workout_uuid
          join activity_records.records a on a.kind='activity' and a.id=i.activity_id::text
          where i.uuid=${copy.uuid}`;
      expect(retained).toEqual({ hidden: true, live: true });
      expect(await appleSampleCounts()).toEqual([{ workout_uuid: null, n: 1002 }]);
      const { token: agent } = await pairAgent();
      const query = await selectOnlyRun(agent);
      expect((await activitySamplesForToken(agent, query)).heartRate?.source).toBeNull();
    });

    it('waits for source registration and a complete Heart history after expiry', async () => {
      const { token } = await issueToken();
      await upload(token, { allenamenti: [workout], campioni });
      expect(await appleSampleCounts()).toEqual([{ workout_uuid: null, n: 451 }]);
      await connection()`update apple_health.heart_rate_samples set received_at=now()-interval '49 hours'`;
      await apple.schedule();
      await upload(token, { allenamenti });
      expect(await appleSampleCounts()).toEqual([]);
      await upload(token, { campioni: campioni.slice(0, 200) });
      expect(await appleSampleCounts()).toEqual([{ workout_uuid: null, n: 200 }]);
      await upload(token, { campioni: campioni.slice(200) });
      expect(await appleSampleCounts()).toEqual([{ workout_uuid: workout.uuid, n: 451 }]);
    });

    it('reevaluates earlier samples on source registration and on summary corrections', async () => {
      const { token } = await issueToken();
      await upload(token, { allenamenti: [workout], campioni });
      expect(await appleSampleCounts()).toEqual([{ workout_uuid: null, n: 451 }]);
      await upload(token, { allenamenti: [register] });
      expect(await appleSampleCounts()).toEqual([{ workout_uuid: workout.uuid, n: 451 }]);
      for (const statistiche of [null, appleWorkout(1).statistiche]) {
        await upload(token, { allenamenti: [{ ...workout, statistiche }] });
        expect(await appleSampleCounts()).toEqual([{ workout_uuid: null, n: 451 }]);
        await upload(token, { allenamenti: [workout] });
        expect(await appleSampleCounts()).toEqual([{ workout_uuid: workout.uuid, n: 451 }]);
      }
      await upload(token, { allenamenti: [{ ...workout, fine: 'invalid' }] });
      expect(await appleSampleCounts()).toEqual([{ workout_uuid: null, n: 451 }]);
      await upload(token, { allenamenti: [workout] });
      expect(await appleSampleCounts()).toEqual([{ workout_uuid: workout.uuid, n: 451 }]);
    });

    it('invalidates an agent page when even one exact reading displaces the alternate series', async () => {
      const { token } = await issueToken();
      const dense = Array.from({ length: 4501 }, (_, i) => appleHeartRate(100 + i, i, 140));
      await upload(token, { allenamenti, campioni: dense });
      const { token: agent } = await pairAgent();
      const query = await selectOnlyRun(agent);
      const first = await activitySamplesForToken(agent, query);
      expect(first.heartRate?.total).toBe(4501);
      expect(first.next).toBeTruthy();
      await upload(token, { campioni: [appleHeartRate(8000, 50, 122, { fonte: 'Watchletic' })] });
      expect(await appleSampleCounts()).toEqual([
        { workout_uuid: workout.uuid, n: 1 },
        { workout_uuid: null, n: 4501 },
      ]);
      await expect(
        activitySamplesForToken(agent, { ...query, after: first.next }),
      ).rejects.toMatchObject({ code: 'stale_context' });
      expect((await activitySamplesForToken(agent, query)).heartRate?.total).toBe(1);
      await upload(token, { eliminati: [appleUuid(8000)] });
      expect(await appleSampleCounts()).toEqual([{ workout_uuid: workout.uuid, n: 4501 }]);
    });

    it.each(['cycling', 'walking', 'hiking'])(
      'matches a %s recording and retains chart restrictions',
      async (attivita) => {
        const { token } = await issueToken();
        await upload(token, { allenamenti: [register, { ...workout, attivita }], campioni });
        const { token: agent } = await pairAgent();
        const { options } = await activityOptionsForToken(agent, { sport: attivita });
        const { id, revision } = options[0]!;
        expect(
          (await activitySamplesForToken(agent, { id, revision, streams: ['heartRate'] })).heartRate
            ?.total,
        ).toBe(451);
        await setZones([], [130, 143]);
        expect((await heartRateZones(id)).status).toBe(
          attivita === 'cycling' ? 'ready' : 'unavailable',
        );
      },
    );

    it('accepts a consistent late batch, respects containment and follows a corrected window', async () => {
      const token = await matched();
      await upload(token, {
        campioni: [
          appleHeartRate(901, 4501, 140),
          appleHeartRate(902, 4499, 140, { fine: appleWorkoutDate + 'T10:27:02Z' }),
          appleHeartRate(903, 5, 128),
        ],
      });
      expect(await appleSampleCounts()).toEqual([
        { workout_uuid: workout.uuid, n: 452 },
        { workout_uuid: null, n: 2 },
      ]);
      await upload(token, { allenamenti: [{ ...workout, fine: appleWorkoutDate + 'T10:27:05Z' }] });
      expect(await appleSampleCounts()).toEqual([{ workout_uuid: workout.uuid, n: 454 }]);
      await upload(token, {
        allenamenti: [
          {
            ...workout,
            inizio: appleWorkoutDate + 'T14:00:00Z',
            fine: appleWorkoutDate + 'T15:15:01Z',
          },
        ],
      });
      expect(await appleSampleCounts()).toEqual([{ workout_uuid: null, n: 454 }]);
    });

    it.each(['swimming', 'hidden copy', 'unknown'])(
      'withdraws on a late overlapping %s window and recovers after deletion',
      async (kind) => {
        const token = await matched();
        const other = {
          ...workout,
          uuid: appleUuid(4),
          ...(kind === 'swimming'
            ? { attivita: 'swimming', fonte: 'Third source' }
            : { fonte: kind === 'unknown' ? null : 'Strava' }),
        };
        await upload(token, { allenamenti: [other] });
        expect(await appleSampleCounts()).toEqual([{ workout_uuid: null, n: 451 }]);
        await upload(token, { campioni });
        expect(await appleSampleCounts()).toEqual([{ workout_uuid: null, n: 451 }]);
        await upload(token, { eliminati: [other.uuid] });
        expect(await appleSampleCounts()).toEqual([{ workout_uuid: workout.uuid, n: 451 }]);
      },
    );

    it('retains a valid series past 48 hours but never renews it when a later conflict detaches it', async () => {
      const token = await matched();
      await connection()`update apple_health.heart_rate_samples set received_at=now()-interval '49 hours'`;
      await apple.schedule();
      await upload(token, { allenamenti: [{ ...workout, fine: appleWorkoutDate + 'T10:27:05Z' }] });
      expect(await appleSampleCounts()).toEqual([{ workout_uuid: workout.uuid, n: 451 }]);
      await upload(token, { campioni: [appleHeartRate(903, 5, 128)] });
      expect(await appleSampleCounts()).toEqual([{ workout_uuid: workout.uuid, n: 452 }]);
      await upload(token, { allenamenti: [appleWorkout(3, { fonte: 'Other' })] });
      expect(await appleSampleCounts()).toEqual([{ workout_uuid: null, n: 452 }]);
      await upload(token, { eliminati: [appleUuid(3)] });
      await apple.schedule();
      expect(await appleSampleCounts()).toEqual([{ workout_uuid: null, n: 1 }]);
    });

    it('never supplements an exact stream, even when a denser alternative arrives later', async () => {
      const { token } = await issueToken();
      await upload(token, {
        allenamenti,
        campioni: [appleHeartRate(900, 0, 130, { fonte: 'Watchletic' })],
      });
      await upload(token, { campioni });
      expect(await appleSampleCounts()).toEqual([
        { workout_uuid: workout.uuid, n: 1 },
        { workout_uuid: null, n: 451 },
      ]);
    });

    it('rejects two registered writers even when their readings agree and recovers after exclusion', async () => {
      const { token } = await issueToken();
      const fonte = 'Second synthetic watch';
      const other = {
        ...register,
        uuid: appleUuid(4),
        fonte,
        inizio: appleWorkoutDate + 'T15:00:00Z',
        fine: appleWorkoutDate + 'T15:45:00Z',
      };
      await upload(token, {
        allenamenti: [...allenamenti, other],
        campioni: [
          ...campioni,
          ...campioni.map((s, i) => ({ ...s, uuid: appleUuid(1000 + i), fonte })),
        ],
      });
      expect(await appleSampleCounts()).toEqual([{ workout_uuid: null, n: 902 }]);
      await source(fonte, true);
      expect(await appleSampleCounts()).toEqual([{ workout_uuid: workout.uuid, n: 451 }]);
    });

    it('keeps simultaneous history batches scoped to their own elapsed windows', async () => {
      const { token } = await issueToken();
      const second = {
        ...workout,
        uuid: appleUuid(5),
        inizio: appleWorkoutDate + 'T11:12:00Z',
        fine: appleWorkoutDate + 'T12:27:01Z',
      };
      const later = campioni.map((s, i) => appleHeartRate(1000 + i, 7200 + i * 10, s.valore));
      await upload(token, {
        allenamenti: [...allenamenti, second],
        campioni: [...later, ...campioni].reverse(),
      });
      expect(await appleSampleCounts()).toEqual([
        { workout_uuid: workout.uuid, n: 451 },
        { workout_uuid: second.uuid, n: 451 },
      ]);
      await upload(token, { campioni: [appleHeartRate(901, 100, 121)] });
      expect(await appleSampleCounts()).toEqual([
        { workout_uuid: second.uuid, n: 451 },
        { workout_uuid: null, n: 452 },
      ]);
    });

    it('refuses other devices, conflicting timestamps and gaps introduced by deletions', async () => {
      const token = await matched();
      await upload(token, {
        campioni: [appleHeartRate(901, 100, 121, { fonte: 'Another device' })],
      });
      expect(await appleSampleCounts()).toEqual([{ workout_uuid: null, n: 452 }]);
      await upload(token, {
        eliminati: [appleUuid(901)],
        campioni: [appleHeartRate(902, 100, 121)],
      });
      expect(await appleSampleCounts()).toEqual([{ workout_uuid: null, n: 452 }]);
      await upload(token, { eliminati: [appleUuid(902)] });
      expect(await appleSampleCounts()).toEqual([{ workout_uuid: workout.uuid, n: 451 }]);
      await upload(token, { eliminati: campioni.slice(80, 83).map((s) => s.uuid) });
      await upload(token, { campioni });
      expect(await appleSampleCounts()).toEqual([{ workout_uuid: null, n: 448 }]);
    });

    it('rejects registered placeholder labels and unsupported sports', async () => {
      const { token } = await issueToken();
      const fonte = 'UNKNOWN source';
      await upload(token, {
        allenamenti: [{ ...register, fonte }, workout],
        campioni: campioni.map((s) => ({ ...s, fonte })),
      });
      expect(await appleSampleCounts()).toEqual([{ workout_uuid: null, n: 451 }]);
      await upload(token, {
        allenamenti: [register, { ...workout, attivita: 'swimming' }],
        eliminati: campioni.map((s) => s.uuid),
      });
      await upload(token, {
        campioni: campioni.map((s, i) => ({ ...s, uuid: appleUuid(1000 + i) })),
      });
      expect(await appleSampleCounts()).toEqual([{ workout_uuid: null, n: 451 }]);
    });

    it('removes the series on workout deletion and keeps the workout tombstone', async () => {
      const token = await matched();
      await upload(token, { eliminati: [workout.uuid] });
      expect(await appleSampleCounts()).toEqual([]);
      await upload(token, { allenamenti, campioni });
      expect(await appleSampleCounts()).toEqual([{ workout_uuid: null, n: 451 }]);
    });

    it.each(['Watchletic', donor])('purges retained readings on exclusion of %s', async (name) => {
      const token = await matched();
      await source(name, true);
      expect(await appleSampleCounts()).toEqual([]);
      await source(name, false);
      await upload(token, { allenamenti, campioni });
      expect(await appleSampleCounts()).toEqual([{ workout_uuid: workout.uuid, n: 451 }]);
    });
  });

  describe('treadmill heart-rate evidence', () => {
    it.each(['heart first', 'workout first'])(
      'reads a steady hour once with Full coaching, %s',
      async (order) => {
        const { workout, campioni, window } = appleTreadmill();
        const { token } = await issueToken();
        const batches = [{ campioni }, { allenamenti: [workout] }];
        if (order === 'workout first') batches.reverse();
        for (const batch of batches) await upload(token, batch);
        expect(await appleSampleCounts()).toEqual([{ workout_uuid: workout.uuid, n: 451 }]);
        await upload(token, { allenamenti: [workout], campioni });
        expect(await appleSampleCounts()).toEqual([{ workout_uuid: workout.uuid, n: 451 }]);
        const { token: agent } = await pairAgent({ role: 'Full coaching', recordings: 'all' });
        const query = { ...(await selectOnlyRun(agent)), window };
        const result = await activitySamplesForToken(agent, query);
        expect(result.heartRate).toMatchObject({
          source: 'apple-health',
          total: 361,
          sampleSeconds: null,
        });
        expect(result.summary?.firstHalf.heartRate).toEqual({
          averageBpm: 140,
          coveredSeconds: 1800,
        });
        expect(result.summary?.secondHalf.heartRate).toEqual({
          averageBpm: 146,
          coveredSeconds: 1800,
        });
        expect(result.summary?.heartRateChangePercent).toBeCloseTo(4.2857, 4);
        expect(JSON.stringify(result)).not.toMatch(/Watchletic|recordingSource|workout_uuid|gps/);
        await setZones([130, 143]);
        expect(await heartRateZones(query.id)).toMatchObject({ secondsByZone: [900, 1800, 1800] });
        const restricted = await pairAgent({ role: 'Analyse' });
        await expect(activitySamplesForToken(restricted.token, query)).rejects.toMatchObject({
          code: 'forbidden',
        });
      },
    );

    it('keeps a workout average but stages an unregistered writer even on replay', async () => {
      const { token } = await issueToken();
      const { workout, campioni } = appleTreadmill('Synthetic Apple Watch');
      await plannedRun(appleWorkoutDate, 90, 4500);
      const history = { allenamenti: [workout], campioni };
      await upload(token, history);
      await upload(token, history);
      expect(await appleSampleCounts()).toEqual([{ workout_uuid: null, n: 451 }]);
      const state = await loadWorkspace();
      expect(state.activities).toMatchObject([{ averageHeartRateBpm: 140 }]);
      expect(state.workouts[0]?.completion).toMatchObject({
        activityId: state.activities[0]!.id,
        linkMethod: 'automatic',
      });
      const { token: agent } = await pairAgent();
      const query = await selectOnlyRun(agent);
      const result = await activitySamplesForToken(agent, {
        ...query,
        window: { from: 0, to: 4501 },
      });
      expect(result.heartRate).toEqual({
        source: null,
        sampleSeconds: null,
        total: 0,
        readings: [],
      });
      for (const part of [result.summary!.firstHalf, result.summary!.secondHalf])
        expect(part.heartRate).toEqual({ averageBpm: null, coveredSeconds: 0 });
      expect(result.summary?.heartRateChangePercent).toBeNull();
      expect(await heartRateZones(query.id)).toEqual({ status: 'unavailable' });
    });

    it('rechecks all sports on overlap and does not transfer a different writer’s samples', async () => {
      const { token } = await issueToken();
      const { workout, campioni } = appleTreadmill('Synthetic Apple Watch');
      const watch = { ...workout, uuid: appleUuid(2), fonte: 'Synthetic Apple Watch' };
      const other = { ...watch, uuid: appleUuid(3), attivita: 'swimming' };
      await upload(token, { allenamenti: [workout, watch], campioni });
      expect(await appleSampleCounts()).toEqual([{ workout_uuid: watch.uuid, n: 451 }]);
      await upload(token, { allenamenti: [other] });
      expect(await appleSampleCounts()).toEqual([{ workout_uuid: null, n: 451 }]);
      await upload(token, { eliminati: [other.uuid] });
      expect(await appleSampleCounts()).toEqual([{ workout_uuid: watch.uuid, n: 451 }]);
    });
  });

  describe('treadmill copies and retention', () => {
    it.each(['Strava first', 'original first'])(
      'keeps the only readings on the hidden copy with different timers, %s',
      async (order) => {
        const { token } = await issueToken();
        const { workout, campioni, window } = appleTreadmill('Strava');
        const original = { ...workout, durata_s: 4321 };
        const copy = { ...workout, uuid: appleUuid(2), fonte: 'Strava' };
        const batches = [{ allenamenti: [copy], campioni }, { allenamenti: [original] }];
        if (order === 'original first') batches.reverse();
        for (const batch of batches) await upload(token, batch);
        const { token: agent } = await pairAgent();
        const query = await selectOnlyRun(agent);
        const [decision] = await recentChanges();
        const { changes } = await changeDetails({ id: decision!.id });
        const hiddenId = changes[0]!.id;
        expect(await appleSampleCounts()).toEqual([{ workout_uuid: copy.uuid, n: 451 }]);
        expect(await activitySamplesForToken(agent, query)).toMatchObject({
          durationSeconds: 4321,
          elapsedSeconds: 4501,
          heartRate: { source: null, total: 0 },
        });
        await expect(
          activitySamplesForToken(agent, { ...query, id: hiddenId }),
        ).rejects.toMatchObject({ code: 'forbidden' });
        await undoChange({ id: decision!.id, idempotencyKey: randomUUID() });
        const { options } = await activityOptionsForToken(agent, {});
        const { id, revision } = options.find((option) => option.id === hiddenId)!;
        const restored = await activitySamplesForToken(agent, { ...query, id, revision, window });
        expect(restored.summary?.heartRateChangePercent).toBeCloseTo(4.2857, 4);
      },
    );

    it('treats repeated hidden Strava windows as competitors without displacing original HR', async () => {
      const { token } = await issueToken();
      const { workout, campioni } = appleTreadmill();
      const copy = { ...workout, uuid: appleUuid(2), fonte: 'Strava' };
      const copied = campioni.map((s, i) => ({ ...s, uuid: appleUuid(1000 + i), fonte: 'Strava' }));
      await upload(token, { allenamenti: [workout, copy], campioni: [...campioni, ...copied] });
      expect(await appleSampleCounts()).toEqual([
        { workout_uuid: workout.uuid, n: 451 },
        { workout_uuid: copy.uuid, n: 451 },
      ]);
      await upload(token, { allenamenti: [{ ...copy, uuid: appleUuid(3) }] });
      expect((await loadWorkspace()).activities).toHaveLength(1);
      expect(await appleSampleCounts()).toEqual([
        { workout_uuid: workout.uuid, n: 451 },
        { workout_uuid: null, n: 451 },
      ]);
      await source('Strava', true);
      await upload(token, { allenamenti: [copy], campioni: copied });
      expect(await appleSampleCounts()).toEqual([{ workout_uuid: workout.uuid, n: 451 }]);
    });

    it('requires a Heart resend after expiry, respects deletion and uses the elapsed stop boundary', async () => {
      const { token } = await issueToken();
      const { workout, campioni, window } = appleTreadmill();
      const run = { ...workout, fine: appleWorkoutDate + 'T10:27:00Z', durata_s: 4320 };
      await upload(token, { campioni });
      await connection()`update apple_health.heart_rate_samples set received_at=now()-interval '49 hours'`;
      await apple.schedule();
      await upload(token, { allenamenti: [run] });
      expect(await appleSampleCounts()).toEqual([]);
      await upload(token, { campioni });
      expect(await appleSampleCounts()).toEqual([
        { workout_uuid: run.uuid, n: 450 },
        { workout_uuid: null, n: 1 },
      ]);
      const { token: agent } = await pairAgent();
      const query = { ...(await selectOnlyRun(agent)), window };
      const result = await activitySamplesForToken(agent, query);
      expect(result.summary?.secondHalf.heartRate).toEqual({
        averageBpm: 146,
        coveredSeconds: 1790,
      });
      await upload(token, { eliminati: [campioni[0]!.uuid, run.uuid] });
      await upload(token, { allenamenti: [run], campioni });
      expect(await appleSampleCounts()).toEqual([{ workout_uuid: null, n: 450 }]);
      expect((await loadWorkspace()).activities).toHaveLength(0);
      await expect(activitySamplesForToken(agent, query)).rejects.toMatchObject({
        code: 'forbidden',
      });
    });
  });

  it('pages a selected Apple workout on the original clock and invalidates a read after a Heart-only upload', async () => {
    const { token } = await issueToken();
    await upload(token, {
      allenamenti: [
        appleWorkout(1, {
          percorso: appleRoutePoints,
          durata_s: 4510,
          fine: appleWorkoutDate + 'T10:27:10Z',
        }),
      ],
    });
    const { token: agent } = await pairAgent({ label: 'Synthetic field test' });
    const [option] = (await activityOptionsForToken(agent, {})).options;
    const q = { id: option!.id, revision: option!.revision, streams: ['heartRate', 'gps'] };
    const initial = await activitySamplesForToken(agent, q);
    expect(initial.heartRate).toEqual({
      source: null,
      sampleSeconds: null,
      total: 0,
      readings: [],
    });
    expect(initial.gps?.points[0]).toMatchObject({
      latitude: 45.46,
      longitude: 9.19,
      elevationMeters: 122,
      elapsedSeconds: 0,
    });
    expect(JSON.stringify(initial)).not.toMatch(
      /Synthetic Apple Watch|workout_uuid|externalId|recordingSource|<gpx/,
    );
    const campioni = Array.from({ length: 3601 }, (_, i) =>
      appleHeartRate(100 + i, 900 + i, i < 1800 ? 140 : 146),
    );
    await upload(token, { campioni });
    const test = { ...q, window: { from: 900, to: 4500 } };
    const first = await activitySamplesForToken(agent, test);
    expect(first.gps?.points).toEqual([]);
    expect(first.heartRate?.source).toBe('apple-health');
    expect(first.heartRate?.readings).toHaveLength(2000);
    expect(first.heartRate?.readings[0]).toEqual({ elapsedSeconds: 900, bpm: 140 });
    expect(first.summary?.heartRateChangePercent).toBeCloseTo(4.29);
    expect(first.summary?.whole.heartRate).toEqual({ averageBpm: 143, coveredSeconds: 3600 });
    const page = { ...test, after: first.next };
    const last = await activitySamplesForToken(agent, page);
    expect(last.heartRate?.readings).toHaveLength(1601);
    expect(last.next).toBeNull();
    await expect(
      activitySamplesForToken(agent, { ...page, streams: ['heartRate'] }),
    ).rejects.toMatchObject({ code: 'stale_context' });
    await upload(token, { eliminati: [campioni[100]!.uuid] });
    await expect(activitySamplesForToken(agent, page)).rejects.toMatchObject({
      code: 'stale_context',
    });
    await source('Synthetic Apple Watch', true);
    await expect(activitySamplesForToken(agent, q)).rejects.toMatchObject({ code: 'forbidden' });
  });

  it.each(['hiking', 'walking'])(
    'shares matched %s test readings without assigning a running zone chart',
    async (attivita) => {
      const { token } = await issueToken();
      await upload(token, {
        allenamenti: [appleWorkout(1, { attivita })],
        campioni: [appleHeartRate(701, 0, 155), appleHeartRate(702, 10, 160)],
      });
      const { token: agent } = await pairAgent({ label: 'Ascent test' });
      const [option] = (await activityOptionsForToken(agent, {})).options;
      const result = await activitySamplesForToken(agent, {
        id: option!.id,
        revision: option!.revision,
        streams: ['heartRate'],
      });
      expect(result.heartRate?.readings).toEqual([
        { elapsedSeconds: 0, bpm: 155 },
        { elapsedSeconds: 10, bpm: 160 },
      ]);
      expect(result.gps).toBeUndefined();
      expect(await heartRateZones(option!.id)).toEqual({ status: 'unavailable' });
    },
  );

  it('matches staged heart-rate samples after a legacy workout is resent and uses the current thresholds', async () => {
    const { token } = await issueToken();
    const run = appleWorkout(1, { fine: `${appleWorkoutDate}T09:14:00Z`, durata_s: 60 });
    await upload(token, { allenamenti: [run] });
    const [activity] = (await loadWorkspace()).activities;
    // Existing activities have no accepted window until the phone sends the workout again.
    await connection()`delete from apple_health.workout_windows`;
    const before = await status();
    const samples = [
      appleHeartRate(101, 60, 140, { inizio: `${appleWorkoutDate}T10:13:00+01:00` }),
      appleHeartRate(102, 70, 140.2),
      appleHeartRate(103, 80, 170),
      appleHeartRate(104, 95, 184),
    ];
    await upload(token, {
      campioni: [
        ...samples,
        appleHeartRate(105, 80, 0),
        appleHeartRate(106, 88, 153, { unita: 'count/s' }),
        appleHeartRate(107, 88, 153, { fonte: 'Invalid\u0000name' }),
        appleHeartRate(108, 88, 153, { uuid: 'invalid' }),
        appleHeartRate(109, 88, 153, { fine: `${appleWorkoutDate}T09:11:00Z` }),
        appleHeartRate(110, 88, 153, { tipo: 'HKQuantityTypeIdentifierStepCount' }),
        appleHeartRate(111, 88, 153, { inizio: 'invalid' }),
        appleHeartRate(112, 86, 213, { fonte: 'Different source' }),
        appleHeartRate(113, 119, 213, { fine: `${appleWorkoutDate}T09:14:01Z` }),
      ],
    });
    expect(await status()).toEqual(before);
    expect(await heartRateZones(activity!.id)).toEqual({ status: 'unavailable' });
    expect(
      await connection()`select uuid from apple_health.heart_rate_samples where workout_uuid is null`,
    ).toHaveLength(6);
    await upload(token, { allenamenti: [run] });
    expect((await loadWorkspace()).activities).toEqual([activity]);
    expect(await heartRateZones(activity!.id)).toEqual({ status: 'needs-zones', sport: 'running' });
    await setZones([140, 160], [100]);
    const firstChart = await heartRateZones(activity!.id);
    expect(firstChart).toEqual({
      status: 'ready',
      sport: 'running',
      upperBoundsBpm: [140, 160],
      secondsByZone: [10, 10, 15],
      elapsedSeconds: 120,
    });
    await upload(token, { allenamenti: [run], campioni: samples.reverse() });
    expect(await heartRateZones(activity!.id)).toEqual(firstChart);
    expect(
      await connection()`select uuid from apple_health.heart_rate_samples where workout_uuid is not null`,
    ).toHaveLength(4);
    await setZones([150, 180], [100]);
    expect(await heartRateZones(activity!.id)).toMatchObject({ secondsByZone: [20, 15, 0] });
    await records.operations['set-sport'](
      {
        id: activity!.id,
        expectedRevision: activity!.revision,
        selection: { sport: 'cycling', sportSubgroup: null },
        idempotencyKey: randomUUID(),
      },
      owner,
    );
    expect(await heartRateZones(activity!.id)).toMatchObject({
      sport: 'cycling',
      upperBoundsBpm: [100],
      secondsByZone: [0, 35],
    });
  });

  it.each([
    ['running', 'hiking', { status: 'ready', sport: 'running', secondsByZone: [10, 0] }],
    ['hiking', 'running', { status: 'unavailable' }],
  ] as const)(
    'checks retained Apple zones when correcting %s to %s and resetting',
    async (recorded, corrected, importedZones) => {
      const { token } = await issueToken();
      await setZones([150]);
      await upload(token, {
        allenamenti: [appleWorkout(1, { attivita: recorded })],
        campioni: [appleHeartRate(101, 10, 140), appleHeartRate(102, 20, 160)],
      });
      const activity = (await loadWorkspace()).activities[0]!;
      expect(await heartRateZones(activity.id)).toMatchObject(importedZones);
      const edit = await setSport(activity.id, activity.revision, {
        sport: corrected,
        sportSubgroup: null,
      });
      expect((await loadWorkspace()).activities[0]?.sport).toBe(corrected);
      expect(await heartRateZones(activity.id)).toEqual({ status: 'unavailable' });
      await setSport(activity.id, edit.revision, null);
      expect(await heartRateZones(activity.id)).toMatchObject(importedZones);
    },
  );

  it('reconsiders old and new windows when any sport overlaps and keeps cycling zones separate', async () => {
    const { token } = await issueToken();
    const ride = appleWorkout(1, { attivita: 'cycling' });
    const swim = appleWorkout(2, { attivita: 'swimming' });
    await setZones([190], [140, 150]);
    await upload(token, { allenamenti: [ride, { ...swim, fonte: 'Pool app' }] });
    const rideId = (await loadWorkspace()).activities.find(
      (activity) => activity.sport === 'cycling',
    )!.id;
    await upload(token, { campioni: [appleHeartRate(101, 80, 145), appleHeartRate(102, 90, 157)] });
    const chart = await heartRateZones(rideId);
    expect(chart).toMatchObject({
      sport: 'cycling',
      upperBoundsBpm: [140, 150],
      secondsByZone: [0, 10, 0],
    });
    await upload(token, { allenamenti: [swim] });
    expect(await heartRateZones(rideId)).toEqual({ status: 'unavailable' });
    await upload(token, { allenamenti: [{ ...swim, fine: `${appleWorkoutDate}T09:13:00Z` }] });
    expect(await heartRateZones(rideId)).toEqual(chart);
    await upload(token, { allenamenti: [{ ...ride, fonte: null }] });
    expect(await heartRateZones(rideId)).toEqual({ status: 'unavailable' });
    await upload(token, { allenamenti: [ride] });
    expect(await heartRateZones(rideId)).toEqual(chart);
    await upload(token, { allenamenti: [swim] });
    expect(await heartRateZones(rideId)).toEqual({ status: 'unavailable' });
    await upload(token, { eliminati: [swim.uuid] });
    expect(await heartRateZones(rideId)).toEqual(chart);
  });

  it('deletes readings before matching, blocks their replay and cascades a workout deletion', async () => {
    const { token } = await issueToken();
    const run = appleWorkout(1);
    const samples = [
      appleHeartRate(101, 0, 155),
      appleHeartRate(102, 10, 160),
      appleHeartRate(103, 20, 165),
    ];
    await setZones([160]);
    await upload(token, { allenamenti: [run], campioni: samples, eliminati: [appleUuid(101)] });
    const [activity] = (await loadWorkspace()).activities;
    const before = await status();
    expect(await heartRateZones(activity!.id)).toMatchObject({ secondsByZone: [10, 0] });
    await upload(token, { eliminati: [appleUuid(102)] });
    await upload(token, { campioni: samples });
    expect(await status()).toEqual(before);
    expect(await heartRateZones(activity!.id)).toEqual({ status: 'unavailable' });
    expect(await connection()`select uuid from apple_health.heart_rate_samples`).toEqual([
      { uuid: appleUuid(103) },
    ]);
    await upload(token, { allenamenti: [run], eliminati: [run.uuid] });
    expect(await connection()`select uuid from apple_health.heart_rate_samples`).toHaveLength(0);
    expect((await loadWorkspace()).activities).toHaveLength(0);
  });

  it('purges retained and staged samples for an excluded source and keeps readings out of agent reads', async () => {
    const { token } = await issueToken();
    const run = appleWorkout(1);
    const copy = appleWorkout(2, { fonte: 'Strava copy' });
    const kept = [appleHeartRate(101, 0, 149), appleHeartRate(102, 10, 162)];
    const excluded = [appleHeartRate(103, 0, 154), appleHeartRate(104, 5000, 144)].map(
      (sample) => ({ ...sample, fonte: copy.fonte }),
    );
    await upload(token, { allenamenti: [run, copy], campioni: [...kept, ...excluded] });
    const activities = (await loadWorkspace()).activities;
    const copyId = activities.find(
      (activity) => activity.appleHealth?.recordingSource === copy.fonte,
    )!.id;
    const runId = activities.find((activity) => activity.id !== copyId)!.id;
    await source(copy.fonte, true);
    await upload(token, { allenamenti: [copy], campioni: excluded });
    expect(
      await connection()`select uuid from apple_health.heart_rate_samples order by uuid`,
    ).toEqual(kept.map(({ uuid }) => ({ uuid })));
    expect(await heartRateZones(copyId)).toEqual({ status: 'unavailable' });
    const range = { from: appleWorkoutDate, to: appleWorkoutDate };
    const { token: agentToken } = await pairAgent({
      label: 'Synthetic Apple activity reader',
      workoutDates: range,
    });
    const { context } = await contextForToken(agentToken);
    expect(context.activities.map(({ id }) => id)).toEqual([runId]);
    const history = await readHistory(agentToken, 'records', { category: 'activities' });
    expect(history.records?.map(({ id }) => id)).toEqual([runId]);
    for (const result of [context, history]) {
      const output = JSON.stringify(result);
      expect(output).not.toMatch(/secondsByZone|timestampMs|campioni|Strava copy/);
      for (const sample of [...kept, ...excluded]) expect(output).not.toContain(sample.uuid);
    }
    await source(copy.fonte, false);
    await upload(token, { allenamenti: [copy], campioni: excluded });
    expect((await loadWorkspace()).activities.map(({ id }) => id)).toContain(copyId);
    expect(await connection()`select uuid from apple_health.heart_rate_samples`).toHaveLength(4);
  });

  it('shares the panel activity ID with existing and new planning grants and keeps phone identifiers private', async () => {
    const range = { from: appleWorkoutDate, to: appleWorkoutDate };
    const existing = await pairAgent({ label: 'Before import', workoutDates: range });
    const phone = await issueToken();
    const run = appleWorkout(1, { fonte: 'Camille’s personal watch' });
    await upload(phone.token, { allenamenti: [run] });
    const [activity] = (await loadWorkspace()).activities;
    expect(activity).toMatchObject({
      externalId: `apple-health:${run.uuid}`,
      appleHealth: { recordingSource: run.fonte },
    });
    const modern = await pairAgent({ label: 'After import', workoutDates: range });
    const history = await readHistory(modern.token, 'records', { category: 'activities' });
    expect(history.records).toMatchObject([
      { id: activity!.id, data: { externalId: activity!.id } },
    ]);
    const oldReview = JSON.parse(decrypt(history.reviewToken));
    delete oldReview.versions.activityIdentifiers;
    await expect(
      readHistory(modern.token, 'records', {
        category: 'activities',
        reviewToken: encrypt(canonical(oldReview)),
      }),
    ).rejects.toMatchObject({ code: 'history_changed', status: 409 });
    for (const { token, grant } of [existing, modern]) {
      const read = await contextForToken(token);
      expect(read.context.activities).toMatchObject([
        { id: activity!.id, externalId: activity!.id, sport: 'running' },
      ]);
      const [savedRead] =
        await connection()`select snapshot from agent_bridge.planning_reads where grant_id=${grant.id} and digest=${read.contextDigest}`;
      const proposal = await submitProposal(token, {
        commands: [
          {
            action: 'plan.create',
            values: { title: 'Recovery week', startDate: '2098-01-01' },
          },
        ],
        summary: 'Plan after this run',
        contextDigest: read.contextDigest,
        idempotencyKey: randomUUID(),
      });
      const [savedProposal] =
        await connection()`select context from host.proposals where id=${proposal.id}`;
      expect(
        (await reviewProposal({ id: proposal.id, digest: proposal.digest })).applicability,
      ).toBe('ready');
      for (const data of [read, history, savedRead!.snapshot, savedProposal!.context]) {
        expect(JSON.stringify(data)).not.toContain(run.uuid);
        expect(JSON.stringify(data)).not.toContain(run.fonte);
      }
    }
    await upload(phone.token, { allenamenti: [run] });
    expect((await loadWorkspace()).activities).toEqual([activity]);
  });

  it('rejects a future batch atomically and accepts a valid historical resend after an old bad clock', async () => {
    const { token } = await issueToken();
    const run = appleWorkout(1, { inizio: '2019-04-02T09:00:00Z', fine: '2019-04-02T09:45:00Z' });
    const future = new Date(Date.now() + 72 * 3600000).toISOString();
    const first = new Date(Date.now() - 7200000).toISOString();
    const current = new Date(Date.now() - 3600000).toISOString();
    const before = await status();
    const rejected = await POST(
      request(
        token,
        appleBatch({ inviato: future, allenamenti: [run], eliminati: [appleUuid(2)] }),
      ),
    );
    expect(rejected.status).toBe(400);
    expect(await status()).toEqual({
      ...before,
      error: expect.stringContaining('iPhone date and time'),
    });
    expect(await connection()`select uuid_hash from apple_health.deleted_samples`).toHaveLength(0);
    await upload(token, { inviato: first, allenamenti: [run] });
    const [activity] = (await loadWorkspace()).activities;
    expect(activity?.localDate).toBe('2019-04-02');
    // Simulate the ordering timestamp retained by a pre-upgrade receiver.
    await connection()`update apple_health.workouts set sent_at=${future} where uuid=${run.uuid}`;
    await upload(token, { inviato: current, allenamenti: [{ ...run, durata_s: 2400 }] });
    expect((await status()).lastBatch?.imported).toBe(1);
    await upload(token, { inviato: first, allenamenti: [run] });
    expect((await loadWorkspace()).activities).toMatchObject([
      { id: activity!.id, durationSeconds: 2400, revision: 2 },
    ]);
  });

  it('preserves the inferred day and GPX on a summary resend until the watch supplies its timezone', async () => {
    const { token } = await issueToken();
    const run = appleWorkout(1, {
      inizio: '2026-11-17T00:12:00Z',
      fine: '2026-11-17T00:57:00Z',
      metadati: {},
    });
    await save({ action: 'profile.set', expectedRevision: null, values: { timezone: 'UTC' } });
    await upload(token, {
      allenamenti: [
        {
          ...run,
          percorso: appleRoutePoints.map((p) => ({ ...p, t: p.t.replace('T09:', 'T00:') })),
        },
      ],
    });
    const state = await loadWorkspace();
    const activity = state.activities[0]!;
    const route = () => records.operations['download-gpx']!({ id: activity.id }, owner);
    const initialRoute = await route();
    expect(activity).toMatchObject({
      localDate: appleWorkoutDate,
      dateSource: 'inferred',
      appleHealth: { routeAvailable: true },
    });
    await save({
      action: 'profile.set',
      expectedRevision: state.profile!.revision,
      values: { timezone: 'America/Los_Angeles' },
    });
    await upload(token, { allenamenti: [run] });
    expect((await loadWorkspace()).activities).toEqual([activity]);
    expect(await route()).toEqual(initialRoute);
    await upload(token, {
      allenamenti: [{ ...run, metadati: { HKTimeZone: 'America/Los_Angeles' } }],
    });
    expect((await loadWorkspace()).activities).toMatchObject([
      {
        id: activity.id,
        localDate: '2026-11-16',
        dateSource: 'provider',
        appleHealth: { routeAvailable: true },
      },
    ]);
    expect((await route()).gpx).toBe(initialRoute.gpx);
  });

  it('reports reversed workout times and still imports the valid workout in the batch', async () => {
    const { token } = await issueToken();
    await upload(token, {
      allenamenti: [appleWorkout(1, { fine: `${appleWorkoutDate}T09:00:00Z` }), appleWorkout(2)],
    });
    expect(await status()).toMatchObject({
      lastBatch: { imported: 1, issueCount: 1 },
      unresolvedIssues: { count: 1 },
    });
    expect((await loadWorkspace()).activities.map((a) => a.externalId)).toEqual([
      `apple-health:${appleUuid(2)}`,
    ]);
  });

  it('leaves a Road workout open when a new run competes with an earlier unlinked run', async () => {
    const { token } = await issueToken();
    await upload(token, { allenamenti: [appleWorkout(1)] });
    await save({
      action: 'workout.create',
      values: {
        title: 'Road run',
        sport: 'running',
        sportSubgroup: 'street_running',
        schedule: { kind: 'independent', date: appleWorkoutDate },
      },
    });
    await upload(token, {
      allenamenti: [
        appleWorkout(2, {
          inizio: `${appleWorkoutDate}T15:00:00Z`,
          fine: `${appleWorkoutDate}T15:45:00Z`,
        }),
      ],
    });
    const state = await loadWorkspace();
    expect(state.activities).toHaveLength(2);
    expect(state.workouts[0]?.completion).toBeNull();
  });

  it.each(['undo', 'unlink'])(
    'automatically links a unique strength session and respects %s on resend',
    async (action) => {
      const { token } = await issueToken();
      await save(strengthPlan(90));
      // The local workout day in Paris is already the 17th.
      const recording = {
        ...watchStrength(1),
        inizio: '2026-11-16T23:17:00Z',
        fine: '2026-11-16T23:43:00Z',
      };
      await upload(token, { allenamenti: [recording] });
      const state = await loadWorkspace();
      const activityId = state.activities[0]!.id;
      expect(state.workouts[0]).toMatchObject({
        durationSeconds: 1800,
        revision: 2,
        completion: {
          activityId,
          source: 'apple-health',
          linkMethod: 'automatic',
          status: 'completed',
          performedDate: appleWorkoutDate,
          durationSeconds: 1560,
          distanceMeters: null,
        },
      });
      expect(weeklySummary(state, appleWorkoutDate).actual.sessions).toBe(1);
      const links = (await recentChanges()).filter((row) => row.summary === 'workout.autoLink');
      expect(links).toMatchObject([
        {
          title: 'Automatically linked Apple Health activity to Planned strength',
          affectedCount: 1,
        },
      ]);
      // A later recording cannot take a link that has already been made.
      await upload(token, { allenamenti: [watchStrength(2)] });
      expect((await loadWorkspace()).workouts[0]?.completion?.activityId).toBe(activityId);
      await upload(token, { eliminati: [appleUuid(2)] });
      if (action === 'undo') await undoChange({ id: links[0]!.id, idempotencyKey: randomUUID() });
      else await save({ action: 'workout.unlink', id: appleUuid(90), expectedRevision: 2 });
      await upload(token, { allenamenti: [recording] });
      await upload(token, { allenamenti: [{ ...recording, durata_s: 1500 }] });
      const after = await loadWorkspace();
      expect(after.workouts[0]?.completion).toBeNull();
      expect(after.activities).toMatchObject([{ id: activityId, durationSeconds: 1500 }]);
      expect(
        (await recentChanges()).filter((row) => row.summary === 'workout.autoLink'),
      ).toHaveLength(1);
    },
  );

  it('checks both sides for ambiguity across the whole upload and links independent days', async () => {
    const { token } = await issueToken();
    const twoPlans = '2026-11-18';
    const unique = '2026-10-10';
    await save(
      strengthPlan(90),
      strengthPlan(91, twoPlans),
      strengthPlan(92, twoPlans),
      strengthPlan(93, unique),
    );
    await upload(token, {
      allenamenti: [
        watchStrength(1),
        watchStrength(2, twoPlans),
        watchStrength(3, unique),
        watchStrength(4),
      ],
    });
    const state = await loadWorkspace();
    expect(
      state.workouts.filter((workout) => workout.completion).map((workout) => workout.id),
    ).toEqual([appleUuid(93)]);
    expect(
      state.workouts.find((workout) => workout.id === appleUuid(93))?.completion?.activityId,
    ).toBe(
      state.activities.find((activity) => activity.externalId === `apple-health:${appleUuid(3)}`)
        ?.id,
    );
  });

  it.each(['garmin', 'apple-health'] as const)(
    'includes an older %s recording when checking a new Apple match',
    async (provider) => {
      const { token } = await issueToken();
      const original = watchStrength(1);
      if (provider === 'garmin') {
        const { facts } = normalizeWorkout(original, 'UTC')!;
        await transaction((tx) =>
          recordsRepository.save(
            'activity',
            {
              ...facts,
              appleHealth: undefined,
              provider,
              externalId: 'synthetic-garmin:1',
              id: appleUuid(50),
              revision: 1,
            },
            tx,
          ),
        );
      } else await upload(token, { allenamenti: [original] });
      await save(strengthPlan(90));
      if (provider === 'apple-health') await upload(token, { allenamenti: [original] });
      await upload(token, { allenamenti: [watchStrength(2)] });
      const state = await loadWorkspace();
      expect(state.activities).toHaveLength(2);
      expect(state.workouts[0]?.completion).toBeNull();
    },
  );

  it('leaves valid recordings for manual review when a workout in the batch was rejected', async () => {
    const { token } = await issueToken();
    await save(strengthPlan(90));
    await upload(token, { allenamenti: [watchStrength(1), { bad: true }] });
    const state = await loadWorkspace();
    expect(state.activities).toHaveLength(1);
    expect(state.workouts[0]?.completion).toBeNull();
  });

  it('uses the scheduled day when the same upload retracts a previously linked recording', async () => {
    const { token } = await issueToken();
    await upload(token, { allenamenti: [watchStrength(1, '2026-11-18')] });
    const [original] = (await loadWorkspace()).activities;
    await save(strengthPlan(90));
    await save({
      action: 'workout.link',
      id: appleUuid(90),
      expectedRevision: 1,
      activityId: original!.id,
    });
    await upload(token, { eliminati: [appleUuid(1)], allenamenti: [watchStrength(2)] });
    const state = await loadWorkspace();
    expect(state.activities).toHaveLength(1);
    expect(state.workouts[0]?.completion).toMatchObject({
      activityId: state.activities[0]!.id,
      performedDate: appleWorkoutDate,
      linkMethod: 'automatic',
    });
  });

  it('keeps the whole title in a sport conflict and acknowledges the rest of the upload', async () => {
    const { token } = await issueToken();
    const id = randomUUID();
    const title = 'x'.repeat(119) + '🏃' + 'y'.repeat(134);
    await save({
      action: 'workout.create',
      values: {
        id,
        title,
        sport: 'running',
        schedule: { kind: 'independent', date: appleWorkoutDate },
      },
    });
    await upload(token, { allenamenti: [appleWorkout(1)] });
    const [activity] = (await loadWorkspace()).activities;
    await upload(token, {
      allenamenti: [appleWorkout(1, { attivita: 'cycling' }), appleWorkout(2)],
    });
    expect(await status()).toMatchObject({
      lastBatch: { imported: 1, issueCount: 1 },
      unresolvedIssues: { count: 1, messages: [expect.stringContaining(title)] },
    });
    const state = await loadWorkspace();
    expect(state.workouts[0]?.completion?.activityId).toBe(activity!.id);
    expect(state.activities).toHaveLength(2);
  });

  it('matches expired pending readings on the first resend before or with a workout', async () => {
    const { token } = await issueToken();
    const samples = [
      appleHeartRate(11, 0, 135),
      appleHeartRate(12, 10, 150),
      appleHeartRate(13, 20, 145),
    ];
    await upload(token, { campioni: samples });
    const sql = connection();
    await sql`update apple_health.heart_rate_samples set received_at=now()-interval '49 hours'`;
    await upload(token, { campioni: [samples[0]] });
    const run = appleWorkout(1);
    await upload(token, { allenamenti: [run], campioni: [samples[1]] });
    await setZones([140]);
    const [activity] = (await loadWorkspace()).activities;
    expect(await heartRateZones(activity!.id)).toMatchObject({ secondsByZone: [10, 0] });
    const matched =
      () => sql`select uuid,workout_uuid,bpm,received_at from apple_health.heart_rate_samples
      where workout_uuid is not null order by uuid`;
    const first = await matched();
    expect(first.map(({ uuid, workout_uuid }) => [uuid, workout_uuid])).toEqual([
      [appleUuid(11), run.uuid],
      [appleUuid(12), run.uuid],
    ]);
    await upload(token, { allenamenti: [run], campioni: samples.slice(0, 2) });
    await apple.schedule();
    expect(await matched()).toEqual(first);
    expect(
      await sql`select uuid from apple_health.heart_rate_samples where workout_uuid is null`,
    ).toHaveLength(0);
  });

  it('clears a failed heart-only upload after a successful retry and preserves the workout receipt', async () => {
    const { token } = await issueToken();
    await upload(token, { allenamenti: [appleWorkout(1)] });
    const before = await status();
    const samples = [appleHeartRate(11, 0, 135), appleHeartRate(12, 10, 150)];
    expect(
      (await POST(request(token, appleBatch({ inviato: 'invalid', campioni: samples })))).status,
    ).toBe(400);
    expect((await status()).error).toContain('invalid date');
    await upload(token, { diagnostica: {} });
    expect((await status()).error).toContain('invalid date');
    await upload(token, { campioni: samples });
    expect(await status()).toEqual(before);
    await setZones([140]);
    const [activity] = (await loadWorkspace()).activities;
    expect(await heartRateZones(activity!.id)).toMatchObject({ secondsByZone: [10, 0] });
  });

  it('matches a large backfill and sweeps only expired unmatched readings', async () => {
    const { token } = await issueToken();
    await setZones([140, 160]);
    const run = appleWorkout(1, { fine: `${appleWorkoutDate}T11:12:00Z` });
    const samples = Array.from({ length: 5098 }, (_, index) =>
      appleHeartRate(100 + index, index, 150),
    );
    await upload(token, { allenamenti: [run], campioni: samples, eliminati: [appleUuid(2)] });
    const [activity] = (await loadWorkspace()).activities;
    expect(await heartRateZones(activity!.id)).toMatchObject({
      elapsedSeconds: 7200,
      secondsByZone: [0, 5097, 0],
    });
    await upload(token, {
      campioni: [
        appleHeartRate(7000, 0, 149, { fonte: 'Late watch' }),
        appleHeartRate(7001, 10, 157, { fonte: 'Late watch' }),
      ],
    });
    const sql = connection();
    await sql`update apple_health.heart_rate_samples set received_at=now()-interval '49 hours'`;
    await upload(token, { allenamenti: [appleWorkout(3, { fonte: 'Late watch' })] });
    const late = (await loadWorkspace()).activities.find(
      (record) => record.appleHealth?.recordingSource === 'Late watch',
    )!;
    expect(await heartRateZones(late.id)).toEqual({ status: 'unavailable' });
    await upload(token, { campioni: [appleHeartRate(7002, 30, 155, { fonte: 'Another watch' })] });
    await apple.schedule();
    expect(
      await sql`select uuid from apple_health.heart_rate_samples where workout_uuid is null`,
    ).toEqual([{ uuid: appleUuid(7002) }]);
    expect(await heartRateZones(activity!.id)).toMatchObject({ secondsByZone: [0, 5097, 0] });
  });

  it('keeps identified route and validation issues until a correction, deletion or exclusion', async () => {
    const { token } = await issueToken();
    await upload(token, { allenamenti: [appleWorkout(1, { fine: 'invalid' }), { bad: true }] });
    expect(await status()).toMatchObject({
      lastUploadAt: null,
      lastBatch: { issueCount: 2 },
      unresolvedIssues: { count: 1 },
    });
    await upload(token, { allenamenti: [appleWorkout(1, { percorso: [{ lat: 1000 }] })] });
    await upload(token, { allenamenti: [appleWorkout(1), appleWorkout(2)] });
    const before = await status();
    expect(before).toMatchObject({
      lastBatch: { issueCount: 0 },
      unresolvedIssues: { count: 1, messages: [expect.stringContaining('GPS route')] },
    });
    await upload(token, { eliminati: [appleUuid(99)] });
    expect(await status()).toEqual(before);
    await upload(token, { allenamenti: [appleWorkout(3), appleWorkout(3, { fine: 'invalid' })] });
    expect((await loadWorkspace()).activities).toHaveLength(3);
    expect((await status()).lastBatch).toMatchObject({ imported: 1, issueCount: 1 });
    await upload(token, { allenamenti: [appleWorkout(1, { percorso: appleRoutePoints })] });
    expect((await status()).unresolvedIssues.count).toBe(0);
    await upload(token, {
      allenamenti: [appleWorkout(1, { percorso: [] }), appleWorkout(2, { percorso: [] })],
    });
    await upload(token, { eliminati: [appleUuid(2)] });
    expect((await status()).unresolvedIssues.count).toBe(1);
    await source('Synthetic Apple Watch', true);
    expect((await status()).unresolvedIssues.count).toBe(0);
  });

  it('tests the connection separately, resumes a failed backfill and revokes old credentials', async () => {
    const { token } = await issueToken();
    expect((await POST(request(token, appleConnectionTest))).status).toBe(204);
    expect(await status()).toMatchObject({
      connected: true,
      testedAt: expect.any(String),
      lastUploadAt: null,
    });
    expect(
      (await POST(request(token, appleBatch({ diagnostica: { righe: ['PRIVATE'] } })))).status,
    ).toBe(204);
    expect((await status()).lastUploadAt).toBeNull();
    await upload(token, { allenamenti: [appleWorkout(1)] });

    await connection()`insert into host.settings(key,value) values('maintenance','true')`;
    const next = appleBatch({ allenamenti: [appleWorkout(2)] });
    expect((await POST(request(token, next))).status).toBe(503);
    await connection()`delete from host.settings where key='maintenance'`;
    expect((await POST(request(token, next))).status).toBe(204);
    await upload(token, { allenamenti: [appleWorkout(1)] });
    expect((await loadWorkspace()).activities).toHaveLength(2);

    const rotated = await issueToken();
    const rejected = request(token, next);
    expect((await POST(rejected)).status).toBe(401);
    expect(rejected.bodyUsed).toBe(false);
    expect((await status()).testedAt).toBeNull();
    expect((await POST(request(rotated.token, { invalid: true }))).status).toBe(400);
    expect((await status()).error).toContain('version 1');
    await disconnect();
    expect((await POST(request(rotated.token, next))).status).toBe(401);
    expect(await status()).toMatchObject({ connected: false, importedFrom: appleWorkoutDate });
    expect((await loadWorkspace()).activities).toHaveLength(2);
  });

  describe('Apple Health Strava copies', () => {
    const original = appleWorkout(1, { fonte: 'WorkOutDoors', percorso: appleRoutePoints });
    const copy = appleWorkout(2, { fonte: 'Strava', durata_s: 2698, distanza_m: 7597 });
    const solo = appleWorkout(3, {
      fonte: 'Strava',
      inizio: `${appleWorkoutDate}T11:12:00Z`,
      fine: `${appleWorkoutDate}T11:57:00Z`,
    });

    const dailyHistory = () =>
      transaction((tx) =>
        readRecordsHistory(tx, {
          category: 'activities',
          from: appleWorkoutDate,
          to: appleWorkoutDate,
          section: 'core',
          facts: true,
          take: 10,
        }),
      );

    it('keeps the original running classification across an indoor flag difference', async () => {
      const { token } = await issueToken();
      const run = { ...original, durata_s: 2676 };
      const indoor = appleWorkout(2, {
        fonte: 'Strava',
        metadati: { HKIndoorWorkout: '1' },
        inizio: `${appleWorkoutDate}T09:12:04Z`,
        fine: `${appleWorkoutDate}T09:57:04Z`,
        distanza_m: 7599.98,
      });
      await upload(token, { allenamenti: [indoor, solo] });
      await upload(token, { allenamenti: [run] });
      const state = await loadWorkspace();
      expect(state.activities).toHaveLength(2);
      expect(state.activities).toContainEqual(
        expect.objectContaining({
          externalId: `apple-health:${run.uuid}`,
          sportSubgroup: null,
          durationSeconds: 2676,
        }),
      );
      expect(state.activities).toContainEqual(
        expect.objectContaining({ externalId: `apple-health:${solo.uuid}` }),
      );
      await upload(token, { allenamenti: [run, indoor, solo] });
      expect((await loadWorkspace()).activities).toEqual(state.activities);
      await upload(token, { allenamenti: [{ ...indoor, distanza_m: 7595 }] });
      expect((await loadWorkspace()).activities).toHaveLength(3);
    });

    it('keeps a matched run counted once when a shifted indoor export arrives later', async () => {
      const { token } = await issueToken();
      const run = { ...original, durata_s: 2676 };
      const standard = appleWorkout(2, { fonte: 'Strava', distanza_m: 7594 });
      const indoor = appleWorkout(4, {
        fonte: 'Strava',
        metadati: { HKIndoorWorkout: '1' },
        inizio: `${appleWorkoutDate}T09:12:03Z`,
        fine: `${appleWorkoutDate}T09:57:03Z`,
      });
      await upload(token, { allenamenti: [run, standard, solo] });
      const kept = (await loadWorkspace()).activities;
      expect(kept.map((a) => a.externalId).sort()).toEqual(
        [run, solo].map((a) => `apple-health:${a.uuid}`).sort(),
      );
      await upload(token, { allenamenti: [indoor] });
      const state = await loadWorkspace();
      expect(state.activities).toEqual(kept);
      expect(weeklySummary(state, appleWorkoutDate).actual).toMatchObject({
        sessions: 2,
        durationSeconds: { value: 2676 + 2700 },
        distanceMeters: { running: { value: 2 * 7600 } },
      });
      const history = await dailyHistory();
      expect(history.map((a) => a.id).sort()).toEqual(kept.map((a) => a.id).sort());
      const decisions = await recentChanges();
      expect(decisions).toHaveLength(2);
      const resend = { allenamenti: [indoor, solo, standard, run] };
      await upload(token, resend);
      expect((await loadWorkspace()).activities).toEqual(kept);
      expect(await recentChanges()).toEqual(decisions);
      await undoChange({ id: decisions[0]!.id, idempotencyKey: randomUUID() });
      await upload(token, resend);
      expect((await loadWorkspace()).activities).toHaveLength(3);
    });

    describe('Overlapping distance workouts', () => {
      const {
        farther,
        shorter,
        summary,
        first,
        last,
        indoor,
        main,
        tail,
        complete,
        adjacent,
        shorterSpan,
        independent,
      } = overlappingAppleWorkouts();
      const ids = (...workouts: { uuid: string }[]) =>
        workouts.map((w) => `apple-health:${w.uuid}`).sort();
      const visible = async () =>
        (await loadWorkspace()).activities.map((a) => a.externalId).sort();

      it('restores a Strava session when a correction rules out the apparent pause', async () => {
        const { token } = await issueToken();
        await upload(token, { allenamenti: [independent, solo] });
        const initial = (await loadWorkspace()).activities.map((a) => a.id);
        await upload(token, { allenamenti: [{ ...shorterSpan, fine: independent.fine }] });
        expect(await visible()).toEqual(ids(shorterSpan, solo));
        await upload(token, { allenamenti: [shorterSpan] });
        expect(await visible()).toEqual(ids(shorterSpan, independent, solo));
        await upload(token, { allenamenti: [independent, shorterSpan, solo] });
        expect((await dailyHistory()).map((a) => a.id)).toEqual(expect.arrayContaining(initial));
        expect(weeklySummary(await loadWorkspace(), appleWorkoutDate).actual.sessions).toBe(3);
      });

      it('replaces an ordinary match when a short final segment arrives, keeping the next Strava session', async () => {
        const { token } = await issueToken();
        await upload(token, { allenamenti: [main, complete, adjacent] });
        expect(await visible()).toEqual(ids(main, adjacent));
        await upload(token, { allenamenti: [tail] });
        expect(await visible()).toEqual(ids(complete, adjacent));
        const state = await loadWorkspace();
        expect(weeklySummary(state, appleWorkoutDate).actual).toMatchObject({
          sessions: 2,
          durationSeconds: { value: 3720 },
          distanceMeters: { running: { value: 10400 } },
        });
        expect((await dailyHistory()).map((a) => a.id).sort()).toEqual(
          state.activities.map((a) => a.id).sort(),
        );
        const replay = { allenamenti: [adjacent, tail, complete, main] };
        await upload(token, replay);
        expect((await loadWorkspace()).activities).toEqual(state.activities);
        const combined = (await recentChanges()).find((change) =>
          change.summary.includes('combined Strava'),
        );
        await undoChange({ id: combined!.id, idempotencyKey: randomUUID() });
        await upload(token, replay);
        expect(await visible()).toEqual(ids(...replay.allenamenti));
      });

      it.each([
        ['final segment', tail, [main, adjacent]],
        ['summary', complete, [main, tail, adjacent]],
      ] as const)(
        'rechecks a short segment match after withdrawal of the %s',
        async (_, removed, expected) => {
          const { token } = await issueToken();
          const replay = { allenamenti: [complete, tail, main, adjacent] };
          await upload(token, replay);
          expect(await visible()).toEqual(ids(complete, adjacent));
          await upload(token, { eliminati: [removed.uuid] });
          expect(await visible()).toEqual(ids(...expected));
          await upload(token, replay);
          expect(await visible()).toEqual(ids(...expected));
        },
      );

      it.each(['running', 'cycling', 'swimming', 'rowing'])(
        'keeps the farther %s interval through replay and respects Undo after a correction',
        async (attivita) => {
          const { token } = await issueToken();
          const pair = sameIntervalPair();
          const warmup = { ...pair.warmup, attivita };
          const watch = { ...pair.watch, attivita };
          const exportRow = { ...pair.farther, attivita };
          const independent = { ...solo, attivita };
          await upload(token, { allenamenti: [warmup, watch, independent] });
          const initial = (await loadWorkspace()).activities;
          await upload(token, { allenamenti: [exportRow] });
          expect(await visible()).toEqual(ids(warmup, exportRow, independent));
          const state = await loadWorkspace();
          expect((await dailyHistory()).map((a) => a.id).sort()).toEqual(
            state.activities.map((a) => a.id).sort(),
          );
          expect(weeklySummary(state, appleWorkoutDate).actual.sessions).toBe(3);
          expect(state.activities).toContainEqual(
            initial.find((a) => a.externalId === ids(independent)[0]),
          );
          const replay = { allenamenti: [exportRow, independent, watch, warmup] };
          await upload(token, replay);
          expect((await loadWorkspace()).activities).toEqual(state.activities);
          const decisions = await recentChanges();
          expect(decisions).toHaveLength(1);
          expect(decisions[0]!.summary).toContain('greater distance');
          await undoChange({ id: decisions[0]!.id, idempotencyKey: randomUUID() });
          await upload(token, replay);
          expect(await visible()).toEqual(ids(...replay.allenamenti));
          expect(
            (await loadWorkspace()).activities.find((a) => a.externalId === ids(watch)[0])
              ?.averageHeartRateBpm,
          ).toBe(148);
          // A correction that flips the preferred writer cannot undo the owner's choice.
          await upload(token, { allenamenti: [{ ...exportRow, distanza_m: 8001 }] });
          expect(await visible()).toEqual(ids(...replay.allenamenti));
        },
      );

      it.each([
        ['cycling', 2400, 3300, 2670, -8],
        ['walking', 2900, 4150, 2980, 7],
        ['hiking', 1700, 3900, 3350, 0],
        ['cross_country_skiing', 3200, 3880, 3400, -17],
      ] as const)(
        'preserves the paused Strava recording for %s and restores the other on withdrawal',
        async (attivita, active, elapsed, timer, extra) => {
          const { token } = await issueToken();
          const pair = pausedStravaPair(active, elapsed, timer, extra);
          const detail = { ...pair.detail, attivita },
            simple = { ...pair.simple, attivita };
          const independent = { ...solo, attivita };
          await upload(token, { allenamenti: [simple, independent] });
          const initial = (await loadWorkspace()).activities.map((a) => a.id).sort();
          await upload(token, { allenamenti: [detail] });
          const state = await loadWorkspace();
          expect(await visible()).toEqual(ids(detail, independent));
          expect(weeklySummary(state, appleWorkoutDate).actual.durationSeconds.value).toBe(
            active + 2700,
          );
          expect((await recentChanges())[0]!.summary).toContain('heart rate');
          await upload(token, { allenamenti: [detail, independent, simple] });
          expect((await loadWorkspace()).activities).toEqual(state.activities);
          await upload(token, { eliminati: [detail.uuid] });
          expect((await loadWorkspace()).activities.map((a) => a.id).sort()).toEqual(initial);
        },
      );

      it('keeps a watch session linked to a plan even when Strava reports a greater distance', async () => {
        const { token } = await issueToken();
        const pair = sameIntervalPair();
        await upload(token, { allenamenti: [pair.watch] });
        const [linked] = (await loadWorkspace()).activities;
        await plannedRun();
        await save({
          action: 'workout.link',
          id: appleUuid(90),
          expectedRevision: 1,
          activityId: linked!.id,
        });
        await upload(token, { allenamenti: [pair.farther, solo] });
        expect(await visible()).toEqual(ids(pair.watch, pair.farther, solo));
        expect((await loadWorkspace()).workouts[0]?.completion?.activityId).toBe(linked!.id);
      });

      it('rechecks a combined ride with an indoor copy separately from a simultaneous swim', async () => {
        const { token } = await issueToken();
        const ride = (row: { uuid: string }) => ({ ...row, attivita: 'cycling' });
        const swim = { ...summary, attivita: 'swimming', uuid: appleUuid(69) };
        await upload(token, { allenamenti: [ride(first), ride(indoor), swim, ride(solo)] });
        expect(await visible()).toEqual(ids(first, swim, solo));
        await upload(token, { allenamenti: [ride(summary), ride(last)] });
        expect(await visible()).toEqual(ids(summary, swim, solo));
        await upload(token, { eliminati: [summary.uuid] });
        expect(await visible()).toEqual(ids(first, last, swim, solo));
      });

      it('keeps the farther Strava run and the complete summary across batches and replay', async () => {
        const { token } = await issueToken();
        await upload(token, { allenamenti: [first, summary, shorter, solo] });
        expect(await visible()).toEqual(ids(first, summary, shorter, solo));
        await upload(token, { allenamenti: [farther, last] });
        const state = await loadWorkspace();
        expect(await visible()).toEqual(ids(summary, solo, farther));
        expect(weeklySummary(state, appleWorkoutDate).actual).toMatchObject({
          sessions: 3,
          durationSeconds: { value: 7200 + 2700 + 2991 },
          distanceMeters: { running: { value: 20000 + 7600 + 7500 } },
        });
        const history = await dailyHistory();
        expect(history.map((a) => a.id).sort()).toEqual(state.activities.map((a) => a.id).sort());
        const decisions = await recentChanges();
        expect(decisions).toHaveLength(2);
        const replay = { allenamenti: [last, farther, solo, shorter, summary, first] };
        await upload(token, replay);
        expect((await loadWorkspace()).activities).toEqual(state.activities);
        expect(await recentChanges()).toEqual(decisions);
        for (const decision of decisions)
          await undoChange({ id: decision.id, idempotencyKey: randomUUID() });
        await upload(token, replay);
        expect(await visible()).toEqual(ids(...replay.allenamenti));
        expect(
          (await loadWorkspace()).activities.find((a) => a.externalId === ids(first)[0]),
        ).toMatchObject({ averageHeartRateBpm: 148 });
      });

      it('restores both segments on a correction and preserves an independent Strava ID on withdrawal', async () => {
        const { token } = await issueToken();
        await upload(token, { allenamenti: [last, first, solo] });
        const initial = (await loadWorkspace()).activities.map((a) => a.id).sort();
        await upload(token, { allenamenti: [summary] });
        expect(await visible()).toEqual(ids(summary, solo));
        await upload(token, { allenamenti: [{ ...last, distanza_m: 4400 }] });
        expect(await visible()).toEqual(ids(first, last, summary, solo));
        await upload(token, { allenamenti: [last] });
        expect(await visible()).toEqual(ids(summary, solo));
        await upload(token, { eliminati: [summary.uuid] });
        expect((await loadWorkspace()).activities.map((a) => a.id).sort()).toEqual(initial);
      });

      it('respects exclusion of the hidden recording app and deletion of the farther Strava run', async () => {
        const { token } = await issueToken();
        await upload(token, { allenamenti: [last, first, shorter, farther, summary] });
        expect(await visible()).toEqual(ids(summary, farther));
        await source(first.fonte, true);
        expect(await visible()).toEqual(ids(summary, last, farther));
        await upload(token, { eliminati: [summary.uuid, farther.uuid] });
        expect(await visible()).toEqual(ids(last, shorter));
      });

      it('restores both segments with one Undo after a small correction to just one segment', async () => {
        const { token } = await issueToken();
        await upload(token, { allenamenti: [first, last, summary] });
        const corrected = { ...last, distanza_m: 3001 };
        await upload(token, { allenamenti: [corrected] });
        expect(await visible()).toEqual(ids(summary));
        const [latest] = await recentChanges();
        await undoChange({ id: latest!.id, idempotencyKey: randomUUID() });
        expect(await visible()).toEqual(ids(first, last, summary));
        await upload(token, { allenamenti: [summary, corrected, first] });
        expect(await visible()).toEqual(ids(first, last, summary));
      });

      it.each([false, true])(
        'renews Undo when a late recorder splits a combined match (prior single match %s)',
        async (priorMatch) => {
          const { token } = await issueToken();
          const earlier = { ...last, uuid: appleUuid(68), fonte: 'Earlier recorder' };
          const late = { ...last, uuid: appleUuid(69), fonte: 'Late recorder' };
          if (priorMatch) await upload(token, { allenamenti: [last, earlier] });
          await upload(token, {
            allenamenti: [summary, first, last, solo],
            eliminati: priorMatch ? [earlier.uuid] : [],
          });
          expect(await visible()).toEqual(ids(summary, solo));
          const [combined] = await recentChanges();
          const { changes } = await changeDetails({ id: combined!.id });
          expect(changes).toHaveLength(2);
          const segment = changes.find(
            (change) => change.entity === 'activity' && change.before?.externalId === ids(last)[0],
          )!;

          await upload(token, { allenamenti: [late] });
          expect(await visible()).toEqual(ids(first, summary, late, solo));
          const decisions = await recentChanges();
          expect(decisions[0]!.summary).toContain(late.fonte);
          const match = await changeDetails({ id: decisions[0]!.id });
          expect(match.changes).toMatchObject([
            { id: segment.id, before: { revision: segment.before!.revision + 1 }, after: null },
          ]);
          await expect(
            undoChange({ id: combined!.id, idempotencyKey: randomUUID() }),
          ).rejects.toMatchObject({ code: 'undo_conflict' });

          const replay = { allenamenti: [solo, late, last, first, summary] };
          await upload(token, replay);
          expect(await recentChanges()).toEqual(decisions);
          await undoChange({ id: match.id, idempotencyKey: randomUUID() });
          expect(await visible()).toEqual(ids(...replay.allenamenti));
          await upload(token, replay);
          expect(await visible()).toEqual(ids(...replay.allenamenti));
          expect((await dailyHistory()).map((a) => a.id)).toContain(segment.id);
        },
      );

      it('does not hide either segment when one was linked to a plan', async () => {
        const { token } = await issueToken();
        await upload(token, { allenamenti: [last] });
        const [linked] = (await loadWorkspace()).activities;
        await plannedRun();
        await save({
          action: 'workout.link',
          id: appleUuid(90),
          expectedRevision: 1,
          activityId: linked!.id,
        });
        await upload(token, { allenamenti: [summary, first, solo] });
        expect(await visible()).toEqual(ids(first, last, summary, solo));
        expect((await loadWorkspace()).workouts[0]?.completion?.activityId).toBe(linked!.id);
      });

      it('keeps the original source preference when a recorder arrives after the Strava pair', async () => {
        const { token } = await issueToken();
        const watch = { ...farther, uuid: appleUuid(48), fonte: 'Watch', distanza_m: 7498 };
        await upload(token, { allenamenti: [shorter, farther, solo] });
        expect(await visible()).toEqual(ids(farther, solo));
        await upload(token, { allenamenti: [watch] });
        expect(await visible()).toEqual(ids(watch, shorter, solo));
        await upload(token, { eliminati: [watch.uuid] });
        expect(await visible()).toEqual(ids(farther, solo));
      });

      it.each(['undo', 'withdrawal'])(
        'preserves a prior indoor match after summary %s',
        async (action) => {
          const { token } = await issueToken();
          await upload(token, { allenamenti: [first, indoor, solo] });
          expect(await visible()).toEqual(ids(first, solo));
          const [prior] = await recentChanges();
          await upload(token, { allenamenti: [last, summary] });
          expect(await visible()).toEqual(ids(summary, solo));
          const replay = { allenamenti: [indoor, summary, first, solo, last] };
          await upload(token, replay);
          expect(await visible()).toEqual(ids(summary, solo));
          const decisions = await recentChanges();
          expect(decisions).toHaveLength(2);
          expect(decisions).toContainEqual(prior);
          if (action === 'undo') {
            const match = decisions.find((d) => d.id !== prior!.id)!;
            await undoChange({ id: match.id, idempotencyKey: randomUUID() });
            await upload(token, replay);
            expect(await visible()).toEqual(ids(summary, first, last, solo));
          } else {
            await upload(token, { eliminati: [summary.uuid] });
            await upload(token, replay);
            expect(await visible()).toEqual(ids(first, last, solo));
          }
        },
      );

      it('respects Undo of a segment’s indoor copy before a summary arrives', async () => {
        const { token } = await issueToken();
        await upload(token, { allenamenti: [first, indoor] });
        const [match] = await recentChanges();
        await undoChange({ id: match!.id, idempotencyKey: randomUUID() });
        await upload(token, { allenamenti: [last, summary] });
        expect(await visible()).toEqual(ids(first, indoor, last, summary));
      });

      it('keeps the summary when an indoor export arrives last and restores the watch when Strava is excluded', async () => {
        const { token } = await issueToken();
        await upload(token, { allenamenti: [first, last, summary, solo] });
        expect(await visible()).toEqual(ids(summary, solo));
        await upload(token, { allenamenti: [indoor] });
        expect(await visible()).toEqual(ids(summary, solo));
        await source('Strava', true);
        expect(await visible()).toEqual(ids(first));
        await source('Strava', false);
        await upload(token, { allenamenti: [last, summary, indoor, solo] });
        expect(await visible()).toEqual(ids(summary, solo));
      });
    });

    const repeats = [2, 4, 5].map((id) => ({ ...copy, uuid: appleUuid(id) }));

    it('rechecks paused runs across batches without losing any independent Strava IDs', async () => {
      const { token } = await issueToken();
      const at = (seconds: number) =>
        new Date(Date.parse(original.inizio) + seconds * 1000).toISOString();
      const paused = (id: number, start: number, active: number, span: number) =>
        appleWorkout(id, { inizio: at(start), fine: at(start + span), durata_s: active });
      const exported = (id: number, start: number, span: number, indoor = false) => ({
        ...paused(id, start, span, span),
        fonte: 'Strava',
        metadati: { HKIndoorWorkout: indoor ? '1' : '0' },
        statistiche: {},
      });
      const runs = [
        paused(10, 0, 2300, 3600),
        paused(11, 3600, 2500, 3000),
        paused(12, 10800, 3000, 14400),
      ];
      const exports = [
        { ...exported(20, 0, 2700), distanza_m: 7612 },
        { ...exported(21, 3601, 3000), distanza_m: 7591 },
        exported(22, 3611, 3000, true),
        exported(23, 10801, 14400, true),
        exported(24, 10801, 14400, true),
        exported(25, 10814, 14400, true),
      ];
      const independent = [solo, { ...exported(30, 3600, 3000), distanza_m: 9000 }];
      const strava = [...exports, ...independent];
      await upload(token, { allenamenti: strava });
      const before = (await loadWorkspace()).activities;
      expect(before).toHaveLength(strava.length);
      await upload(token, { allenamenti: runs });
      const kept = await loadWorkspace();
      expect(kept.activities.map((a) => a.externalId).sort()).toEqual(
        [...runs, ...independent].map((a) => `apple-health:${a.uuid}`).sort(),
      );
      expect(weeklySummary(kept, appleWorkoutDate).actual).toMatchObject({
        sessions: 5,
        durationSeconds: { value: 2300 + 2500 + 3000 + 2700 + 3000 },
        distanceMeters: { running: { value: 4 * 7600 + 9000 } },
      });
      expect(await recentChanges()).toHaveLength(exports.length);
      await upload(token, { allenamenti: [...runs, ...strava].reverse() });
      expect((await loadWorkspace()).activities).toEqual(kept.activities);
      expect(await recentChanges()).toHaveLength(exports.length);

      await upload(token, { eliminati: runs.map((run) => run.uuid) });
      expect((await loadWorkspace()).activities.map((a) => a.id).sort()).toEqual(
        before.map((a) => a.id).sort(),
      );
    });

    it('keeps all Strava-only IDs, hides exact repeats only with an original and restores them on withdrawal', async () => {
      const { token } = await issueToken();
      await upload(token, { allenamenti: [...repeats, solo] });
      const before = (await loadWorkspace()).activities;
      expect(before).toHaveLength(4);
      const run = { ...original, durata_s: 2520 };
      await upload(token, { allenamenti: [run] });
      const state = await loadWorkspace();
      expect(weeklySummary(state, appleWorkoutDate).actual.sessions).toBe(2);
      expect(state.activities.map((a) => a.externalId).sort()).toEqual(
        [run, solo].map((a) => `apple-health:${a.uuid}`).sort(),
      );
      const decisions = await recentChanges();
      expect(decisions).toHaveLength(3);
      const history = { allenamenti: [run, solo, ...repeats] };
      await upload(token, history);
      expect((await loadWorkspace()).activities).toEqual(state.activities);
      expect(await recentChanges()).toEqual(decisions);

      const { changes } = await changeDetails({ id: decisions[0]!.id });
      await undoChange({ id: decisions[0]!.id, idempotencyKey: randomUUID() });
      await upload(token, history);
      expect((await loadWorkspace()).activities.map((a) => a.id).sort()).toEqual(
        [...state.activities.map((a) => a.id), changes[0]!.id].sort(),
      );
      await upload(token, { eliminati: [run.uuid] });
      expect((await loadWorkspace()).activities.map((a) => a.id).sort()).toEqual(
        before.map((a) => a.id).sort(),
      );
    });

    it('links one new original, then restores all repeats when another original appears', async () => {
      const { token } = await issueToken();
      await plannedRun();
      await upload(token, { allenamenti: [...repeats, original] });
      const state = await loadWorkspace();
      expect(state.activities).toHaveLength(1);
      expect(state.workouts[0]?.completion?.activityId).toBe(state.activities[0]!.id);
      await upload(token, { allenamenti: [appleWorkout(6, { fonte: 'Watchletic' })] });
      expect((await loadWorkspace()).activities).toHaveLength(5);
      await upload(token, { eliminati: [appleUuid(6)] });
      expect((await loadWorkspace()).activities).toEqual(state.activities);
    });

    it('respects an explicit unlink even if more Strava IDs arrive alongside the original', async () => {
      const { token } = await issueToken();
      await plannedRun();
      await upload(token, { allenamenti: [copy] });
      await save({ action: 'workout.unlink', id: appleUuid(90), expectedRevision: 2 });
      await upload(token, { allenamenti: [...repeats, original] });
      const state = await loadWorkspace();
      expect(state.activities).toHaveLength(1);
      expect(state.workouts[0]?.completion).toBeNull();
    });

    it('does not move two automatic links to one original after a date correction', async () => {
      const { token } = await issueToken();
      const next = '2026-11-18';
      await plannedRun();
      await plannedRun(next, 91);
      const other = { ...copy, uuid: appleUuid(4) };
      await upload(token, {
        allenamenti: [
          copy,
          {
            ...other,
            inizio: `${next}T09:12:00Z`,
            fine: `${next}T09:57:00Z`,
          },
        ],
      });
      const before = (await loadWorkspace()).workouts.map((w) => w.completion?.activityId);
      expect(new Set(before).size).toBe(2);
      expect(before.every(Boolean)).toBe(true);
      await upload(token, { allenamenti: [other, original] });
      const state = await loadWorkspace();
      expect(state.activities).toHaveLength(3);
      expect(state.workouts.map((w) => w.completion?.activityId).sort()).toEqual(before.sort());
    });

    it.each([
      ['Watchletic', 'together'],
      ['Garmin Connect', 'original first'],
      ['Apple Watch', 'Strava first'],
      ['Another recording app', 'together'],
    ])(
      'keeps the %s original plus a separate Strava workout, including after replay (%s)',
      async (name, order) => {
        const { token } = await issueToken();
        const original = appleWorkout(1, { fonte: name, percorso: appleRoutePoints });
        if (order === 'together') await upload(token, { allenamenti: [copy, solo, original] });
        else {
          const first = order === 'original first' ? original : copy;
          await upload(token, { allenamenti: [first, solo] });
          expect((await loadWorkspace()).activities).toHaveLength(2);
          await upload(token, { allenamenti: [first === original ? copy : original] });
        }
        const state = await loadWorkspace();
        const actual = weeklySummary(state, appleWorkoutDate).actual;
        expect(actual.sessions).toBe(2);
        expect(state.activities).toHaveLength(2);
        expect(state.activities).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              externalId: `apple-health:${original.uuid}`,
              durationSeconds: 2700,
              appleHealth: expect.objectContaining({
                recordingSource: name,
                routeAvailable: true,
              }),
            }),
            expect.objectContaining({ externalId: `apple-health:${solo.uuid}` }),
          ]),
        );
        const history = await dailyHistory();
        expect(history.map((r) => r.id).sort()).toEqual(state.activities.map((a) => a.id).sort());
        const version = (await status()).recordsHistoryVersion;
        await upload(token, { allenamenti: [original, solo, copy] });
        expect((await loadWorkspace()).activities).toEqual(state.activities);
        expect(await status()).toMatchObject({
          recordsHistoryVersion: version,
          lastBatch: { imported: 0 },
        });
      },
    );

    it('reopens the Strava copy when another app matches and checks again on source exclusion', async () => {
      const { token } = await issueToken();
      const second = appleWorkout(4, { fonte: 'Apple Watch' });
      await upload(token, { allenamenti: [original, copy] });
      expect((await loadWorkspace()).activities).toHaveLength(1);
      await upload(token, { allenamenti: [second] });
      expect((await loadWorkspace()).activities).toHaveLength(3);
      await source(original.fonte, true);
      expect((await loadWorkspace()).activities).toMatchObject([
        { appleHealth: { recordingSource: second.fonte } },
      ]);
      await source(original.fonte, false);
      await upload(token, { allenamenti: [original] });
      expect((await loadWorkspace()).activities).toHaveLength(3);
    });

    it('leaves unnamed recordings alone and reacts to a corrected source on either side', async () => {
      const { token } = await issueToken();
      const strava = { ...copy, fonte: ' STRAVA ' };
      await upload(token, { allenamenti: [strava, { ...original, fonte: null }] });
      expect((await loadWorkspace()).activities).toHaveLength(2);
      await upload(token, { allenamenti: [original] });
      expect((await loadWorkspace()).activities).toMatchObject([
        { appleHealth: { recordingSource: original.fonte } },
      ]);
      await upload(token, { allenamenti: [{ ...strava, fonte: 'Another app' }] });
      expect((await loadWorkspace()).activities).toHaveLength(2);
    });

    it('matches a plan once when both arrive together, before checking sport ambiguity', async () => {
      const { token } = await issueToken();
      await plannedRun();
      await upload(token, { allenamenti: [copy, original] });
      const state = await loadWorkspace();
      expect(state.activities).toHaveLength(1);
      expect(state.workouts[0]?.completion).toMatchObject({
        activityId: state.activities[0]!.id,
        linkMethod: 'automatic',
        durationSeconds: 2700,
      });
    });

    it('moves an automatic link to a late original without clearing the log', async () => {
      const { token } = await issueToken();
      await plannedRun();
      await upload(token, { allenamenti: [copy] });
      await save({
        action: 'workout.complete',
        id: appleUuid(90),
        expectedRevision: 2,
        values: {
          status: 'partial',
          reason: 'Legs tired',
          notes: 'Easy effort',
          rpe: 4,
          performedDate: appleWorkoutDate,
        },
      });
      await upload(token, { allenamenti: [original, { ...copy, durata_s: 2699 }] });
      const state = await loadWorkspace();
      expect(state.activities).toHaveLength(1);
      expect(state.workouts[0]?.completion).toMatchObject({
        activityId: state.activities[0]!.id,
        linkMethod: 'automatic',
        durationSeconds: 2700,
        distanceMeters: 7600,
        status: 'partial',
        reason: 'Legs tired',
        notes: 'Easy effort',
        rpe: 4,
      });
      expect((await recentChanges())[0]?.summary).toContain(original.fonte);
      await upload(token, { allenamenti: [original, { ...copy, durata_s: 2699 }] });
      expect((await loadWorkspace()).workouts).toEqual(state.workouts);
      await undoChange({ id: (await recentChanges())[0]!.id, idempotencyKey: randomUUID() });
      await upload(token, { allenamenti: [original, copy] });
      const restored = await loadWorkspace();
      expect(restored.activities).toHaveLength(2);
      expect(restored.workouts[0]?.completion).toMatchObject({
        activityId: restored.activities.find((a) => a.appleHealth?.recordingSource === 'Strava')!
          .id,
        notes: 'Easy effort',
        rpe: 4,
        durationSeconds: 2698,
      });
    });

    it('rechecks different indoor timers on an unchanged history resend and remembers Undo', async () => {
      const { token } = await issueToken();
      const metadati = { HKIndoorWorkout: '1' };
      const indoor = { ...original, metadati, durata_s: 2520 };
      const strava = { ...copy, metadati, durata_s: 2700, statistiche: {} };
      // Simulate older uploads from before the receiver retained workout windows.
      await upload(token, { allenamenti: [indoor] });
      await connection()`delete from apple_health.workout_windows`;
      await upload(token, { allenamenti: [strava, solo] });
      const before = (await loadWorkspace()).activities;
      expect(before).toHaveLength(3);
      const history = { allenamenti: [indoor, strava, solo] };
      await upload(token, history);
      const state = await loadWorkspace();
      expect(state.activities).toEqual(
        before.filter((activity) => activity.externalId !== `apple-health:${strava.uuid}`),
      );
      expect(weeklySummary(state, appleWorkoutDate).actual.sessions).toBe(2);
      expect(state.activities.find((a) => a.sportSubgroup === 'indoor_running')).toMatchObject({
        durationSeconds: 2520,
        averageHeartRateBpm: 148,
        appleHealth: { recordingSource: 'WorkOutDoors' },
      });
      await upload(token, history);
      expect((await loadWorkspace()).activities).toEqual(state.activities);
      const [entry] = await recentChanges();
      expect(entry?.title).toContain('Strava');
      await undoChange({ id: entry!.id, idempotencyKey: randomUUID() });
      await upload(token, history);
      expect((await loadWorkspace()).activities).toHaveLength(3);
    });

    it('pages past 50 matches in one transaction and can undo the oldest after a newer write', async () => {
      const { token } = await issueToken();
      const allenamenti = Array.from({ length: 51 }, (_, index) => {
        const time = (minutes: number) =>
          new Date(Date.UTC(2025, 0, index + 1, 9, minutes)).toISOString();
        const interval = { inizio: time(0), fine: time(45) };
        return [
          appleWorkout(100 + index, { ...interval, fonte: 'Apple Watch' }),
          appleWorkout(200 + index, { ...interval, fonte: 'Strava' }),
        ];
      }).flat();
      await upload(token, { allenamenti });
      const first = await historyPage(connection());
      expect(first.entries).toHaveLength(50);
      expect(first.hasMore).toBe(true);
      expect(new Set(first.entries.map((entry) => entry.createdAt)).size).toBe(1);
      await plannedRun();
      const last = await olderChanges({ before: first.entries.at(-1)!.id });
      expect(last.hasMore).toBe(false);
      expect(last.entries).toHaveLength(1);
      const [oldest] = last.entries;
      expect(oldest).not.toHaveProperty('changes');
      expect(first.entries.some((entry) => entry.id === oldest!.id)).toBe(false);
      const { changes } = await changeDetails({ id: oldest!.id });
      await undoChange({ id: oldest!.id, idempotencyKey: randomUUID() });
      await upload(token, { allenamenti });
      const { activities } = await loadWorkspace();
      expect(activities).toHaveLength(52);
      expect(activities.filter((a) => a.appleHealth?.recordingSource === 'Strava')).toMatchObject([
        { id: changes[0]!.id },
      ]);
    });

    it.each(['deletion', 'exclusion'])(
      'refuses a second Undo that would hide the only recording after original %s',
      async (reason) => {
        const { token } = await issueToken();
        await upload(token, { allenamenti: [original, copy] });
        const [match] = await recentChanges();
        const { id } = await undoChange({ id: match!.id, idempotencyKey: randomUUID() });
        expect((await recentChanges()).find((entry) => entry.id === id)?.undoable).toBe(false);
        expect((await changeDetails({ id })).undoable).toBe(false);
        if (reason === 'deletion') await upload(token, { eliminati: [original.uuid] });
        else await source(original.fonte, true);
        await expect(undoChange({ id, idempotencyKey: randomUUID() })).rejects.toMatchObject({
          code: 'undo_unavailable',
        });
        const expected = [{ externalId: `apple-health:${copy.uuid}` }];
        expect((await loadWorkspace()).activities).toMatchObject(expected);
        await upload(token, { allenamenti: [original, copy] });
        expect((await loadWorkspace()).activities).toMatchObject(expected);
      },
    );

    it('keeps a Strava recording with its own athlete observations available for review', async () => {
      const { token } = await issueToken();
      await upload(token, { allenamenti: [copy] });
      const [activity] = (await loadWorkspace()).activities;
      const target = { kind: 'activity', id: activity!.id };
      const { contextDigest } = await records.operations['effort-conditions'](target, owner);
      await records.operations['save-conditions'](
        {
          target,
          contextDigest,
          source: 'report',
          idempotencyKey: randomUUID(),
          values: {
            temperature: { unit: 'C', value: 0 },
            coverage: { kind: 'point', fromSeconds: 30 },
          },
        },
        owner,
      );
      await upload(token, { allenamenti: [original] });
      expect((await loadWorkspace()).activities).toHaveLength(2);
      expect(await records.operations['effort-conditions'](target, owner)).toMatchObject({
        observations: [{ values: { temperature: { unit: 'C', value: 0 } } }],
      });
    });

    it.each(['manual link', 'explicit unlink'])(
      'respects a %s before the original arrives',
      async (choice) => {
        const { token } = await issueToken();
        await upload(token, { allenamenti: [copy] });
        const [activity] = (await loadWorkspace()).activities;
        await plannedRun();
        await save({
          action: 'workout.link',
          id: appleUuid(90),
          expectedRevision: 1,
          activityId: activity!.id,
        });
        if (choice === 'explicit unlink')
          await save({ action: 'workout.unlink', id: appleUuid(90), expectedRevision: 2 });
        await upload(token, { allenamenti: [original] });
        const state = await loadWorkspace();
        if (choice === 'manual link') {
          expect(state.activities).toHaveLength(2);
          expect(state.workouts[0]?.completion?.activityId).toBe(activity!.id);
        } else {
          expect(state.activities).toHaveLength(1);
          expect(state.workouts[0]?.completion).toBeNull();
        }
      },
    );

    it.each(['deletion', 'exclusion', 'correction', 'ambiguity'])(
      'restores the same Strava ID, route and readings after original %s',
      async (reason) => {
        const { token } = await issueToken();
        await upload(token, {
          allenamenti: [{ ...copy, percorso: appleRoutePoints }],
          campioni: [
            appleHeartRate(20, 0, 130, { fonte: 'Strava' }),
            appleHeartRate(21, 10, 140, { fonte: 'Strava' }),
          ],
        });
        const [strava] = (await loadWorkspace()).activities;
        await upload(token, { allenamenti: [original] });
        await upload(token, { allenamenti: [copy] });
        expect((await loadWorkspace()).activities).toMatchObject([
          { externalId: `apple-health:${original.uuid}` },
        ]);
        if (reason === 'deletion') await upload(token, { eliminati: [original.uuid] });
        else if (reason === 'exclusion') await source(original.fonte, true);
        else if (reason === 'correction')
          await upload(token, {
            allenamenti: [{ ...solo, uuid: original.uuid, fonte: original.fonte }],
          });
        else await upload(token, { allenamenti: [{ ...original, uuid: appleUuid(4) }] });
        const restored = await loadWorkspace();
        expect(restored.activities).toHaveLength(
          reason === 'ambiguity' ? 3 : reason === 'correction' ? 2 : 1,
        );
        expect(restored.activities).toContainEqual(expect.objectContaining({ id: strava!.id }));
        expect((await records.operations['download-gpx']({ id: strava!.id }, owner)).gpx).toContain(
          '<ele>122.000</ele>',
        );
        expect(await heartRateZones(strava!.id)).toMatchObject({ status: 'needs-zones' });
      },
    );

    it.each(['deletion', 'exclusion'])('honors a real Strava %s while hidden', async (reason) => {
      const { token } = await issueToken();
      await upload(token, { allenamenti: [original, copy] });
      const [match] = await recentChanges();
      if (reason === 'deletion') await upload(token, { eliminati: [copy.uuid] });
      else await source('Strava', true);
      await expect(
        undoChange({ id: match!.id, idempotencyKey: randomUUID() }),
      ).rejects.toMatchObject({ code: 'undo_conflict' });
      await upload(token, { eliminati: [original.uuid] });
      await upload(token, { allenamenti: [copy, original] });
      expect((await loadWorkspace()).activities).toEqual([]);
      expect(await connection()`select * from apple_health.workout_windows`).toHaveLength(0);
      if (reason === 'exclusion') {
        await source('Strava', false);
        await upload(token, { allenamenti: [copy] });
        expect((await loadWorkspace()).activities).toMatchObject([
          { externalId: `apple-health:${copy.uuid}` },
        ]);
      }
    });

    it('restores a corrected Strava copy and resolves earlier ambiguity on removal', async () => {
      const { token } = await issueToken();
      const competing = { ...copy, uuid: appleUuid(4), distanza_m: 7598 };
      await upload(token, { allenamenti: [original, copy, competing] });
      expect((await loadWorkspace()).activities).toHaveLength(3);
      await upload(token, { eliminati: [competing.uuid] });
      expect((await loadWorkspace()).activities).toHaveLength(1);
      await upload(token, { allenamenti: [{ ...copy, distanza_m: 4000 }] });
      expect((await loadWorkspace()).activities).toHaveLength(2);
    });
  });

  it('shows Apple and Garmin workouts, excludes a copied source and restores stable IDs by replay', async () => {
    const { token } = await issueToken();
    await transaction((tx) =>
      recordsRepository.save(
        'activity',
        activitySchema.parse({
          id: appleUuid(99),
          revision: 1,
          title: 'Garmin ride',
          provider: 'garmin',
          sport: 'cycling',
          externalId: 'synthetic-garmin:99',
          startedAt: `${appleWorkoutDate}T10:30:00Z`,
          localDate: appleWorkoutDate,
          dateSource: 'provider',
          durationSeconds: 3600,
          distanceMeters: 30000,
          averageHeartRateBpm: null,
          elevationMeters: 300,
        }),
        tx,
      ),
    );
    const copy = appleWorkout(3, { attivita: 'cycling', fonte: 'Garmin Connect' });
    await upload(token, {
      allenamenti: [
        appleWorkout(1),
        appleWorkout(2, { metadati: { HKIndoorWorkout: '1' }, distanza_m: null }),
        copy,
        { bad: true },
      ],
    });
    const workspace = await loadWorkspace();
    const copyId = workspace.activities.find(
      (record) => record.externalId === `apple-health:${appleUuid(3)}`,
    )!.id;
    const garminId = appleUuid(99);
    await transaction(async (tx) => {
      const ids = [copyId, garminId];
      expect([...(await importedActivitiesById(tx, 'garmin', ids)).keys()]).toEqual([garminId]);
      expect([...(await importedActivitiesById(tx, 'apple-health', ids)).keys()]).toEqual([copyId]);
      await saveActivityRoute(tx, garminId, '<gpx/>');
    });
    expect(await records.operations['download-gpx']!({ id: garminId }, owner)).toEqual({
      filename: `garmin-${appleWorkoutDate}.gpx`,
      gpx: '<gpx/>',
    });
    expect(
      workspace.activities.find((record) => record.sportSubgroup === 'indoor_running')
        ?.distanceMeters,
    ).toBeNull();
    expect(await status()).toMatchObject({ lastBatch: { imported: 3, issueCount: 1 } });
    await source('Garmin Connect', true);
    await upload(token, { allenamenti: [copy] });
    const after = await loadWorkspace();
    expect(after.activities).toHaveLength(3);
    expect(weeklySummary(after, appleWorkoutDate).actual).toMatchObject({
      sessions: 3,
      elevationMeters: { cycling: { value: 300 }, running: { value: 140 } },
    });
    expect(
      weeklySummary(after, appleWorkoutDate)
        .recordedSessions.map((session) => session.source)
        .sort(),
    ).toEqual(['apple-health', 'apple-health', 'garmin']);
    expect(await status()).toMatchObject({ lastBatch: { excluded: 1, imported: 0 } });
    await source('Garmin Connect', false);
    await upload(token, { allenamenti: [copy] });
    expect((await loadWorkspace()).activities).toContainEqual(
      expect.objectContaining({ id: copyId }),
    );
  });

  it.each(['deleted', 'excluded'])(
    'retains linked annotations in Recent changes when a workout is %s',
    async (reason) => {
      const { token } = await issueToken();
      const planId = appleUuid(90);
      await save({
        action: 'workout.create',
        values: {
          id: planId,
          title: 'Planned run',
          sport: 'running',
          schedule: { kind: 'independent', date: appleWorkoutDate },
          durationSeconds: 2400,
        },
      });
      await upload(token, { allenamenti: [appleWorkout(1), appleWorkout(2)] });
      const firstActivity = (await loadWorkspace()).activities.find(
        (activity) => activity.externalId === `apple-health:${appleUuid(1)}`,
      )!;
      expect((await loadWorkspace()).workouts[0]?.completion).toBeNull();
      await save({
        action: 'workout.link',
        id: planId,
        expectedRevision: 1,
        activityId: firstActivity.id,
      });
      expect(weeklySummary(await loadWorkspace(), appleWorkoutDate).actual.sessions).toBe(2);
      await save({
        action: 'workout.complete',
        id: planId,
        expectedRevision: 2,
        values: {
          status: 'partial',
          reason: 'Stopped early',
          performedDate: appleWorkoutDate,
          notes: 'Synthetic effort notes',
          rpe: 6,
        },
      });
      await upload(token, {
        inviato: '2026-11-27T10:05:00Z',
        allenamenti: [appleWorkout(1, { durata_s: 2800, percorso: appleRoutePoints })],
      });
      expect((await loadWorkspace()).workouts[0]?.completion).toMatchObject({
        source: 'apple-health',
        durationSeconds: 2800,
        activityId: firstActivity.id,
        rpe: 6,
        notes: 'Synthetic effort notes',
      });
      const route = await records.operations['download-gpx']!({ id: firstActivity.id }, owner);
      expect(route.gpx).toContain('<ele>122.000</ele>');
      // A queued copy of an earlier upload cannot overwrite the correction.
      await upload(token, { allenamenti: [appleWorkout(1)] });
      expect((await loadWorkspace()).workouts[0]?.completion?.durationSeconds).toBe(2800);
      const conflict = {
        inviato: '2026-11-28T10:00:00Z',
        allenamenti: [appleWorkout(1, { attivita: 'cycling' })],
      };
      await upload(token, conflict);
      await upload(token, { allenamenti: [appleWorkout(1), appleWorkout(2)] });
      expect(await status()).toMatchObject({
        lastBatch: { issueCount: 0 },
        unresolvedIssues: { count: 1, messages: [expect.stringContaining('Planned run')] },
      });
      expect(
        (await loadWorkspace()).activities.find((activity) => activity.id === firstActivity.id)
          ?.sport,
      ).toBe('running');
      if (reason === 'deleted') await upload(token, { eliminati: [appleUuid(1)] });
      else await source('Synthetic Apple Watch', true);
      await upload(token, { allenamenti: [appleWorkout(1)] });
      const after = await loadWorkspace();
      expect(after.workouts[0]?.completion).toBeNull();
      expect(weeklySummary(after, appleWorkoutDate).actual.sessions).toBe(
        reason === 'deleted' ? 1 : 0,
      );
      expect((await status()).unresolvedIssues.count).toBe(0);
      await expect(
        records.operations['download-gpx']!({ id: firstActivity.id }, owner),
      ).rejects.toMatchObject({ status: 404 });
      const history = await connection()`select changes from host.changes where actor='system'`;
      expect(history[0]?.changes[0].before.completion).toMatchObject({
        rpe: 6,
        notes: 'Synthetic effort notes',
      });
      expect(historyFields(history[0]!.changes[0], 'metric', [])).toEqual(
        expect.arrayContaining([
          { label: 'Completion', before: 'Partial', after: 'Planned' },
          { label: 'Completion notes', before: 'Synthetic effort notes', after: 'Not set' },
          { label: 'Completion reason', before: 'Stopped early', after: 'Not set' },
          { label: 'Perceived effort', before: '6 / 10', after: 'Not set' },
        ]),
      );
      if (reason === 'excluded') {
        await source('Synthetic Apple Watch', false);
        await upload(token, { inviato: '2026-11-28T10:01:00Z', allenamenti: [appleWorkout(1)] });
        const restored = await loadWorkspace();
        expect(restored.activities).toMatchObject([{ id: firstActivity.id }]);
        expect(restored.workouts[0]?.completion).toBeNull();
      }
    },
  );

  it('accepts a previously rejected correction after unlinking and resending the same batch', async () => {
    const { token } = await issueToken();
    const id = appleUuid(80);
    await save({
      action: 'workout.create',
      values: {
        id,
        title: 'Planned run',
        sport: 'running',
        schedule: { kind: 'independent', date: appleWorkoutDate },
      },
    });
    await upload(token, { allenamenti: [appleWorkout(1)] });
    const activityId = (await loadWorkspace()).activities[0]!.id;
    const correction = {
      inviato: '2026-11-28T10:00:00Z',
      allenamenti: [appleWorkout(1, { attivita: 'elliptical' })],
    };
    await upload(token, correction);
    expect((await status()).unresolvedIssues.count).toBe(1);
    await save({ action: 'workout.unlink', id, expectedRevision: 2 });
    await upload(token, correction);
    expect((await status()).unresolvedIssues.count).toBe(0);
    expect((await loadWorkspace()).activities[0]).toMatchObject({
      id: activityId,
      sport: 'fitness_equipment',
      sportSubgroup: 'elliptical',
    });
  });

  it('takes a power recording away with the activity it belongs to', async () => {
    // Nothing in Apple Health writes a power recording yet: Trainer is the only caller of the
    // store. The retraction path clears it all the same, because the store is provider-agnostic
    // and this importer is named in its decision as one that can start writing. The stream is
    // put there by hand here for exactly that reason — so that the day Apple Health does carry
    // watts, a deleted workout cannot leave a plan fitted on a ride that no longer exists.
    const { token } = await issueToken();
    await upload(token, { allenamenti: [appleWorkout(1, { attivita: 'cycling' })] });
    const activityId = (await loadWorkspace()).activities[0]!.id;
    await transaction(async (tx) => {
      const activity = (await loadWorkspace()).activities[0]!;
      await savePowerStream(tx, {
        ...steadyRideStream({ activityId, seconds: 600, baseWatts: 210 }),
        localDate: activity.localDate,
      });
    });
    const sql = connection();
    const stored = async () => ({
      streams: (
        await sql`select count(*) from activity_records.power_streams
        where activity_id=${activityId}`
      )[0]!.count,
      curves: (
        await sql`select count(*) from activity_records.power_curves
        where activity_id=${activityId}`
      )[0]!.count,
    });
    expect(await stored()).toEqual({ streams: '1', curves: '1' });
    await upload(token, { eliminati: [appleUuid(1)] });
    expect((await loadWorkspace()).activities).toHaveLength(0);
    expect(await stored()).toEqual({ streams: '0', curves: '0' });
  });
});
