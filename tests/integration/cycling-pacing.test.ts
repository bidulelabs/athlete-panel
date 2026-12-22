import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { activitySchema, cyclingPacingSchema, defaultBikeSetup } from '@athlete-panel/contracts';
import { isolatedDatabaseUrl } from '../support/test-database';
import { closeDatabase, connection, transaction } from '../../packages/host/src/db';
import { migrate } from '../../packages/host/src/migrations';
import { recordsRepository } from '../../plugins/activity-records/repository';
import { saveActivityRoute } from '../../plugins/activity-records/imported-activities';
import { savePowerStream } from '../../plugins/activity-records/power-repository';
import { analysis, upload } from '../../plugins/race-analysis/service';
import { pacing, savePacingSettings } from '../../plugins/race-analysis/pacing-service';
import { courseRace, courseRaceId, profileGpx } from '../fixtures/race-analysis';
import {
  activityIdFor,
  cyclingActivity,
  cyclingRace,
  cyclingRaceId,
  steadyRideStream,
} from '../fixtures/power';

vi.mock('../../plugins/training/public/shared', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../plugins/training/public/shared')>()),
  todayInTimeZone: () => '2026-12-01',
}));

const secondRaceId = '11400000-0000-4000-8000-000000000002';
/** A climb to 1200 m over ten kilometres and the same descent back, then flat ground. */
const coursePoints = [
  [0, 600],
  [10, 600],
  [20, 1200],
  [30, 600],
  [40, 600],
] as const;

beforeAll(async () => {
  await closeDatabase();
  process.env.DATABASE_URL = isolatedDatabaseUrl();
  process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
  await migrate();
});
beforeEach(async () => {
  const sql = connection();
  await sql`truncate race_analysis.pacing,race_analysis.reference_efforts,race_analysis.courses,race_analysis.assets,training.records,activity_records.records,activity_records.routes,activity_records.power_streams,activity_records.power_curves,host.idempotency cascade`;
  for (const race of [cyclingRace(), { ...cyclingRace(), id: secondRaceId }, courseRace()])
    await sql`insert into training.records(kind,id,revision,data) values('event',${race.id},1,${sql.json(race)})`;
});
afterAll(closeDatabase);

const revisionOf = async (raceId = cyclingRaceId) => (await analysis({ raceId })).revision;

async function uploadCourse(raceId = cyclingRaceId) {
  return upload(
    { name: 'gran-fondo.gpx', bytes: Buffer.from(profileGpx(coursePoints)) },
    {
      raceId,
      expectedRevision: await revisionOf(raceId),
      idempotencyKey: randomUUID(),
      purpose: 'course',
    },
  );
}

/**
 * One recorded ride: flat at 200 W with a two-minute block at 400 W, which is the shape the
 * critical-power fit needs. Optionally with a route, which is what lets a plan be replayed.
 */
async function importRide(
  index: number,
  options: {
    localDate?: string;
    seconds?: number;
    gpx?: string | null;
    durationSeconds?: number;
  } = {},
) {
  const { localDate = '2026-11-20', seconds = 1800, gpx = null } = options;
  const durationSeconds = options.durationSeconds ?? seconds;
  const id = activityIdFor(index);
  const activity = activitySchema.parse(
    cyclingActivity({
      id,
      localDate,
      durationSeconds,
      averagePowerWatts: 213,
      normalizedPowerWatts: 230,
    }),
  );
  await transaction(async (tx) => {
    await recordsRepository.save('activity', activity, tx);
    await savePowerStream(tx, {
      ...steadyRideStream({
        activityId: id,
        seconds,
        baseWatts: 200,
        surgeWatts: 400,
        surgeSeconds: 120,
        surgeAtSecond: 300,
        startedAt: `${localDate}T07:00:00.000Z`,
      }),
      localDate,
    });
    if (gpx) await saveActivityRoute(tx, id, gpx);
  });
  return id;
}

const importRides = async (count: number) => {
  for (let index = 0; index < count; index++)
    await importRide(index, { localDate: `2026-11-${String(10 + index).padStart(2, '0')}` });
};

