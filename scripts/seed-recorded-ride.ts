/**
 * Puts one synthetic recorded ride into a local database, so the track charts can be looked at
 * in a browser. Disposable fixtures only: it refuses a database whose name does not end `_test`.
 */
import { randomUUID } from 'node:crypto';
import { activitySchema } from '../packages/contracts/src';
import { closeDatabase, transaction } from '../packages/host/src/db';
import { recordsRepository } from '../plugins/activity-records/repository';
import { saveActivityRoute } from '../plugins/activity-records/imported-activities';
import { savePowerStream } from '../plugins/activity-records/power-repository';

const url = new URL(process.env.DATABASE_URL ?? 'postgres://nowhere/none');
if (!url.pathname.endsWith('_test'))
  throw new Error('Point DATABASE_URL at a disposable database whose name ends in _test.');

const samples = 4200;
const localDate = '2026-12-20';
const startedAt = '2026-12-20T07:00:00.000Z';
const id = randomUUID();

/** A ride over a col: out along a valley, up, over and back down. */
const shape = (index: number) => {
  const through = index / samples;
  const climbing = through > 0.25 && through < 0.6;
  const descending = through >= 0.6 && through < 0.8;
  const grade = climbing ? 0.07 : descending ? -0.06 : 0.005;
  return { grade, climbing, descending };
};

let travelled = 0;
let height = 420;
const watts: number[] = [];
const speedMps: (number | null)[] = [];
const heartRateBpm: (number | null)[] = [];
const cadenceRpm: (number | null)[] = [];
const elevationMeters: (number | null)[] = [];
const distanceMeters: (number | null)[] = [];
const lapIndex: (number | null)[] = [];
const latitudes: number[] = [];
const longitudes: number[] = [];

for (let index = 0; index < samples; index++) {
  const { grade, climbing, descending } = shape(index);
  const wobble = Math.sin(index / 190) * 0.7 + Math.sin(index / 61) * 0.3;
  // A minute and a half at the top of the col, with the head unit stopped too: every series
  // empty at once, which is a pause rather than a sensor failing.
  const stopped = index >= 2520 && index < 2610;
  const speed = Math.max(2, (climbing ? 4.4 : descending ? 13.5 : 8.6) + wobble);
  if (!stopped) travelled += speed;
  if (!stopped) height = Math.max(380, height + speed * grade);
  const power = Math.round((climbing ? 268 : descending ? 95 : 198) + wobble * 22);
  watts.push(stopped ? 0 : Math.max(0, power));
  speedMps.push(stopped ? null : Number(speed.toFixed(2)));
  // Coasting comes in stretches on a descent, not every eleventh second.
  const coasting = descending && Math.sin(index / 110) > 0.2;
  cadenceRpm.push(stopped ? null : coasting ? 0 : Math.round(88 + wobble * 6));
  elevationMeters.push(stopped ? null : Number(height.toFixed(1)));
  distanceMeters.push(Math.round(travelled));
  // The strap loses contact for two and a half minutes on the climb.
  const dropped = index >= 1500 && index < 1650;
  heartRateBpm.push(
    dropped || stopped ? null : Math.round((climbing ? 163 : descending ? 126 : 146) + wobble * 4),
  );
  lapIndex.push(Math.min(3, Math.floor(index / 1050)));
  latitudes.push(45.08 + travelled / 420000);
  longitudes.push(6.17 + Math.sin(index / 300) / 90);
}

const gpx = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<gpx version="1.1" creator="Athlete Panel synthetic fixture"><trk><trkseg>',
  ...latitudes.map((latitude, index) =>
    index % 6
      ? ''
      : `<trkpt lat="${latitude.toFixed(6)}" lon="${longitudes[index]!.toFixed(6)}"><ele>${elevationMeters[index]}</ele></trkpt>`,
  ),
  '</trkseg></trk></gpx>',
]
  .filter(Boolean)
  .join('\n');

const activity = activitySchema.parse({
  id,
  revision: 1,
  provider: 'igpsport',
  externalId: 'synthetic:activity:col-ride',
  sportResolution: 'resolved',
  title: 'Synthetic col ride',
  sport: 'cycling',
  sportSubgroup: 'road',
  localDate,
  startedAt,
  dateSource: 'provider',
  durationSeconds: samples,
  distanceMeters: Math.round(travelled),
  elevationMeters: 760,
  averageHeartRateBpm: 149,
  maxHeartRateBpm: 178,
  averagePowerWatts: 196,
  normalizedPowerWatts: 214,
  intensityFactor: 0.87,
  trainingStressScore: 88,
  igpsport: {
    deviceName: 'iGS630',
    fitSport: 'cycling',
    fitSubSport: 'road',
    routeAvailable: true,
  },
});

/**
 * The same ride as the provider's totals alone, with nothing stored behind it: what an activity
 * imported before the recording existed still looks like, and the state the summary falls back to.
 */
const unrecorded = activitySchema.parse({
  id: randomUUID(),
  revision: 1,
  provider: 'igpsport',
  externalId: 'synthetic:activity:col-ride-totals-only',
  sportResolution: 'resolved',
  title: 'Synthetic ride without a recording',
  sport: 'cycling',
  sportSubgroup: 'road',
  localDate: '2026-12-19',
  startedAt: '2026-12-19T07:00:00.000Z',
  dateSource: 'provider',
  durationSeconds: 3600,
  distanceMeters: 31200,
  elevationMeters: 210,
  averageHeartRateBpm: 138,
  igpsport: {
    deviceName: 'iGS630',
    fitSport: 'cycling',
    fitSubSport: 'road',
    routeAvailable: false,
  },
});

await transaction(async (tx) => {
  await recordsRepository.saveMany('activity', [activity, unrecorded], tx);
  await saveActivityRoute(tx, id, gpx);
  await savePowerStream(tx, {
    activityId: id,
    startedAt,
    localDate,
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
console.log(`Imported ${id} on ${localDate}, and one ride with totals only.`);
await closeDatabase();
