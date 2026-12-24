import { seedProviders } from '../support/providers';
import { randomUUID } from 'node:crypto';
import { beforeAll, afterAll, beforeEach, describe, it, expect, vi } from 'vitest';
import { libraryFileSchema, operationContracts, type TrainerRide } from '@athlete-panel/contracts';
import { isolatedDatabaseUrl } from '../support/test-database';
import { closeDatabase, connection, transaction } from '../../packages/host/src/db';
import { contractJson } from '../../packages/host/src/http';
import { canonical, digest } from '../../packages/host/src/crypto';
import { migrate } from '../../packages/host/src/migrations';
import { setPluginActivation, readRuntimePluginEnabled } from '../../packages/host/src/plugins';
import { mutate } from '../../plugins/training/service';
import { libraryOperations, libraryUpload } from '../../plugins/training/file-library';
import { reconcileTrainerMatches } from '../../plugins/activity-records/trainer-reconciliation';
import * as training from '../../plugins/training/public/server';
import { loadWorkspace } from '../../instance/services';
import {
  saveRide,
  rideMatches,
  resolveRide,
  rideCardio,
} from '../../plugins/activity-records/trainer';
import { pairImportedGarminRides } from '../../plugins/activity-records/public/server';
import {
  rideSources,
  changeRideSources,
  rideLinkNotices,
  dismissRideLink,
} from '../../plugins/activity-records/ride-sources';
import { recordsRepository } from '../../plugins/activity-records/repository';
import { activityIdsInRange } from '../../plugins/activity-records/public/server';
import { importAppleBatch } from '../../plugins/apple-health/import';
import apple from '../../plugins/apple-health/server';
import { appleWorkout } from '../fixtures/apple-health';

const owner = { actor: 'owner' } as const;
const date = '2026-03-16';
const period = { from: date, to: date };
function input(): TrainerRide {
  return {
    title: 'Synthetic intervals',
    idempotencyKey: randomUUID(),
    startedAt: date + 'T12:00:00.000Z',
    durationSeconds: 600,
    workout: null,
    partial: false,
    averagePowerWatts: 198,
    heartSamples: [
      [0, 125],
      [3, 155],
    ],
    powerSamples: [],
  };
}
let enabled = false;
beforeAll(async () => {
  await closeDatabase();
  process.env.DATABASE_URL = isolatedDatabaseUrl();
  await migrate();
  await seedProviders('apple-health');
  enabled = await readRuntimePluginEnabled('trainer-control');
  await setPluginActivation({ id: 'trainer-control', enabled: true });
});
beforeEach(async () => {
  const sql = connection();
  await sql`truncate apple_health.workouts,apple_health.sources,apple_health.workout_windows,apple_health.deleted_samples,apple_health.heart_rate_samples`;
  await sql`truncate training.files,training.workout_files,training.file_history,host.changes,host.idempotency,athlete.records,training.records,activity_records.records,activity_records.trainer_matches,activity_records.trainer_rides`;
  await sql`delete from host.settings where key='maintenance'`;
});
afterAll(async () => {
  await setPluginActivation({ id: 'trainer-control', enabled });
  await closeDatabase();
});

it.each([false, true])(
  'links a dated ride once and stores private measurements, partial=%s',
  async (partial) => {
    const id = randomUUID();
    await mutate({
      commands: [
        {
          action: 'workout.create',
          values: {
            id,
            title: 'Indoor',
            sport: 'cycling',
            sportSubgroup: 'virtual_ride',
            schedule: { kind: 'independent', date },
            durationSeconds: 600,
          },
        },
      ],
      idempotencyKey: randomUUID(),
    });
    const ride = { ...input(), workout: { id, expectedRevision: 1 }, partial };
    const result = await saveRide(ride, owner);
    expect(result.link).toBe('linked');
    expect(await saveRide(ride, owner)).toEqual(result);
    expect(await rideCardio({ id: result.id }, owner)).toEqual({ heartSamples: ride.heartSamples });
    const state = await loadWorkspace();
    expect(state.activities).toHaveLength(1);
    expect(state.activities[0]).toMatchObject({
      provider: 'trainer',
      averageHeartRateBpm: 140,
      maxHeartRateBpm: 155,
      averagePowerWatts: 198,
    });
    expect(state.activities[0]).not.toHaveProperty('heartSamples');
    expect(state.workouts[0]?.completion).toMatchObject({
      activityId: result.id,
      status: partial ? 'partial' : 'completed',
      ...(partial ? { reason: 'Ride ended early in Trainer' } : {}),
    });
    expect((await saveRide({ ...ride, idempotencyKey: randomUUID() }, owner)).link).toBe(
      'conflict',
    );
  },
);

