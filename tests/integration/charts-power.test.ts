import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { activitySchema, chartsSummarySchema, profileSchema } from '@athlete-panel/contracts';
import { isolatedDatabaseUrl } from '../support/test-database';
import { closeDatabase, connection, transaction } from '../../packages/host/src/db';
import { migrate } from '../../packages/host/src/migrations';
import { readRuntimePluginEnabled, setPluginActivation } from '../../packages/host/src/plugins';
import { saveRide } from '../../plugins/activity-records/trainer';
import { athleteRepository } from '../../plugins/athlete/repository';
import { recordsRepository } from '../../plugins/activity-records/repository';
import { savePowerStream } from '../../plugins/activity-records/power-repository';
import charts from '../../plugins/charts/server';
import { activityIdFor, cyclingActivity, steadyRideStream } from '../fixtures/power';

let trainerEnabled = false;
beforeAll(async () => {
  await closeDatabase();
  process.env.DATABASE_URL = isolatedDatabaseUrl();
  process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
  await migrate();
  trainerEnabled = await readRuntimePluginEnabled('trainer-control');
  await setPluginActivation({ id: 'trainer-control', enabled: true });
});
beforeEach(async () => {
  await connection()`truncate training.records,activity_records.records,activity_records.power_streams,activity_records.power_curves,activity_records.trainer_rides,athlete.records,host.idempotency cascade`;
});
afterAll(async () => {
  await setPluginActivation({ id: 'trainer-control', enabled: trainerEnabled });
  await closeDatabase();
});

const weekStart = '2029-01-08';
const read = (template: 'power-curve' | 'volume-and-climbing' = 'power-curve') =>
  charts.operations.summary({ template, weekStart, weeks: 4 });

/** A ride with the 2–20 minute shape the critical-power fit needs. */
async function importRide(index: number, localDate: string, sport = 'cycling') {
  const id = activityIdFor(index);
  const activity = activitySchema.parse({
    ...cyclingActivity({ id, localDate, durationSeconds: 1800, averagePowerWatts: 213 }),
    sport,
  });
  await transaction(async (tx) => {
    await recordsRepository.save('activity', activity, tx);
    await savePowerStream(tx, {
      ...steadyRideStream({
        activityId: id,
        seconds: 1800,
        baseWatts: 200,
        surgeWatts: 400,
        surgeSeconds: 120,
        surgeAtSecond: 300,
        startedAt: `${localDate}T07:00:00.000Z`,
      }),
      localDate,
    });
  });
  return id;
}

describe('the power curve of the charts page', () => {
  it('reads the athlete’s own rides and fits one model from them', async () => {
    for (const [index, day] of ['2029-01-09', '2029-01-16', '2029-01-23'].entries())
      await importRide(index, day);
    const summary = await read();
    expect(chartsSummarySchema.parse(summary)).toEqual(summary);
    const profile = summary.powerProfile!;
    expect(profile.from).toBe(weekStart);
    expect(profile.to).toBe('2029-02-04');
    expect(profile.meteredRideCount).toBe(3);
    expect(profile.rideCount).toBe(3);
    expect(profile.model!.criticalPowerWatts).toBeCloseTo(200, 0);
    expect(profile.model!.workCapacityJoules).toBeCloseTo(24000, -2);
    expect(profile.longestMeasuredSeconds).toBe(1800);
    expect(profile.confidence).toBe('low');
    expect(profile.curve.some((point) => point.durationSeconds === 1200)).toBe(true);
  });

  it('says what is missing instead of fitting a model on one ride', async () => {
    await importRide(0, '2029-01-09');
    const profile = (await read()).powerProfile!;
    expect(profile.model).toBeNull();
    expect(profile.reasons.join(' ')).toContain('2 more rides');
  });

  it('leaves the rides outside the chosen period out of the curve', async () => {
    for (const [index, day] of ['2029-01-09', '2029-01-16', '2029-01-23'].entries())
      await importRide(index, day);
    await importRide(3, '2028-11-02');
    const profile = (await read()).powerProfile!;
    expect(profile.meteredRideCount).toBe(3);
  });

  it('reads cycling only, whatever else carried a power figure', async () => {
    await importRide(0, '2029-01-09', 'running');
    const profile = (await read()).powerProfile!;
    expect(profile.meteredRideCount).toBe(0);
    expect(profile.rideCount).toBe(0);
    expect(profile.reasons.join(' ')).toContain('No ride in this range carries recorded power');
  });

  it('carries no power profile on another chart of the same page', async () => {
    await importRide(0, '2029-01-09');
    expect((await read('volume-and-climbing')).powerProfile).toBeNull();
  });
});

