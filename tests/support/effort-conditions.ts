import postgres from 'postgres';
import {
  activitySchema,
  emptyRaceReviewFields,
  raceReviewSchema,
  workoutSchema,
} from '@athlete-panel/contracts';
import { isolatedDatabaseUrl } from './test-database';

export const conditionFixture = {
  date: '2025-06-21',
  race: '00000000-0537-4000-8000-000000000001',
  activity: '00000000-0537-4000-8000-000000000002',
  workout: '00000000-0537-4000-8000-000000000003',
  review: '00000000-0537-4000-8000-000000000004',
  partner: '00000000-0537-4000-8000-000000000005',
  unreviewed: '00000000-0537-4000-8000-000000000007',
};
export async function seedConditions() {
  const sql = postgres(isolatedDatabaseUrl('E2E_DATABASE_URL'), { max: 1, onnotice: () => {} });
  const { date, race, activity, workout, review, partner } = conditionFixture;
  const title = 'Riverside 10K';
  try {
    await sql.begin(async (tx) => {
      for (const id of [activity, partner]) {
        const day = id === activity ? date : '2025-06-07';
        const startedAt = day + 'T07:00:00.000Z';
        const durationSeconds = id === activity ? 2880 : 2760;
        const record = activitySchema.parse({
          id,
          title: id === activity ? title : 'Riverside rehearsal',
          startedAt,
          localDate: day,
          externalId: 'synthetic-' + id,
          provider: 'garmin',
          sport: 'running',
          revision: 1,
          dateSource: 'provider',
          durationSeconds,
          elapsedSeconds: durationSeconds,
          distanceMeters: 10000,
          elevationMeters: 31,
          averageHeartRateBpm: 145,
          heartRateZoneSeconds: [0, 125, 1243, 913, 300],
        });
        await tx`insert into activity_records.records(kind,id,revision,data) values('activity',${id},1,${tx.json(record)}) on conflict do nothing`;
        const points = Array.from({ length: durationSeconds + 1 }, (_, s) => {
          const i = Math.floor(s / 60);
          const temp =
            id === activity && (i < 17 || i >= 29)
              ? '<extensions><TrackPointExtension><atemp>' +
                [31, 32, 32, 33, 32, 33, 34][Math.floor(i / 2) % 7] +
                '</atemp></TrackPointExtension></extensions>'
              : '';
          return `<trkpt lat="${45 + (10000 * s) / (durationSeconds * 111195)}" lon="6"><ele>100</ele><time>${new Date(Date.parse(startedAt) + s * 1000).toISOString()}</time>${temp}</trkpt>`;
        });
        const gpx = '<gpx><trk><trkseg>' + points.join('') + '</trkseg></trk></gpx>';
        await tx`insert into activity_records.routes(activity_id,gpx) values(${id},${gpx}) on conflict do nothing`;
      }
      const w = workoutSchema.parse({
        id: workout,
        revision: 1,
        title: 'Road race rehearsal',
        order: 1,
        sport: 'running',
        schedule: { kind: 'independent', date },
        completion: {
          source: 'manual',
          activityId: null,
          status: 'completed',
          performedDate: date,
          durationSeconds: 1200,
          feedback: { limiters: ['heat'] },
        },
      });
      const event = {
        id: race,
        revision: 1,
        title,
        kind: 'race',
        date,
        notes: '',
        raceEdition: { series: 'Riverside', variant: 'Loop', distanceMeters: 10000 },
      };
      const unreviewed = {
        ...event,
        id: conditionFixture.unreviewed,
        title: 'Park circuit',
        date: '2025-05-04',
      };
      await tx`insert into training.records(kind,id,revision,data) values('event',${unreviewed.id},1,${tx.json(unreviewed)}) on conflict do nothing`;
      const result = raceReviewSchema.parse({
        ...emptyRaceReviewFields,
        id: review,
        revision: 1,
        raceDate: date,
        eventId: race,
        planned: null,
        timezone: 'Europe/Paris',
        startedAt: '09:00',
        outcome: 'finished',
        officialSeconds: 2880,
        limiters: ['heat'],
        finishedAt: { dayOffset: 0, time: '09:48' },
        activity: {
          id: activity,
          startedAt: date + 'T07:00:00.000Z',
          durationSeconds: 2880,
          distanceMeters: 10000,
          elevationGainMeters: 31,
          averageHeartRate: 145,
        },
      });
      await tx`insert into training.records(kind,id,revision,data) values('event',${race},1,${tx.json(event)}),('raceReview',${review},1,${tx.json(result)}),('workout',${workout},1,${tx.json(w)}) on conflict do nothing`;
    });
  } finally {
    await sql.end();
  }
}

export async function clearConditions() {
  const sql = postgres(isolatedDatabaseUrl('E2E_DATABASE_URL'), { max: 1, onnotice: () => {} });
  const { race, review, workout, activity, partner } = conditionFixture;
  try {
    await sql.begin(async (tx) => {
      await tx`delete from activity_records.routes where activity_id in (${activity},${partner})`;
      await tx`delete from activity_records.records where (kind='condition' and data#>>'{target,id}' in (${workout},${activity},${partner},${race})) or (kind='activity' and id in (${activity},${partner}))`;
      await tx`delete from training.records where id in (${race},${review},${workout},${conditionFixture.unreviewed})`;
    });
  } finally {
    await sql.end();
  }
}