it('retains the recording if Training declines the automatic link', async () => {
  const id = randomUUID();
  await mutate({
    idempotencyKey: randomUUID(),
    commands: [
      {
        action: 'workout.create',
        values: {
          id,
          title: 'Indoor',
          sport: 'cycling',
          schedule: { kind: 'independent', date },
        },
      },
    ],
  });
  const ride = { ...input(), workout: { id, expectedRevision: 1 } };
  const apply = vi
    .spyOn(training, 'applyCommands')
    .mockImplementationOnce(() => {
      throw new Error('Unexpected failure');
    })
    .mockImplementationOnce(() => {
      throw new training.DomainError('STALE_REVISION', 'Workout changed.');
    });
  try {
    await expect(saveRide(ride, owner)).rejects.toThrow('Unexpected failure');
    expect((await loadWorkspace()).activities).toHaveLength(0);
    const saved = await saveRide(ride, owner);
    expect(saved.link).toBe('conflict');
    expect(await saveRide(ride, owner)).toEqual(saved);
    expect(await rideCardio({ id: saved.id }, owner)).toEqual({ heartSamples: ride.heartSamples });
    const state = await loadWorkspace();
    expect(state.activities).toHaveLength(1);
    expect(state.workouts[0]?.completion).toBeNull();
  } finally {
    apply.mockRestore();
  }
});

it.each([true, false])(
  'keeps raw watch identities and respects the explicit decision to combine=%s',
  async (combine) => {
    const ride = input();
    const saved = await saveRide(ride, owner);
    expect(saved.link).toBe('independent');
    const original = (await loadWorkspace()).activities[0]!;
    const watch = {
      ...original,
      provider: 'garmin' as const,
      id: randomUUID(),
      externalId: 'watch',
      averageHeartRateBpm: 170,
      distanceMeters: 5600,
    };
    await transaction((tx) => recordsRepository.save('activity', watch, tx));
    const response = contractJson(
      operationContracts['activity-records']['ride-matches'].output,
      await rideMatches(period, owner),
    );
    const summary = {
      revision: 1,
      title: ride.title,
      startedAt: ride.startedAt,
      durationSeconds: ride.durationSeconds,
    };
    expect(await response.json()).toEqual([
      {
        trainer: { ...summary, id: saved.id, provider: 'trainer' },
        watch: { ...summary, id: watch.id, provider: 'garmin' },
        linkedElsewhere: false,
      },
    ]);
    const decision = {
      trainer: { id: saved.id, expectedRevision: 1 },
      watch: { id: watch.id, expectedRevision: 1 },
      idempotencyKey: randomUUID(),
      combine,
    };
    await resolveRide(decision, owner);
    await resolveRide(decision, owner);
    expect(await rideMatches(period, owner)).toEqual([]);
    const state = await loadWorkspace();
    expect(state.activities).toHaveLength(combine ? 1 : 2);
    expect(state.activities.find((a) => a.id === saved.id)).toMatchObject({
      distanceMeters: combine ? 5600 : null,
      averageHeartRateBpm: 140,
    });
    expect(await recordsRepository.select('activity', { externalIds: ['watch'] })).toHaveLength(1);
  },
);
it('supports independent rides without a sensor and rejects non-owner access', async () => {
  const data = { ...input(), heartSamples: [] };
  expect(() => saveRide(data, { actor: 'agent' })).toThrow();
  expect(() => saveRide(data, { actor: 'owner', demoSessionHash: 'synthetic' })).toThrow();
  await saveRide(data, owner);
  expect((await loadWorkspace()).activities[0]).toMatchObject({
    averageHeartRateBpm: null,
    maxHeartRateBpm: null,
  });
});

