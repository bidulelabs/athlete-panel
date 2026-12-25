/**
 * Three synthetic cycling rides that carry power, so the Charts power curve has the minimum it
 * asks for and a spread of efforts inside the 2-20 minute fitting window. Disposable fixtures
 * only: it reuses the demo seeder's own target check, so it writes to an opted-in loopback
 * `_test` database and nothing else, and confirms the connection it got is that database before
 * it writes. Run it on both the base and the proposed build so every other figure on the page
 * reads the same rides.
 */
import { activitySchema } from '../packages/contracts/src';
import { closeDatabase, transaction } from '../packages/host/src/db';
import { localTestDatabaseTarget, verifyConnectedDatabase } from './lib/demo-database';
import { recordsRepository } from '../plugins/activity-records/repository';
import { savePowerStream } from '../plugins/activity-records/power-repository';

// The seed gate, narrowed to the loopback `_test` branch: a database that opted in through
// ATHLETE_PANEL_DEMO, with ambiguous URLs, connection-switching options and the public demo
// refused. These rides are fixtures for looking at a chart, so they must never land elsewhere.
const { name: database } = localTestDatabaseTarget();

/** Fixed ids and dates: the same three rides on either build, so only the curve differs. */
const rides = [
  {
    id: '00000469-0001-4222-8000-000000000001',
    external: 'synthetic:activity:power-tempo-20',
    title: 'Synthetic tempo ride',
    localDate: '2026-10-18',
    startedAt: '2026-10-18T08:00:00.000Z',
    effortSeconds: 1200,
    effortWatts: 265,
  },
  {
    id: '00000469-0001-4222-8000-000000000002',
    external: 'synthetic:activity:power-threshold-10',
    title: 'Synthetic threshold ride',
    localDate: '2026-11-22',
    startedAt: '2026-11-22T08:00:00.000Z',
    effortSeconds: 600,
    effortWatts: 290,
  },
  {
    id: '00000469-0001-4222-8000-000000000003',
    external: 'synthetic:activity:power-vo2-5',
    title: 'Synthetic climb repeats',
    localDate: '2026-12-20',
    startedAt: '2026-12-20T08:00:00.000Z',
    effortSeconds: 300,
    effortWatts: 330,
  },
] as const;

const samples = 3600;
const endurance = 192;

for (const ride of rides) {
  const watts: number[] = [];
  const speedMps: (number | null)[] = [];
  const heartRateBpm: (number | null)[] = [];
  const cadenceRpm: (number | null)[] = [];
  const distanceMeters: (number | null)[] = [];
  const elevationMeters: (number | null)[] = [];
  const lapIndex: (number | null)[] = [];
  // The hard block sits in the middle, so the mean-maximal table has one clean effort per ride.
  const start = Math.round((samples - ride.effortSeconds) / 2);
  let travelled = 0;
  for (let index = 0; index < samples; index++) {
    const inside = index >= start && index < start + ride.effortSeconds;
    const wobble = Math.sin(index / 150) * 0.6 + Math.sin(index / 47) * 0.25;
    const power = Math.round((inside ? ride.effortWatts : endurance) + wobble * 6);
    watts.push(Math.max(0, power));
    const speed = Math.max(3, (inside ? 10.4 : 8.3) + wobble);
    travelled += speed;
    speedMps.push(Number(speed.toFixed(2)));
    distanceMeters.push(Math.round(travelled));
    heartRateBpm.push(Math.round((inside ? 168 : 141) + wobble * 3));
    cadenceRpm.push(Math.round((inside ? 94 : 86) + wobble * 4));
    elevationMeters.push(Number((160 + Math.sin(index / 500) * 40).toFixed(1)));
    lapIndex.push(inside ? 1 : index < start ? 0 : 2);
  }
  const activity = activitySchema.parse({
    id: ride.id,
    revision: 1,
    provider: 'igpsport',
    externalId: ride.external,
    sportResolution: 'resolved',
    title: ride.title,
    sport: 'cycling',
    sportSubgroup: 'road',
    localDate: ride.localDate,
    startedAt: ride.startedAt,
    dateSource: 'provider',
    durationSeconds: samples,
    distanceMeters: Math.round(travelled),
    elevationMeters: 310,
    averageHeartRateBpm: 146,
    maxHeartRateBpm: 174,
    averagePowerWatts: Math.round(watts.reduce((sum, value) => sum + value, 0) / samples),
    igpsport: {
      deviceName: 'iGS630',
      fitSport: 'cycling',
      fitSubSport: 'road',
      routeAvailable: false,
    },
  });
  await transaction(async (tx) => {
    // The URL said which database this should be; ask the connection itself before writing.
    await verifyConnectedDatabase(tx, database);
    await recordsRepository.saveMany('activity', [activity], tx);
    await savePowerStream(tx, {
      activityId: ride.id,
      startedAt: ride.startedAt,
      localDate: ride.localDate,
      sampleSeconds: 1,
      watts,
      distanceMeters,
      heartRateBpm,
      cadenceRpm,
      speedMps,
      elevationMeters,
      lapIndex,
    });
  });
  console.log(`Seeded ${ride.title} on ${ride.localDate}`);
}
await closeDatabase();
