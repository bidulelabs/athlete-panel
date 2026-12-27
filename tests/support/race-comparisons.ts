import { randomUUID } from 'node:crypto';
import { expect, type Page } from '@playwright/test';
import postgres from 'postgres';
import { isolatedDatabaseUrl } from './test-database';
import { editionFit } from '../fixtures/race-recording';
import { syntheticDay } from '../fixtures/historical';
import { ownerCommand } from '../e2e/race-helpers';

export async function editions(
  page: Page,
  origin: string,
  title: string,
  ids: string[],
  withClocks = false,
) {
  const sql = postgres(isolatedDatabaseUrl('E2E_DATABASE_URL'), { max: 1, onnotice: () => {} });
  try {
    for (const [i, id] of ids.entries()) {
      const date = i ? '2026-06-13' : '2025-06-14';
      const run = {
        ...syntheticDay(date, 5).activities[0]!,
        id: randomUUID(),
        externalId: randomUUID(),
        title,
        startedAt: date + 'T07:00:00Z',
        durationSeconds: i ? 2860 : 3015,
        distanceMeters: 10000,
        elevationMeters: 300,
      };
      await ownerCommand(page, origin, {
        action: 'event.create',
        values: { id, date, title, kind: 'race' },
      });
      await ownerCommand(page, origin, {
        action: 'event.update',
        id,
        expectedRevision: 1,
        values: { raceEdition: { series: title, variant: 'Summit loop', distanceMeters: 10000 } },
      });
      await sql`insert into activity_records.records(kind,id,revision,data) values('activity',${run.id},1,${sql.json(run)})`;
      const headers = { Origin: origin };
      const candidates = await page.request.post('/api/plugins/race-analysis/match-candidates', {
        headers,
        data: { raceIds: [id] },
      });
      const [m] = await candidates.json();
      const commands = [
        {
          action: 'raceLink.set',
          operation: 'link',
          raceId: id,
          expectedLinkRevision: m.expectedLinkRevision,
          expectedRaceRevision: m.expectedRaceRevision,
          matchDigest: m.matchDigest,
          activityId: run.id,
          expectedActivityRevision: 1,
          route: 'manual',
        },
      ];
      const upload = await page.request.post('/api/plugins/race-analysis/uploads/recording', {
        headers,
        multipart: {
          file: {
            name: 'race.fit',
            mimeType: 'application/octet-stream',
            buffer: Buffer.from(editionFit(date, !!i)),
          },
          metadata: JSON.stringify({ idempotencyKey: randomUUID(), commands }),
        },
      });
      expect(upload.ok(), await upload.text()).toBe(true);
      await ownerCommand(page, origin, {
        action: 'raceReview.create',
        values: {
          eventId: id,
          raceDate: date,
          planned: null,
          outcome: 'finished',
          officialSeconds: i ? 2850 : 3000,
          ...(withClocks && {
            startedAt: '08:00',
            finishedAt: { time: i ? '08:48' : '08:51', dayOffset: 0 },
          }),
        },
      });
    }
  } finally {
    await sql.end();
  }
}