it.each([
  ['2026-03-16', '23:58', '2026-03-17', '00:01'],
  ['2026-03-16', '00:01', '2026-03-15', '23:58'],
])(
  'finds a watch on an adjacent date for %s at %s without expanding the Trainer period',
  async (day, time, watchDay, watchTime) => {
    const saved = await saveRide({ ...input(), startedAt: day + 'T' + time + ':00Z' }, owner);
    const ride = (await loadWorkspace()).activities[0]!;
    const watch = {
      ...ride,
      provider: 'garmin',
      id: randomUUID(),
      externalId: 'watch',
      localDate: watchDay,
      startedAt: watchDay + 'T' + watchTime + ':00Z',
    };
    await transaction((tx) => recordsRepository.save('activity', watch, tx));
    expect(await rideMatches(period, owner)).toMatchObject([
      { trainer: { id: saved.id }, watch: { id: watch.id }, linkedElsewhere: false },
    ]);
    expect(await rideMatches({ from: watchDay, to: watchDay }, owner)).toEqual([]);
  },
);

describe('Apple Health imports after combining a watch with a linked Trainer ride', () => {
  async function combinedRide() {
    const id = randomUUID();
    await mutate({
      idempotencyKey: randomUUID(),
      commands: [
        {
          action: 'workout.create',
          values: {
            id,
            title: 'Indoor',
            sport: 'cycling',
            schedule: { kind: 'independent', date },
          },
        },
      ],
    });
    const saved = await saveRide(
      { ...input(), workout: { id, expectedRevision: 1 }, partial: true },
      owner,
    );
    const ride = appleWorkout(427, {
      attivita: 'cycling',
      inizio: date + 'T12:01:00Z',
      fine: date + 'T12:11:00Z',
      durata_s: 600,
      distanza_m: 4300,
    });
    const upload = (allenamenti: unknown[], eliminati: string[] = []) =>
      transaction((tx) =>
        importAppleBatch(tx, {
          inviato: date + 'T14:00:00Z',
          allenamenti,
          eliminati,
          campioni: [],
        }),
      );
    await upload([ride]);
    const [pair] = await rideMatches(period, owner);
    expect(pair?.trainer.id).toBe(saved.id);
    const watchId = pair!.watch.id;
    await resolveRide(
      {
        trainer: { id: saved.id, expectedRevision: 1 },
        watch: { id: watchId, expectedRevision: 1 },
        idempotencyKey: randomUUID(),
        combine: true,
      },
      owner,
    );
    const checkDistance = async (distanceMeters: number | null) => {
      const state = await loadWorkspace();
      expect(state.activities.find((a) => a.id === saved.id)).toMatchObject({
        distanceMeters,
        averagePowerWatts: 198,
      });
      expect(state.workouts[0]?.completion).toMatchObject({
        activityId: saved.id,
        status: 'partial',
        reason: 'Ride ended early in Trainer',
        distanceMeters,
      });
      return state;
    };
    expect((await checkDistance(4300)).activities).toHaveLength(1);
    return { ride, upload, watchId, trainerId: saved.id, checkDistance };
  }

  it('updates the completion on reimport and clears the watch distance on withdrawal', async () => {
    const { ride, upload, trainerId, checkDistance } = await combinedRide();
    await upload([{ ...ride, distanza_m: 4900 }]);
    expect((await checkDistance(4900)).activities).toHaveLength(1);
    await upload([], [ride.uuid]);
    expect((await checkDistance(null)).activities).toHaveLength(1);
    expect(await transaction((tx) => activityIdsInRange(tx, period))).toEqual([trainerId]);
  });

  it('keeps the combination through source exclusion and restoration', async () => {
    const { ride, upload, checkDistance } = await combinedRide();
    await apple.operations['set-source']({ name: ride.fonte, excluded: true });
    await checkDistance(null);
    await apple.operations['set-source']({ name: ride.fonte, excluded: false });
    await upload([ride]);
    expect((await checkDistance(4300)).activities).toHaveLength(1);
  });

  it('shows a reclassified run and preserves the Trainer completion when Apple deletes the run', async () => {
    const { ride, upload, watchId, trainerId, checkDistance } = await combinedRide();
    await upload([{ ...ride, attivita: 'running' }]);
    const corrected = await checkDistance(null);
    expect(corrected.activities.find((a) => a.id === watchId)).toMatchObject({ sport: 'running' });
    const ids = await transaction((tx) => activityIdsInRange(tx, period));
    expect(ids.sort()).toEqual([trainerId, watchId].sort());

    await upload([], [ride.uuid]);
    const remaining = await checkDistance(null);
    expect(remaining.activities.map((a) => a.id)).toEqual([trainerId]);
    expect(remaining.workouts[0]).toEqual(corrected.workouts[0]);
    expect(await transaction((tx) => activityIdsInRange(tx, period))).toEqual([trainerId]);
  });

  it('requires a new review if the reclassified run becomes a ride again', async () => {
    const { ride, upload, watchId, trainerId, checkDistance } = await combinedRide();
    await upload([{ ...ride, attivita: 'running' }]);
    await upload([ride]);
    expect((await checkDistance(null)).activities).toHaveLength(2);
    expect(await rideMatches(period, owner)).toMatchObject([
      { trainer: { id: trainerId }, watch: { id: watchId } },
    ]);
  });
});