describe('the page when nothing was ridden to the limit', () => {
  /** Puts an FTP in the athlete profile, the only place this page may read one. */
  const setProfileFtp = async (ftpWatts: number) =>
    transaction(async (tx) => {
      await athleteRepository.save(
        'profile',
        profileSchema.parse({
          id: 'owner',
          revision: 1,
          displayName: 'Synthetic athlete',
          units: 'metric',
          ftpWatts,
        }),
        tx,
      );
    });

  /** Three rides at one steady power: power recorded, no effort ridden to the limit. */
  const importSteadyRides = async () => {
    for (const [index, localDate] of ['2029-01-09', '2029-01-16', '2029-01-23'].entries()) {
      const id = activityIdFor(index);
      await transaction(async (tx) => {
        await recordsRepository.save(
          'activity',
          activitySchema.parse(
            cyclingActivity({ id, localDate, durationSeconds: 7200, averagePowerWatts: 150 }),
          ),
          tx,
        );
        await savePowerStream(tx, {
          ...steadyRideStream({
            activityId: id,
            seconds: 7200,
            baseWatts: 150,
            surgeSeconds: 0,
            startedAt: `${localDate}T07:00:00.000Z`,
          }),
          localDate,
        });
      });
    }
  };

  it('refuses the fit rather than reading steady riding as a maximal effort', async () => {
    await importSteadyRides();
    const profile = (await read()).powerProfile!;
    expect(profile.meteredRideCount).toBe(3);
    expect(profile.model).toBeNull();
    expect(profile.reasons.join(' ')).toContain('read as steady riding');
  });

  it('stands the typed FTP in for the fit and marks the model as such', async () => {
    await setProfileFtp(260);
    await importSteadyRides();
    const summary = await read();
    expect(chartsSummarySchema.parse(summary)).toEqual(summary);
    const profile = summary.powerProfile!;
    expect(profile.model!.source).toBe('profile-ftp');
    expect(profile.model!.criticalPowerWatts).toBe(260);
    expect(profile.model!.fittedDurationsSeconds).toEqual([]);
    expect(profile.explanations.join(' ')).toContain('you typed into your profile');
    expect(profile.reasons.join(' ')).toContain('read as steady riding');
  });

  it('fits from the rides themselves once one of them was ridden hard', async () => {
    await setProfileFtp(260);
    for (const [index, day] of ['2029-01-09', '2029-01-16', '2029-01-23'].entries())
      await importRide(index, day);
    const profile = (await read()).powerProfile!;
    expect(profile.model!.source).toBe('measured');
    expect(profile.model!.criticalPowerWatts).toBeCloseTo(200, 0);
    expect(profile.reasons).toEqual([]);
  });
});

describe('the page filled by a source that records power', () => {
  /** A ride as the trainer control saves it, through the operation the application uses. */
  const recordRide = (day: string, options: { surgeSeconds?: number } = {}) => {
    const { surgeSeconds = 120 } = options;
    const samples: [number, number][] = [];
    for (let second = 0; second < 1800; second += 1)
      samples.push([second, second >= 300 && second < 300 + surgeSeconds ? 400 : 200]);
    const average = Math.round(samples.reduce((sum, [, watts]) => sum + watts, 0) / samples.length);
    return saveRide(
      {
        idempotencyKey: randomUUID(),
        workout: null,
        title: 'Synthetic trainer ride',
        startedAt: `${day}T07:00:00.000Z`,
        durationSeconds: 1800,
        partial: false,
        averagePowerWatts: average,
        heartSamples: [],
        powerSamples: samples,
      },
      { actor: 'owner' },
    );
  };

  it('draws a curve from rides recorded through Trainer, with nothing seeded into the store', async () => {
    // The empty state tells the owner to record a ride, so this walks that advice end to end:
    // three rides through the production save, no row written to the power store by the test.
    const empty = (await read()).powerProfile!;
    expect(empty.meteredRideCount).toBe(0);
    expect(empty.reasons.join(' ')).toContain('No ride in this range carries recorded power.');
    for (const day of ['2029-01-09', '2029-01-16', '2029-01-23']) await recordRide(day);
    const profile = (await read()).powerProfile!;
    expect(profile.meteredRideCount).toBe(3);
    expect(profile.curve.length).toBeGreaterThan(1);
    expect(profile.model!.source).toBe('measured');
    expect(profile.reasons).toEqual([]);
  });

  it('names no source of its own, whichever of them the instance has turned off', async () => {
    // Which sources record power is a question about this instance's composition, and the
    // page answers it from the plugins the envelope already carries. The server states what
    // is missing and nothing more: a server-side lookup here named the trainer control alone
    // and went on doing so once the iGPSPORT import began writing watts too.
    await setPluginActivation({ id: 'trainer-control', enabled: false });
    try {
      const profile = (await read()).powerProfile!;
      expect(profile.reasons).toEqual(['No ride in this range carries recorded power.']);
      expect(profile.reasons.join(' ')).not.toContain('trainer');
      expect(profile.reasons.join(' ')).not.toContain('iGPSPORT');
    } finally {
      await setPluginActivation({ id: 'trainer-control', enabled: true });
    }
  });
});
