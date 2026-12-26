import { activitySchema } from '@athlete-panel/contracts';
import { climb } from '../fixtures/activity-comparisons';
import { saveActivityRoute, savePowerStream } from '../../plugins/activity-records/public/server';
import type { Transaction } from '../../packages/host/src/db';
export async function insertClimb(
  tx: Transaction,
  i: number,
  date: string,
  id: string,
  sport = 'cycling',
) {
  const { option, grid, fixes } = climb(i, date, id);
  const { durationSeconds, distanceMeters, provider } = option;
  const activity = activitySchema.parse({
    id,
    title: ['Saturday hills', 'North ridge ride', 'Mill Road climb'][i],
    startedAt: grid!.startedAt,
    localDate: date,
    externalId: 'private-source-' + id,
    provider,
    sport,
    revision: 1,
    dateSource: 'provider',
    durationSeconds,
    elapsedSeconds: durationSeconds,
    igpsport: {
      deviceName: null,
      fitSport: null,
      fitSubSport: null,
      routeAvailable: true,
      exactSampleGrid: true,
    },
    distanceMeters,
    elevationMeters: 108,
    averageHeartRateBpm: 145,
    averagePowerWatts: 190 + i * 5,
  });
  await tx`insert into activity_records.records(kind,id,revision,data) values('activity',${id},1,${tx.json(activity)})`;
  const { count: _count, ...stream } = grid!;
  await savePowerStream(tx, { ...stream, watts: stream.watts!, activityId: id, localDate: date });
  const gpx =
    '<gpx><trk><trkseg>' +
    fixes
      .map(
        (p) =>
          '<trkpt lat="' +
          p.latitude +
          '" lon="' +
          p.longitude +
          '"><ele>' +
          p.elevationMeters +
          '</ele><time>' +
          new Date(p.time!).toISOString() +
          '</time></trkpt>',
      )
      .join('') +
    '</trkseg></trk></gpx>';
  await saveActivityRoute(tx, id, gpx);
}

import postgres from 'postgres';
import { isolatedDatabaseUrl } from './test-database';
import { addDays } from '../../plugins/training/public/shared';
export async function seedActivityComparisons() {
  const sql = postgres(isolatedDatabaseUrl('E2E_DATABASE_URL'), { max: 1, onnotice: () => {} });
  const today = new Date().toISOString().slice(0, 10);
  try {
    await sql.begin(async (tx) => {
      for (const i of [0, 1]) {
        const id = climb(i).option.id;
        if (!(await tx`select id from activity_records.records where id=${id}`).length)
          await insertClimb(tx, i, addDays(today, i ? -1 : -8), id);
      }
    });
  } finally {
    await sql.end();
  }
}