it('supplements a linked partial ride from Apple Health only after review and survives reimport', async () => {
  const id = randomUUID();
  await mutate({
    commands: [
      {
        action: 'workout.create',
        values: {
          id,
          title: 'Indoor',
          sport: 'cycling',
          schedule: { kind: 'independent', date },
          durationSeconds: 900,
        },
      },
    ],
    idempotencyKey: randomUUID(),
  });
  const saved = await saveRide(
    {
      ...input(),
      workout: { id, expectedRevision: 1 },
      partial: true,
      heartSamples: [],
      averagePowerWatts: 0,
    },
    owner,
  );
  const original = (await loadWorkspace()).activities[0]!;
  const watch = {
    ...original,
    provider: 'apple-health' as const,
    id: randomUUID(),
    externalId: 'apple-watch',
    averageHeartRateBpm: 141,
    averagePowerWatts: 196,
    distanceMeters: 4200,
    startedAt: date + 'T12:01:00.000Z',
  };
  const unrelated = {
    ...watch,
    id: randomUUID(),
    externalId: 'later',
    startedAt: date + 'T14:00:00.000Z',
  };
  await transaction((tx) => recordsRepository.saveMany('activity', [watch, unrelated], tx));
  expect(await rideMatches(period, owner)).toHaveLength(1);
  expect((await loadWorkspace()).activities).toHaveLength(3);
  const decision = {
    trainer: { id: saved.id, expectedRevision: 1 },
    watch: { id: watch.id, expectedRevision: 1 },
    idempotencyKey: randomUUID(),
    combine: true,
  };
  await transaction((tx) => recordsRepository.save('activity', { ...watch, revision: 2 }, tx));
  await expect(resolveRide(decision, owner)).rejects.toMatchObject({ code: 'STALE_REVISION' });
  await resolveRide({ ...decision, watch: { ...decision.watch, expectedRevision: 2 } }, owner);
  const state = await loadWorkspace();
  expect(state.workouts[0]?.completion).toMatchObject({
    status: 'partial',
    source: 'trainer',
    activityId: saved.id,
    distanceMeters: 4200,
  });
  expect(state.activities.find((a) => a.id === saved.id)).toMatchObject({
    averageHeartRateBpm: 141,
    averagePowerWatts: 0,
    trainerPartial: true,
  });
  await transaction((tx) =>
    recordsRepository.save('activity', { ...watch, revision: 3, averageHeartRateBpm: 145 }, tx),
  );
  const replay = await loadWorkspace();
  expect(replay.activities).toHaveLength(2);
  expect(replay.activities.find((a) => a.id === saved.id)?.averageHeartRateBpm).toBe(145);
  expect(await rideMatches(period, owner)).toEqual([]);
});

