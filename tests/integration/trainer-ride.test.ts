import { randomUUID } from 'node:crypto';
import { beforeAll, afterAll, beforeEach, it, expect } from 'vitest';
import { type TrainerRide } from '@athlete-panel/contracts';
import { isolatedDatabaseUrl } from '../support/test-database';
import { closeDatabase, connection, transaction } from '../../packages/host/src/db';
import { migrate } from '../../packages/host/src/migrations';
import { setPluginActivation, readRuntimePluginEnabled } from '../../packages/host/src/plugins';
import { mutate } from '../../plugins/training/service';
import { loadWorkspace } from '../../instance/services';
import {
  saveRide,
  rideMatches,
  resolveRide,
  rideCardio,
} from '../../plugins/activity-records/trainer';
import { recordsRepository } from '../../plugins/activity-records/repository';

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
  };
}
let enabled = false;
beforeAll(async () => {
  await closeDatabase();
  process.env.DATABASE_URL = isolatedDatabaseUrl();
  await migrate();
  enabled = await readRuntimePluginEnabled('trainer-control');
  await setPluginActivation({ id: 'trainer-control', enabled: true });
});
beforeEach(async () => {
  const sql = connection();
  await sql`truncate host.changes,host.idempotency,athlete.records,training.records,activity_records.records,activity_records.trainer_matches,activity_records.trainer_rides`;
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
    expect(await rideMatches(period, owner)).toHaveLength(1);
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