describe('reading a pacing plan', () => {
  it('plans a cycling race in watts from the owner’s own recorded rides', async () => {
    await uploadCourse();
    await importRides(3);
    const value = await pacing({ raceId: cyclingRaceId });
    expect(cyclingPacingSchema.parse(value)).toEqual(value);
    const plan = value.plan!;
    expect(value.reasons).toEqual([]);
    expect(plan.model.criticalPowerWatts).toBeCloseTo(200, 0);
    // 24 kJ is what the fixture's shape implies; the stored table is rounded to a tenth
    // of a watt, which moves the fit by a few joules.
    expect(plan.model.workCapacityJoules).toBeCloseTo(24000, -2);
    expect(plan.meteredRideCount).toBe(3);
    expect(plan.confidence).toBe('low');
    expect(plan.sections.length).toBe(value.plan!.sections.length);
    expect(plan.sections.some((section) => section.kind === 'climb')).toBe(true);
    for (const section of plan.sections)
      expect(section.targetWatts === null).toBe(section.kind === 'descent');
    expect(plan.seconds).toBeGreaterThan(plan.lowSeconds);
    expect(plan.explanations.join(' ')).toContain('planning range');
  });

  it('offers the stated defaults until a setup is saved', async () => {
    await uploadCourse();
    const value = await pacing({ raceId: cyclingRaceId });
    expect(value.setup).toEqual(defaultBikeSetup);
    expect(value.setupSource).toBe('default');
    expect(value.objective).toBe('recommended');
  });

  it('asks for more rides with power instead of planning on a generic table', async () => {
    await uploadCourse();
    await importRides(1);
    const value = await pacing({ raceId: cyclingRaceId });
    expect(value.plan).toBeNull();
    expect(value.reasons.join(' ')).toContain('2 more rides');
  });

  it('asks for a course before it asks for anything else', async () => {
    await importRides(3);
    const value = await pacing({ raceId: cyclingRaceId });
    expect(value.plan).toBeNull();
    expect(value.reasons.join(' ')).toContain('GPX');
  });

  it('refuses a race that is not a cycling race', async () => {
    await expect(pacing({ raceId: courseRaceId })).rejects.toThrow(/Cycling/);
  });

  it('reads only the stored tables, so a plan survives the samples being dropped', async () => {
    await uploadCourse();
    await importRides(3);
    const before = await pacing({ raceId: cyclingRaceId });
    await connection()`delete from activity_records.power_streams`;
    const after = await pacing({ raceId: cyclingRaceId });
    expect(after.plan!.seconds).toBe(before.plan!.seconds);
    expect(after.plan!.model).toEqual(before.plan!.model);
  });

  it('leaves a ride outside the lookback window out of the plan', async () => {
    await uploadCourse();
    await importRides(3);
    await connection()`update activity_records.power_curves set local_date='2024-01-01'`;
    const value = await pacing({ raceId: cyclingRaceId });
    expect(value.plan).toBeNull();
    expect(value.reasons.join(' ')).toContain('more rides');
  });
});

describe('checking a plan against rides already done', () => {
  it('replays the rides that carry both a route and recorded power', async () => {
    await uploadCourse();
    const gpx = profileGpx([
      [0, 500],
      [6, 760],
      [12, 500],
    ]);
    for (let index = 0; index < 3; index++)
      await importRide(index, {
        localDate: `2026-11-${String(10 + index).padStart(2, '0')}`,
        gpx,
        durationSeconds: 2400,
      });
    const value = await pacing({ raceId: cyclingRaceId });
    expect(value.plan!.holdOut.ridesReplayed).toBe(3);
    expect(value.plan!.holdOut.medianErrorShare).toBeGreaterThan(0);
    expect(value.plan!.explanations.join(' ')).toContain('replayed with their route and power');
  });

  it('says plainly when no ride can check the plan at all', async () => {
    await uploadCourse();
    await importRides(3);
    const value = await pacing({ raceId: cyclingRaceId });
    expect(value.plan!.holdOut).toEqual({ ridesReplayed: 0, medianErrorShare: null });
    expect(value.plan!.explanations.join(' ')).toContain('has not been checked');
  });
});

describe('saving the setup', () => {
  const setup = { totalMassKg: 74.5, cdaSquareMeters: 0.28, drivetrainLossPercent: 2 };
  const settingsInput = async (raceId = cyclingRaceId, overrides = {}) => ({
    raceId,
    expectedRevision: await revisionOf(raceId),
    idempotencyKey: randomUUID(),
    setup,
    objective: 'recommended' as const,
    arriveBySeconds: null,
    ...overrides,
  });

  it('stores the setup for this race and reads it back as this race’s own', async () => {
    await uploadCourse();
    await savePacingSettings(await settingsInput());
    const value = await pacing({ raceId: cyclingRaceId });
    expect(value.setup).toEqual(setup);
    expect(value.setupSource).toBe('race');
    expect(value.revision).toBe(2);
  });

  it('offers the setup of the previous race before anything is saved on this one', async () => {
    await uploadCourse();
    await savePacingSettings(await settingsInput());
    await uploadCourse(secondRaceId);
    const value = await pacing({ raceId: secondRaceId });
    expect(value.setup).toEqual(setup);
    expect(value.setupSource).toBe('previous-race');
  });

  it('refuses a draft saved against a revision that has moved on', async () => {
    await uploadCourse();
    const stale = await settingsInput();
    await savePacingSettings(await settingsInput());
    await expect(savePacingSettings(stale)).rejects.toThrow(/changed/);
  });

  it('refuses to save a plan for a race with no course', async () => {
    await expect(savePacingSettings(await settingsInput())).rejects.toThrow(/Upload a course/);
  });

  it('refuses a time to arrive by that is not given', async () => {
    await uploadCourse();
    await expect(
      savePacingSettings(await settingsInput(cyclingRaceId, { objective: 'arrive-by' })),
    ).rejects.toThrow();
  });

  it('keeps an arrive-by time and plans against it', async () => {
    await uploadCourse();
    await importRides(3);
    const reference = (await pacing({ raceId: cyclingRaceId })).plan!.seconds;
    await savePacingSettings(
      await settingsInput(cyclingRaceId, {
        objective: 'arrive-by',
        arriveBySeconds: Math.round(reference * 0.92),
      }),
    );
    const value = await pacing({ raceId: cyclingRaceId });
    expect(value.objective).toBe('arrive-by');
    expect(value.plan!.seconds).toBeLessThan(reference);
  });
});