describe('Workout ride recordings', () => {
  const ref = (id: string, expectedRevision = 1) => ({ id, expectedRevision });
  async function setup(garminFirst: boolean) {
    const id = randomUUID();
    const saved = await saveRide({ ...input(), heartSamples: [] }, owner);
    const trainer = (await loadWorkspace()).activities[0]!;
    const garmin = {
      ...trainer,
      id: randomUUID(),
      provider: 'garmin' as const,
      externalId: 'watch',
      averageHeartRateBpm: 141,
      averagePowerWatts: 171,
      distanceMeters: 4200,
      trainingStressScore: 15,
      durationSeconds: 605,
    };
    await transaction((tx) => recordsRepository.save('activity', garmin, tx));
    await mutate({
      commands: [
        {
          action: 'workout.create',
          values: {
            id,
            title: 'Indoor',
            sport: 'cycling',
            schedule: { kind: 'independent', date },
          },
        },
      ],
      idempotencyKey: randomUUID(),
    });
    await mutate({
      commands: [
        { action: 'workout.link', ...ref(id), activityId: garminFirst ? garmin.id : saved.id },
      ],
      idempotencyKey: randomUUID(),
    });
    await mutate({
      commands: [
        {
          action: 'workout.complete',
          ...ref(id, 2),
          values: { status: 'completed', performedDate: date, notes: 'Stay steady', rpe: 6 },
        },
      ],
      idempotencyKey: randomUUID(),
    });
    return {
      workout: ref(id, 3),
      trainer: ref(saved.id),
      garmin: ref(garmin.id),
      expectedState: 'suggested',
      action: 'combine',
      idempotencyKey: randomUUID(),
    };
  }
  it.each([true, false])(
    'keeps the log when either source was linked first, Garmin first %s',
    async (first) => {
      const req = await setup(first);
      const review = await rideSources({ workout: req.workout }, owner);
      expect(review.choices[0]?.state).toBe('suggested');
      await changeRideSources(req, owner);
      await changeRideSources(req, owner);
      const s = await loadWorkspace();
      expect(s.activities).toHaveLength(1);
      expect(s.activities[0]).toMatchObject({
        durationSeconds: 600,
        distanceMeters: 4200,
        averagePowerWatts: 198,
        averageHeartRateBpm: 141,
        trainingStressScore: 15,
      });
      expect(s.workouts[0]?.completion).toMatchObject({
        activityId: req.trainer.id,
        distanceMeters: 4200,
        notes: 'Stay steady',
        rpe: 6,
      });
      const workout = ref(req.workout.id, 4);
      const combined = await rideSources({ workout }, owner);
      expect(combined.primary.averageHeartRateBpm).toBeNull();
      expect(combined.choices[0]).toMatchObject({
        state: 'linked',
        activity: { id: req.garmin.id, averagePowerWatts: 171 },
      });
      await changeRideSources(
        {
          ...req,
          workout,
          expectedState: 'linked',
          action: first ? 'remove-trainer' : 'remove-garmin',
          idempotencyKey: randomUUID(),
        },
        owner,
      );
      const after = await loadWorkspace();
      expect(after.activities).toHaveLength(2);
      expect(after.workouts[0]?.completion).toMatchObject({
        activityId: first ? req.garmin.id : req.trainer.id,
        notes: 'Stay steady',
        rpe: 6,
        distanceMeters: first ? 4200 : null,
      });
      expect((await rideSources({ workout: ref(workout.id, 5) }, owner)).choices[0]?.state).toBe(
        'separate',
      );
    },
  );
  it('reopens a pair combined in Activities and retains a logged image across Garmin replays and correction', async () => {
    const id = randomUUID();
    await mutate({
      commands: [
        {
          action: 'workout.create',
          values: {
            id,
            title: 'Late sync',
            sport: 'cycling',
            schedule: { kind: 'independent', date },
          },
        },
      ],
      idempotencyKey: randomUUID(),
    });
    const saved = await saveRide({ ...input(), workout: ref(id) }, owner);
    const state = await loadWorkspace();
    const workout = state.workouts[0]!;
    expect((await rideSources({ workout: ref(id, workout.revision) }, owner)).choices).toEqual([]);
    const image = libraryFileSchema.parse(
      await libraryUpload.handle(
        {
          name: 'log.gif',
          bytes: Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', 'base64'),
        },
        { idempotencyKey: randomUUID() },
        owner,
      ),
    );
    await mutate({
      commands: [
        {
          action: 'workout.complete',
          ...ref(id, workout.revision),
          values: { status: 'completed', performedDate: date, notes: 'Done', rpe: 5 },
        },
      ],
      fileEdits: [
        { workoutId: id, usage: 'log', fileId: image.id, exerciseId: null, remove: false },
      ],
      idempotencyKey: randomUUID(),
    });
    const watch = {
      ...state.activities[0]!,
      provider: 'garmin' as const,
      id: randomUUID(),
      externalId: 'late-garmin',
      distanceMeters: 4200,
    };
    const sync = async (revision: number, distanceMeters: number) =>
      transaction(async (tx) => {
        await recordsRepository.save('activity', { ...watch, revision, distanceMeters }, tx);
        await reconcileTrainerMatches(tx, [watch.id]);
      });
    await sync(1, 4200);
    await resolveRide(
      { trainer: ref(saved.id), watch: ref(watch.id), idempotencyKey: randomUUID(), combine: true },
      owner,
    );
    await sync(2, 4300);
    await sync(3, 4300);
    const replay = await loadWorkspace();
    expect(replay.activities).toHaveLength(1);
    const current = ref(id, replay.workouts[0]!.revision);
    const review = await rideSources({ workout: current }, owner);
    expect(review.choices).toMatchObject([
      { state: 'linked', activity: { id: watch.id, distanceMeters: 4300 } },
    ]);
    await changeRideSources(
      {
        workout: current,
        trainer: ref(saved.id),
        garmin: ref(watch.id, 3),
        expectedState: 'linked',
        action: 'remove-trainer',
        idempotencyKey: randomUUID(),
      },
      owner,
    );
    expect((await loadWorkspace()).workouts[0]?.completion).toMatchObject({
      activityId: watch.id,
      notes: 'Done',
      rpe: 5,
      distanceMeters: 4300,
    });
    expect(
      await libraryOperations['workout-files']({ workoutIds: [id], preparationOnly: false }, owner),
    ).toMatchObject([{ workoutId: id, file: image, usage: 'log' }]);
  });
  it('preserves manual links and log edits made after automatic pairing and refuses stale Undo', async () => {
    const req = await setup(false);
    await transaction((tx) => pairImportedGarminRides(tx, date, [req.garmin.id]));
    expect(() => rideLinkNotices({}, { actor: 'agent' })).toThrow();
    expect(() => dismissRideLink({}, { actor: 'agent' })).toThrow();
    const [notice] = await rideLinkNotices({}, owner);
    const undo = {
      ...req,
      workout: notice!.workout,
      expectedState: 'linked',
      action: 'remove-garmin',
    };
    await mutate({
      commands: [
        {
          action: 'workout.complete',
          ...notice!.workout,
          values: {
            status: 'completed',
            performedDate: date,
            notes: 'Revised after linking',
            rpe: 7,
          },
        },
      ],
      idempotencyKey: randomUUID(),
    });
    await expect(changeRideSources(undo, owner)).rejects.toMatchObject({ code: 'STALE_REVISION' });
    const [updated] = await rideLinkNotices({}, owner);
    await changeRideSources(
      { ...undo, workout: updated!.workout, idempotencyKey: randomUUID() },
      owner,
    );
    expect((await loadWorkspace()).workouts[0]?.completion).toMatchObject({
      source: 'trainer',
      linkMethod: 'manual',
      notes: 'Revised after linking',
      rpe: 7,
      distanceMeters: null,
    });
    expect(await rideLinkNotices({}, owner)).toHaveLength(0);
  });

  it('rejects a stale second tab after Keep separate and permits a fresh intentional link', async () => {
    const req = await setup(false);
    const review = async () =>
      (await rideSources({ workout: req.workout }, owner)).choices[0]!.state;
    const stale = { ...req, expectedState: await review() };
    expect(stale.expectedState).toBe('suggested');
    await changeRideSources(
      {
        ...req,
        expectedState: await review(),
        action: 'keep-separate',
        idempotencyKey: randomUUID(),
      },
      owner,
    );
    await expect(changeRideSources(stale, owner)).rejects.toMatchObject({ code: 'STALE_REVISION' });
    const expectedState = await review();
    expect(expectedState).toBe('separate');
    expect((await loadWorkspace()).activities).toHaveLength(2);
    await changeRideSources({ ...req, expectedState, idempotencyKey: randomUUID() }, owner);
    expect((await loadWorkspace()).activities).toHaveLength(1);
  });

  it('protects links on other workouts and stale reviews', async () => {
    const req = await setup(false);
    const id = randomUUID();
    await mutate({
      commands: [
        {
          action: 'workout.create',
          values: {
            id,
            title: 'Other ride',
            sport: 'cycling',
            schedule: { kind: 'independent', date: '2026-03-17' },
          },
        },
      ],
      idempotencyKey: randomUUID(),
    });
    await mutate({
      commands: [{ action: 'workout.link', ...ref(id), activityId: req.garmin.id }],
      idempotencyKey: randomUUID(),
    });
    expect((await rideSources({ workout: req.workout }, owner)).choices[0]?.conflict).toContain(
      'Other ride',
    );
    const result = await transaction((tx) => pairImportedGarminRides(tx, date, [req.garmin.id]));
    expect(result.linked).toBe(0);
    expect(await rideLinkNotices({}, owner)).toEqual([]);
    await expect(changeRideSources(req, owner)).rejects.toThrow('Other ride');
    await expect(
      changeRideSources({ ...req, workout: ref(req.workout.id) }, owner),
    ).rejects.toThrow('Reopen');
    expect((await loadWorkspace()).activities).toHaveLength(2);
  });
});

describe('a ride that committed just before this version and lost its acknowledgement', () => {
  it('is answered with the stored result, not a conflict, when the queue retries it', async () => {
    // The queued copy of a finished ride is retried with the same key and payload until the
    // server acknowledges it. A ride saved by the previous version was fingerprinted without a
    // powerSamples key at all; if the parsed default put an empty array into the payload, this
    // retry would be answered with a permanent 409 and the ride would never leave the queue.
    const ride = input();
    const { powerSamples: _none, ...legacy } = ride;
    const stored = { id: randomUUID(), link: 'independent' as const };
    await transaction(
      (tx) => tx`insert into host.idempotency(key,fingerprint,result)
        values(${ride.idempotencyKey},
               ${digest(canonical({ operation: 'trainer.save', ride: legacy }))},
               ${tx.json(stored)})`,
    );
    expect(await saveRide(ride, owner)).toEqual(stored);
  });

  it('still tells apart a key reused for a ride that does carry watts', async () => {
    const ride = input();
    const { powerSamples: _none, ...legacy } = ride;
    await transaction(
      (tx) => tx`insert into host.idempotency(key,fingerprint,result)
        values(${ride.idempotencyKey},
               ${digest(canonical({ operation: 'trainer.save', ride: legacy }))},
               ${tx.json({ id: randomUUID(), link: 'independent' })})`,
    );
    await expect(saveRide({ ...ride, powerSamples: [[0, 200]] }, owner)).rejects.toThrow(
      /idempotency key/i,
    );
  });
});
