import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  activitySchema,
  cyclingPacingSchema,
  defaultBikeSetup,
  emptyRaceReviewFields,
  profileSchema,
  racePlanSchema,
  racePowerReviewSchema,
  raceReviewSchema,
} from '@athlete-panel/contracts';
import { isolatedDatabaseUrl } from '../support/test-database';
import { seedProviders } from '../support/providers';
import { closeDatabase, connection, transaction } from '../../packages/host/src/db';
import { migrate } from '../../packages/host/src/migrations';
import { setPluginActivation, readRuntimePluginEnabled } from '../../packages/host/src/plugins';
import { recordsRepository } from '../../plugins/activity-records/repository';
import { athleteRepository } from '../../plugins/athlete/repository';
import { saveActivityRoute } from '../../plugins/activity-records/imported-activities';
import { powerCurveModelVersion } from '../../plugins/activity-records/power-curve';
import { savePowerStream } from '../../plugins/activity-records/power-repository';
import { saveRide } from '../../plugins/activity-records/trainer';
import { analysis, settings, upload } from '../../plugins/race-analysis/service';
import {
  pacing,
  saveRaceWeather,
  savePacingSettings,
  weatherOverview,
} from '../../plugins/race-analysis/pacing-service';
import { powerReview } from '../../plugins/race-analysis/power-review-service';
import { importRideFile } from '../../plugins/igpsport/import';
import { startReview } from '../../plugins/race-analysis/service';
import { readReviewPacing } from '../../plugins/race-analysis/review-pacing-repository';
import { raceReviewOf } from '../../plugins/training/public/server';
import { courseRace, courseRaceId, profileGpx } from '../fixtures/race-analysis';
import { rideFit } from '../fixtures/igpsport';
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
/**
 * A cycling race already ridden. Starting a review needs a race on its day or after, and the
 * engine reads the real clock for that, so the freeze cases use a race in the past rather
 * than the fixture's 2027 one.
 */
const pastRaceId = '11400000-0000-4000-8000-000000000003';
const pastRaceDate = '2026-11-28';
/** A climb to 1200 m over ten kilometres and the same descent back, then flat ground. */
const coursePoints = [
  [0, 600],
  [10, 600],
  [20, 1200],
  [30, 600],
  [40, 600],
] as const;

let trainerEnabled = false;
let igpsportEnabled = false;
beforeAll(async () => {
  await closeDatabase();
  process.env.DATABASE_URL = isolatedDatabaseUrl();
  process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
  await migrate();
  trainerEnabled = await readRuntimePluginEnabled('trainer-control');
  await setPluginActivation({ id: 'trainer-control', enabled: true });
  // The iGPSPORT import is a managed plugin and off in this composition, so its schema is
  // seeded here rather than inherited from whichever suite happened to run first against the
  // shared database — which is why the end-to-end case below passed locally and not in CI.
  igpsportEnabled = await readRuntimePluginEnabled('igpsport');
  await seedProviders('igpsport');
});
beforeEach(async () => {
  const sql = connection();
  await sql`truncate race_analysis.pacing,race_analysis.race_weather,race_analysis.review_pacing,race_analysis.reference_efforts,race_analysis.courses,race_analysis.assets,training.records,activity_records.records,activity_records.routes,activity_records.power_streams,activity_records.power_curves,activity_records.trainer_rides,athlete.records,igpsport.rides,host.idempotency cascade`;
  for (const race of [
    cyclingRace(),
    { ...cyclingRace(), id: secondRaceId },
    { ...cyclingRace(), id: pastRaceId, date: pastRaceDate },
    courseRace(),
  ])
    await sql`insert into training.records(kind,id,revision,data) values('event',${race.id},1,${sql.json(race)})`;
});
afterAll(async () => {
  await setPluginActivation({ id: 'trainer-control', enabled: trainerEnabled });
  if (!igpsportEnabled)
    await connection()`update host.plugin_activation set enabled=false,target=false where id='igpsport'`;
  await closeDatabase();
});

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
    averagePowerWatts?: number | null;
    normalizedPowerWatts?: number | null;
    /** The power held throughout, and the surge on top of it. A surge of no seconds is a
     *  ride with nothing ridden to the limit, which is what the fit must refuse. */
    baseWatts?: number;
    surgeSeconds?: number;
  } = {},
) {
  const {
    localDate = '2026-11-20',
    seconds = 1800,
    gpx = null,
    averagePowerWatts = 213,
    normalizedPowerWatts = 230,
    baseWatts = 200,
    surgeSeconds = 120,
  } = options;
  const durationSeconds = options.durationSeconds ?? seconds;
  const id = activityIdFor(index);
  const activity = activitySchema.parse(
    cyclingActivity({ id, localDate, durationSeconds, averagePowerWatts, normalizedPowerWatts }),
  );
  await transaction(async (tx) => {
    await recordsRepository.save('activity', activity, tx);
    await savePowerStream(tx, {
      ...steadyRideStream({
        activityId: id,
        seconds,
        baseWatts,
        surgeWatts: 400,
        surgeSeconds,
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
    // Only a coasted section carries no target, and only a descent is ever coasted. The two
    // are no longer the same thing: a descent gentle enough to be worth pedalling keeps a
    // target like a rolling flat, which is what removed the step at the −2% threshold.
    for (const section of plan.sections)
      if (section.targetWatts === null) expect(section.kind).toBe('descent');
    expect(plan.sections.some((section) => section.kind === 'descent')).toBe(true);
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

  it('leaves a deleted ride out of the curve it reads', async () => {
    await uploadCourse();
    await importRides(3);
    expect((await pacing({ raceId: cyclingRaceId })).plan!.meteredRideCount).toBe(3);
    await connection()`update activity_records.records set deleted=true where id=${activityIdFor(0)}`;
    const value = await pacing({ raceId: cyclingRaceId });
    expect(value.plan).toBeNull();
    expect(value.reasons.join(' ')).toContain('more ride');
  });

  it('leaves a table derived by an older model out of the curve it reads', async () => {
    await uploadCourse();
    await importRides(3);
    await connection()`update activity_records.power_curves set model_version=${powerCurveModelVersion - 1}
      where activity_id=${activityIdFor(0)}`;
    const value = await pacing({ raceId: cyclingRaceId });
    // A version bump hides the old tables rather than mixing two definitions of one number.
    expect(value.plan).toBeNull();
    expect(value.reasons.join(' ')).toContain('more ride');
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

  it('replays the watts delivered, so a normalized power far above them changes nothing', async () => {
    // Normalized power measures physiological effort and sits above the watts actually
    // delivered on a variable ride. Preferring it fed the speed solve a power that was never
    // at the wheel, so every such ride read as slower than the physics and widened future
    // plans on that false error. The existing fixture puts the two only 8% apart, which left
    // the choice invisible; here they are 110 W apart and the hold-out must not notice.
    const gpx = profileGpx([
      [0, 500],
      [6, 760],
      [12, 500],
    ]);
    const replayWith = async (normalizedPowerWatts: number | null) => {
      await connection()`truncate activity_records.records,activity_records.routes,
        activity_records.power_streams,activity_records.power_curves cascade`;
      for (let index = 0; index < 3; index++)
        await importRide(index, {
          localDate: `2026-11-${String(10 + index).padStart(2, '0')}`,
          gpx,
          durationSeconds: 2400,
          averagePowerWatts: 150,
          normalizedPowerWatts,
        });
      return (await pacing({ raceId: cyclingRaceId })).plan!.holdOut;
    };
    await uploadCourse();
    const far = await replayWith(260);
    const absent = await replayWith(null);
    expect(far.ridesReplayed).toBe(3);
    expect(far).toEqual(absent);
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

/** A forecast as a browser would bring it back: hour by hour, in UTC, for one point. */
const forecastHours = (
  from: string,
  count: number,
  overrides: { windFromDegrees?: number; windSpeedKmh?: number; temperatureCelsius?: number } = {},
) =>
  Array.from({ length: count }, (_, index) => ({
    at: new Date(Date.parse(from) + index * 3600_000).toISOString(),
    temperatureCelsius: overrides.temperatureCelsius ?? 22,
    windSpeedKmh: overrides.windSpeedKmh ?? 25,
    windFromDegrees: overrides.windFromDegrees ?? 45,
    rainProbabilityPercent: 20,
  }));

const saveStartTime = async (startTime: string, raceId = cyclingRaceId) => {
  const sql = connection();
  const plan = racePlanSchema.parse({
    id: randomUUID(),
    revision: 1,
    eventId: raceId,
    target: 'finish',
    briefing: 'Synthetic plan, written only to give the race a start time.',
    pacing: [],
    startTime,
    writtenFor: { courseId: null, target: 'finish' },
  });
  await sql`insert into training.records(kind,id,revision,data)
    values('racePlan',${plan.id},1,${sql.json(plan)})`;
};

const readForecast = async (
  hours: ReturnType<typeof forecastHours>,
  // The staleness of a reading is measured against the real clock, so a fresh reading is
  // one read now, not one dated in the test's synthetic year.
  readAt = new Date().toISOString(),
) => {
  const value = await pacing({ raceId: cyclingRaceId });
  await saveRaceWeather({
    raceId: cyclingRaceId,
    expectedRevision: value.revision,
    idempotencyKey: randomUUID(),
    reading: {
      provider: 'open-meteo',
      readAt,
      latitude: value.forecastPoint!.latitude,
      longitude: value.forecastPoint!.longitude,
      hours,
    },
  });
  return pacing({ raceId: cyclingRaceId });
};

describe('the weather forecast of a pacing plan', () => {
  it('leaves the course and the plan on one revision, so a reading hides nothing', async () => {
    await uploadCourse();
    await importRides(3);
    await saveStartTime('07:00');
    const before = (await analysis({ raceId: cyclingRaceId })).revision;
    const value = await readForecast(forecastHours('2027-07-11T04:00:00.000Z', 24));
    expect(value.weather).not.toBeNull();
    expect(value.revision).toBeGreaterThan(before);
    // The Pacing tab reads one revision off the course analysis and one off the plan, and
    // calls the course replaced when they differ. Storing a forecast bumps the revision the
    // two share, so a reading that reloaded only the plan made the tab hide the plan and the
    // forecast it had just read, and refuse to save, until a manual reload.
    const course = await analysis({ raceId: cyclingRaceId });
    expect(course.revision).toBe(value.revision);
  });

  it('carries no forecast until a browser reads one', async () => {
    await uploadCourse();
    await importRides(3);
    const value = await pacing({ raceId: cyclingRaceId });
    expect(value.weather).toBeNull();
    expect(value.forecastPoint).not.toBeNull();
    expect(value.forecastPoint!.latitude).toBe(Number(value.forecastPoint!.latitude.toFixed(2)));
  });

  it('refuses a forecast for a race with no course', async () => {
    await importRides(3);
    await expect(
      saveRaceWeather({
        raceId: cyclingRaceId,
        expectedRevision: await revisionOf(),
        idempotencyKey: randomUUID(),
        reading: {
          provider: 'open-meteo',
          readAt: '2026-12-01T06:00:00.000Z',
          latitude: 45.2,
          longitude: 6.1,
          hours: forecastHours('2026-12-01T06:00:00.000Z', 6),
        },
      }),
    ).rejects.toThrow(/Upload a course/);
  });

  it('says why a stored forecast is not applied when the race has no start time', async () => {
    await uploadCourse();
    await importRides(3);
    const value = await readForecast(forecastHours('2027-07-11T04:00:00.000Z', 24));
    expect(value.weather).toBeNull();
    // Stored and not applied is a state the owner must be able to act on: before this the
    // read succeeded, the page reloaded, and nothing on it had changed or said why.
    expect(value.forecastReasons.join(' ')).toContain('no start time');
    expect(value.reasons.join(' ')).toContain('no start time');
    const overview = await weatherOverview({ raceId: cyclingRaceId });
    expect(overview.summary).toBeNull();
    expect(overview.reasons.join(' ')).toContain('no start time');
    // And it no longer tells them to read a forecast they have already read.
    expect(overview.reasons.join(' ')).not.toContain('No forecast is applied to this course yet');
  });

  it('says why a stored forecast is not applied when it covers none of the race hours', async () => {
    await uploadCourse();
    await importRides(3);
    await saveStartTime('07:00');
    // Twenty-four hours a full week before the race: a real reading, reaching nothing of it.
    const value = await readForecast(forecastHours('2027-07-04T04:00:00.000Z', 24));
    expect(value.weather).toBeNull();
    expect(value.forecastReasons.join(' ')).toContain('covers none of the hours');
    const overview = await weatherOverview({ raceId: cyclingRaceId });
    expect(overview.reasons.join(' ')).toContain('covers none of the hours');
  });

  it('states each section’s hour, its wind and the finish with and without the forecast', async () => {
    await uploadCourse();
    await importRides(3);
    await saveStartTime('07:00');
    const value = await readForecast(forecastHours('2027-07-11T04:00:00.000Z', 24));
    expect(cyclingPacingSchema.parse(value)).toEqual(value);
    const weather = value.weather!;
    expect(weather.reading.provider).toBe('open-meteo');
    expect(weather.sections.length).toBeGreaterThan(0);
    expect(weather.secondsWithoutWeather).toBeGreaterThan(0);
    expect(weather.secondsWithWeather).not.toBe(0);
    for (const section of weather.sections) {
      expect(section.airDensityKgPerM3).toBeGreaterThan(0.9);
      expect(Math.abs(section.headwindKmh)).toBeLessThanOrEqual(25.1);
    }
    expect(weather.explanations.join(' ')).toContain('Open-Meteo');
    expect(weather.explanations.join(' ')).toContain('product assumption');
    expect(weather.fluidMillilitresPerHour).toBeGreaterThan(500);
  });

  /**
   * With a forecast the plan on screen is solved at the forecast temperature for each
   * section's own altitude, so the plan must not go on saying weather is not applied.
   */
  it('says the plan used the forecast air density, not the course average', async () => {
    await uploadCourse();
    await importRides(3);
    await saveStartTime('07:00');
    const plain = (await pacing({ raceId: cyclingRaceId })).plan!;
    expect(plain.explanations.join(' ')).toContain('Weather is not applied');
    await readForecast(forecastHours('2027-07-11T05:00:00.000Z', 8));
    const withForecast = (await pacing({ raceId: cyclingRaceId })).plan!;
    const said = withForecast.explanations.join(' ');
    expect(said).not.toContain('Weather is not applied');
    expect(said).toContain("forecast temperature at each section's own altitude");
    expect(said).toContain('kg/m³');
  });

  it('names the sections past the forecast rather than implying it covers them all', async () => {
    await uploadCourse();
    await importRides(3);
    await saveStartTime('07:00');
    // The forecast starts hours after the gun, so the opening sections fall outside it and
    // the later ones inside: real partial coverage, which is what a long race meets.
    const value = await readForecast(forecastHours('2027-07-11T10:00:00.000Z', 6));
    const weather = value.weather!;
    expect(weather.sections.length).toBeLessThan(value.plan!.sections.length);
    const density = value.plan!.explanations.find((line) => line.startsWith('Air density'))!;
    expect(density).toContain(`${weather.sections.length} of ${value.plan!.sections.length}`);
    expect(density).toContain('keep the');
    expect(density).toContain('course average at 15 °C');
  });

  it('marks a forecast read more than half a day ago as stale', async () => {
    await uploadCourse();
    await importRides(3);
    await saveStartTime('07:00');
    const fresh = await readForecast(forecastHours('2027-07-11T04:00:00.000Z', 24));
    expect(fresh.weather!.stale).toBe(false);
    const stale = await readForecast(
      forecastHours('2027-07-11T04:00:00.000Z', 24),
      new Date(Date.now() - 20 * 3600_000).toISOString(),
    );
    expect(stale.weather!.stale).toBe(true);
    expect(stale.weather!.explanations[0]).toContain('Read it again');
  });

  /**
   * After the gun there is nothing to act on: a fresher forecast would replace the very
   * reading these targets were solved with, so the plan stops asking for one. The case
   * lives here rather than beside the other forecast cases because only this file carries
   * a race already in the past.
   */
  it('stops asking for a fresher forecast once the race has been ridden', async () => {
    await uploadCourse(pastRaceId);
    await importRides(3);
    await saveStartTime('07:00', pastRaceId);
    await readForecastFor(
      pastRaceId,
      forecastHours(`${pastRaceDate}T06:00:00.000Z`, 10),
      `${pastRaceDate}T04:00:00.000Z`,
    );
    const ridden = await pacingFor(pastRaceId);
    expect(ridden.weather!.stale).toBe(true);
    expect(ridden.weather!.prediction).toBe(true);
    expect(ridden.weather!.explanations.join(' ')).not.toContain('Read it again');
    expect(ridden.weather!.explanations.join(' ')).toContain('Open-Meteo');
  });

  it('counts only a forecast read before the start as a prediction of this race', async () => {
    await uploadCourse();
    await importRides(3);
    await saveStartTime('07:00');
    const before = await readForecast(forecastHours('2027-07-11T04:00:00.000Z', 24));
    expect(before.weather!.prediction).toBe(true);
    expect(before.weather!.explanations.join(' ')).not.toContain('already met');
    // Read on the road, two hours after the gun: the same figures, but nothing was foreseen.
    const after = await readForecast(
      forecastHours('2027-07-11T04:00:00.000Z', 24),
      '2027-07-11T07:30:00.000Z',
    );
    expect(after.weather!.prediction).toBe(false);
    expect(after.weather!.explanations[0]).toContain('not a prediction');
    expect(after.weather!.sections.length).toBeGreaterThan(0);
  });

  it('shows the Overview the very forecast the Pacing tab shows', async () => {
    await uploadCourse();
    await importRides(3);
    await saveStartTime('07:00');
    const paced = await readForecast(forecastHours('2027-07-11T04:00:00.000Z', 24));
    const overview = await weatherOverview({ raceId: cyclingRaceId });
    const summary = overview.summary!;
    expect(summary.readAt).toBe(paced.weather!.reading.readAt);
    expect(summary.provider).toBe(paced.weather!.reading.provider);
    expect(summary.stale).toBe(paced.weather!.stale);
    expect(summary.prediction).toBe(paced.weather!.prediction);
    expect(summary.sectionsCovered).toBe(paced.weather!.sections.length);
    expect(summary.sectionCount).toBe(paced.plan!.sections.length);
    expect(summary.secondsWithWeather).toBe(paced.weather!.secondsWithWeather);
    expect(summary.secondsWithoutWeather).toBe(paced.weather!.secondsWithoutWeather);
    // Nothing of where the course runs: the point stays beside the Pacing tab's own notice.
    expect(JSON.stringify(summary)).not.toContain('latitude');
    expect(JSON.stringify(summary)).not.toContain(String(paced.forecastPoint!.latitude));
  });

  it('tells a race with no forecast read where to read one', async () => {
    await uploadCourse();
    await importRides(3);
    const overview = await weatherOverview({ raceId: cyclingRaceId });
    expect(overview.summary).toBeNull();
    expect(overview.reasons.join(' ')).toContain('Pacing tab');
    const trail = await weatherOverview({ raceId: courseRaceId });
    expect(trail.summary).toBeNull();
    expect(trail.reasons).toEqual([]);
  });

  it('keeps the warning when the course is replaced, where a plan still exists', async () => {
    await uploadCourse();
    await importRides(3);
    await saveStartTime('07:00');
    const read = await readForecast(forecastHours('2027-07-11T04:00:00.000Z', 24));
    expect(read.weather).not.toBeNull();
    // A different place entirely: the stored reading can no longer describe this course.
    await upload(
      {
        name: 'elsewhere.gpx',
        bytes: Buffer.from(
          profileGpx(coursePoints, { startLatitude: 51.5, startLongitude: -0.12 }),
        ),
      },
      {
        raceId: cyclingRaceId,
        expectedRevision: await revisionOf(),
        idempotencyKey: randomUUID(),
        purpose: 'course',
      },
    );
    const value = await pacing({ raceId: cyclingRaceId });
    expect(value.plan).not.toBeNull();
    expect(value.weather).toBeNull();
    // The plan exists, so the Pacing tab shows it rather than an empty state. The warning has
    // to travel with it, or a still-air plan reads as the forecast one.
    expect(value.forecastReasons.join(' ')).toContain('read for another place');
  });

  it('plans a stalled descent at the floor speed rather than reporting zero', async () => {
    await uploadCourse();
    await importRides(3);
    await saveStartTime('07:00');
    // A gale straight into the descent: coasting, the wind takes more than gravity gives.
    const value = await readForecast(
      forecastHours('2027-07-11T04:00:00.000Z', 24, { windFromDegrees: 45, windSpeedKmh: 90 }),
    );
    // Whatever it does to the plan, every section is a speed the schema and a rider accept.
    expect(cyclingPacingSchema.parse(value)).toEqual(value);
    for (const section of value.plan!.sections) expect(section.speedKmh).toBeGreaterThan(0);
    // And reading it back succeeds, which is what a zero used to break for good.
    const again = await pacing({ raceId: cyclingRaceId });
    expect(again.plan).not.toBeNull();
  });

  it('plans a headwind slower than the same course in still air', async () => {
    await uploadCourse();
    await importRides(3);
    await saveStartTime('07:00');
    const value = await readForecast(
      // The course runs north-east, so a wind from the north-east is a headwind on the way out.
      forecastHours('2027-07-11T04:00:00.000Z', 24, { windFromDegrees: 45, windSpeedKmh: 35 }),
    );
    const weather = value.weather!;
    const headwinds = weather.sections.filter((section) => section.headwindKmh > 5);
    expect(headwinds.length).toBeGreaterThan(0);
    expect(weather.secondsWithWeather).toBeGreaterThan(weather.secondsWithoutWeather);
    expect(value.plan!.seconds).toBe(weather.secondsWithWeather);
  });
});

/** A race review attached to one recording, as starting a review writes it. */
const saveReview = async (
  activityId: string | null,
  raceId = cyclingRaceId,
  raceDate = '2027-07-11',
) => {
  const sql = connection();
  const review = raceReviewSchema.parse({
    ...emptyRaceReviewFields,
    id: randomUUID(),
    revision: 1,
    eventId: raceId,
    raceDate,
    timezone: 'Europe/Paris',
    planned: null,
    activity: activityId && {
      id: activityId,
      startedAt: `${raceDate}T05:00:00.000Z`,
      durationSeconds: 4000,
      distanceMeters: 40000,
      elevationGainMeters: 1200,
      averageHeartRate: 150,
    },
  });
  await sql`insert into training.records(kind,id,revision,data)
    values('raceReview',${review.id},1,${sql.json(review)})`;
  return review.id;
};

const pacingFor = (raceId: string) => pacing({ raceId });
const frozenFor = (raceId: string, reviewId: string) =>
  transaction((tx) => readReviewPacing(raceId, reviewId, tx));
/** The review in force on a race, read the way the comparison reads it. */
const reviewIdFor = async (raceId: string) =>
  (await transaction((tx) => raceReviewOf(raceId, tx)))!.id;

/**
 * The race plan `saveStartTime` writes, frozen as the Review tab freezes it. A race with a
 * saved plan must start its review from that plan, so a case that needs a start time needs
 * this too.
 */
const frozenRacePlan = () => ({
  frozenAt: new Date().toISOString(),
  planRevision: 1,
  courseId: null,
  startTime: '07:00',
  finishCutoff: null,
  effortPercent: 0,
  weatherPercent: 0,
  estimate: null,
  finish: null,
  stations: [],
  fueling: [],
});

/** Starting a review the way the Review tab does, which is what freezes the pacing plan. */
const startReviewFor = async (
  raceId: string,
  activityId: string,
  planned: ReturnType<typeof frozenRacePlan> | null = null,
  /** Omitted the way a client may omit it: Training then generates the review's id. */
  reviewId: string | undefined = randomUUID(),
) =>
  startReview({
    expectedRevision: await revisionOf(raceId),
    idempotencyKey: randomUUID(),
    command: {
      action: 'raceReview.create',
      values: {
        ...(reviewId === undefined ? {} : { id: reviewId }),
        eventId: raceId,
        raceDate: pastRaceDate,
        planned,
        activity: {
          id: activityId,
          startedAt: `${pastRaceDate}T05:00:00.000Z`,
          durationSeconds: 4000,
          distanceMeters: 40000,
          elevationGainMeters: 1200,
          averageHeartRate: 150,
        },
      },
    },
  });

/** A forecast a browser brought back for any race, not only the fixture's own. */
const readForecastFor = async (
  raceId: string,
  hours: ReturnType<typeof forecastHours>,
  readAt = new Date().toISOString(),
) => {
  const value = await pacing({ raceId });
  await saveRaceWeather({
    raceId,
    expectedRevision: value.revision,
    idempotencyKey: randomUUID(),
    reading: {
      provider: 'open-meteo',
      readAt,
      latitude: value.forecastPoint!.latitude,
      longitude: value.forecastPoint!.longitude,
      hours,
    },
  });
};

/** One recording over the whole 40 km course at a steady power, with its distance. */
async function importRaceRide(
  index: number,
  watts: number,
  options: {
    seconds?: number;
    localDate?: string;
    /** Seconds the power meter read nothing for, and seconds genuinely ridden at zero. */
    unrecordedFromSecond?: number | null;
    unrecordedSeconds?: number;
    coastedFromSecond?: number | null;
    coastedSeconds?: number;
  } = {},
) {
  const seconds = options.seconds ?? 4000;
  const localDate = options.localDate ?? '2027-07-11';
  const id = activityIdFor(index);
  const activity = activitySchema.parse(
    cyclingActivity({
      id,
      localDate,
      durationSeconds: seconds,
      averagePowerWatts: watts,
      normalizedPowerWatts: watts,
    }),
  );
  await transaction(async (tx) => {
    await recordsRepository.save('activity', activity, tx);
    await savePowerStream(tx, {
      ...steadyRideStream({
        activityId: id,
        seconds,
        baseWatts: watts,
        startedAt: `${localDate}T05:00:00.000Z`,
        unrecordedFromSecond: options.unrecordedFromSecond ?? null,
        unrecordedSeconds: options.unrecordedSeconds ?? 0,
        coastedFromSecond: options.coastedFromSecond ?? null,
        coastedSeconds: options.coastedSeconds ?? 0,
      }),
      localDate,
    });
  });
  return id;
}

describe('the power axis of a race review', () => {
  it('refuses a race that is not a cycling race', async () => {
    await expect(powerReview({ raceId: courseRaceId })).rejects.toThrow(/cycling race/);
  });

  it('asks for a review with a linked ride before it compares anything', async () => {
    await uploadCourse();
    await importRides(3);
    const value = await powerReview({ raceId: cyclingRaceId });
    expect(racePowerReviewSchema.parse(value)).toEqual(value);
    expect(value.activity).toBeNull();
    expect(value.sectionsAligned).toBe(0);
    expect(value.reasons.join(' ')).toContain('Start the race review');
  });

  it('says plainly when the linked ride carries no recorded power', async () => {
    await uploadCourse();
    await importRides(3);
    const sql = connection();
    const bare = activityIdFor(50);
    await transaction(async (tx) => {
      await recordsRepository.save(
        'activity',
        activitySchema.parse(
          cyclingActivity({ id: bare, localDate: '2027-07-11', durationSeconds: 4000 }),
        ),
        tx,
      );
    });
    await saveReview(bare);
    const value = await powerReview({ raceId: cyclingRaceId });
    expect(value.activity!.id).toBe(bare);
    expect(value.reasons.join(' ')).toContain('no recorded power');
    expect(sql).toBeTruthy();
  });

  it('reads the power held on each section against the plan', async () => {
    await uploadCourse();
    await importRides(3);
    const ridden = await importRaceRide(40, 240);
    await saveReview(ridden);
    const value = await powerReview({ raceId: cyclingRaceId });
    expect(racePowerReviewSchema.parse(value)).toEqual(value);
    expect(value.reasons).toEqual([]);
    expect(value.sectionsAligned).toBeGreaterThan(0);
    expect(value.heldAverageWatts).toBeCloseTo(240, 0);
    expect(value.plannedAverageWatts).toBeGreaterThan(0);
    expect(value.model).not.toBeNull();
    for (const section of value.sections)
      if (section.heldWatts !== null) expect(section.heldWatts).toBeCloseTo(240, 0);
    expect(value.explanations.join(' ')).toContain('by distance along the course');
  });

  it('marks a ride well above the plan as over-ridden and spends the reserve', async () => {
    await uploadCourse();
    await importRides(3);
    const ridden = await importRaceRide(41, 430);
    await saveReview(ridden);
    const value = await powerReview({ raceId: cyclingRaceId });
    const withTarget = value.sections.filter((section) => section.plannedWatts !== null);
    expect(withTarget.some((section) => section.verdict === 'over')).toBe(true);
    expect(value.heldLowestWorkCapacityJoules).toBeLessThan(value.plannedLowestWorkCapacityJoules!);
    expect(value.heldLowestAtSectionId).not.toBeNull();
  });

  it('leaves the sections a recording never reached blank rather than at zero', async () => {
    await uploadCourse();
    await importRides(3);
    const ridden = await importRaceRide(42, 240, { seconds: 1200 });
    await saveReview(ridden);
    const value = await powerReview({ raceId: cyclingRaceId });
    expect(value.sectionsAligned).toBeGreaterThan(0);
    expect(value.sectionsAligned).toBeLessThan(value.sections.length);
    expect(value.sections.at(-1)!.heldWatts).toBeNull();
    expect(value.explanations.join(' ')).toContain('stops at the first section');
  });

  it('tells a stretch the power meter missed from one genuinely ridden at zero', async () => {
    await uploadCourse();
    await importRides(3);
    // One whole section of the course, taken from the plan itself. The recording runs at ten
    // metres a second, so a metre of course is a tenth of a second of recording.
    const second = (await pacingFor(cyclingRaceId)).plan!.sections[1]!;
    const window = {
      fromSecond: Math.round(second.fromMeters / 10),
      seconds: Math.round((second.toMeters - second.fromMeters) / 10),
    };
    // The same ride twice over that stretch: once with no reading at all, once ridden at a
    // measured zero. Stored, both carry zero watts — that is what the power curve wants —
    // and only the recorded flag beside them tells the review which is which.
    const missed = await importRaceRide(60, 240, {
      unrecordedFromSecond: window.fromSecond,
      unrecordedSeconds: window.seconds,
    });
    await saveReview(missed);
    const withGap = await powerReview({ raceId: cyclingRaceId });
    const coastedRide = await importRaceRide(61, 240, {
      coastedFromSecond: window.fromSecond,
      coastedSeconds: window.seconds,
    });
    await connection()`delete from training.records where kind='raceReview'`;
    await saveReview(coastedRide);
    const withZeros = await powerReview({ raceId: cyclingRaceId });
    const sectionOf = (value: typeof withGap) =>
      value.sections.find((section) => section.sectionId === second.id)!;
    expect(sectionOf(withGap).heldWatts).toBeNull();
    expect(sectionOf(withGap).verdict).toBe('unmeasured');
    expect(sectionOf(withZeros).heldWatts).toBeCloseTo(0, 0);
    expect(sectionOf(withZeros).verdict).not.toBe('unmeasured');
    expect(withZeros.sectionsAligned).toBeGreaterThan(withGap.sectionsAligned);
    // A gap recovers no reserve, because the replay refuses to ride through it at all.
    expect(withGap.explanations.join(' ')).toContain('stops at the first section');
    expect(withZeros.explanations.join(' ')).not.toContain('stops at the first section');
  });

  it('reports no held reserve when the first section carries no power at all', async () => {
    await uploadCourse();
    await importRides(3);
    // Nothing recorded over the whole opening section, everything after it: the replay stops
    // before its first sample, so there is no reserve to report. Saying it never went below
    // full would be the most flattering answer possible, from no evidence whatever.
    const opening = (await pacingFor(cyclingRaceId)).plan!.sections[0]!;
    const ridden = await importRaceRide(62, 300, {
      unrecordedFromSecond: 0,
      unrecordedSeconds: Math.round(opening.toMeters / 10),
    });
    await saveReview(ridden);
    const value = await powerReview({ raceId: cyclingRaceId });
    expect(racePowerReviewSchema.parse(value)).toEqual(value);
    expect(value.sections[0]!.heldWatts).toBeNull();
    expect(value.sections.some((section) => section.heldWatts !== null)).toBe(true);
    expect(value.heldLowestWorkCapacityJoules).toBeNull();
    expect(value.heldLowestAtSectionId).toBeNull();
  });

  it('compares against the very plan the Pacing tab shows, forecast included', async () => {
    await uploadCourse();
    await importRides(3);
    await saveStartTime('07:00');
    const ridden = await importRaceRide(44, 240);
    await saveReview(ridden);
    const plain = await powerReview({ raceId: cyclingRaceId });
    const withForecast = await readForecast(
      forecastHours('2027-07-11T04:00:00.000Z', 24, { windFromDegrees: 45, windSpeedKmh: 35 }),
    );
    expect(withForecast.weather).not.toBeNull();
    const after = await powerReview({ raceId: cyclingRaceId });
    expect(after.plannedSeconds).toBe(withForecast.plan!.seconds);
    expect(after.plannedAverageWatts).toBe(withForecast.plan!.averageWatts);
    expect(after.plannedSeconds).not.toBe(plain.plannedSeconds);
    expect(after.explanations.join(' ')).toContain('carries the forecast read for this race');
  });

  it('keeps the comparison the review froze when the pacing plan is edited afterwards', async () => {
    // The owner's reproduction: with the same ride, change the objective after starting the
    // review and the verdicts moved, because the comparison read the plan saved now.
    await uploadCourse(pastRaceId);
    await importRides(3);
    const ridden = await importRaceRide(45, 240, { localDate: pastRaceDate });
    const planned = await pacingFor(pastRaceId);
    const reviewId = randomUUID();
    await startReviewFor(pastRaceId, ridden, null, reviewId);
    expect(await frozenFor(pastRaceId, reviewId)).not.toBeNull();
    const before = await powerReview({ raceId: pastRaceId });
    expect(before.comparedAgainst).toBe('frozen');
    expect(before.withoutSnapshot).toBe(false);
    expect(before.planChangedSinceFreeze).toBe(false);
    expect(before.plannedAverageWatts).toBe(planned.plan!.averageWatts);

    await savePacingSettings({
      raceId: pastRaceId,
      expectedRevision: await revisionOf(pastRaceId),
      idempotencyKey: randomUUID(),
      setup: defaultBikeSetup,
      objective: 'fastest',
      arriveBySeconds: null,
    });
    const now = await pacingFor(pastRaceId);
    expect(now.plan!.averageWatts).not.toBe(planned.plan!.averageWatts);

    // The record does not move with the setting.
    const after = await powerReview({ raceId: pastRaceId });
    expect(after.plannedAverageWatts).toBe(before.plannedAverageWatts);
    expect(after.plannedSeconds).toBe(before.plannedSeconds);
    expect(after.sections.map((section) => section.verdict)).toEqual(
      before.sections.map((section) => section.verdict),
    );
    expect(after.planChangedSinceFreeze).toBe(true);
    expect(after.explanations.join(' ')).toContain('differs from the frozen one');

    // The recalculation is offered beside it, named as a what-if.
    const whatIf = await powerReview({ raceId: pastRaceId, against: 'current' });
    expect(whatIf.comparedAgainst).toBe('current');
    expect(whatIf.plannedAverageWatts).toBe(now.plan!.averageWatts);
    expect(whatIf.explanations.join(' ')).toContain('what-if, not the record');
  });

  it('freezes the forecast those targets were solved with, and keeps it through a refresh', async () => {
    await uploadCourse(pastRaceId);
    await importRides(3);
    await saveStartTime('07:00', pastRaceId);
    const ridden = await importRaceRide(46, 240, { localDate: pastRaceDate });
    await readForecastFor(
      pastRaceId,
      forecastHours(`${pastRaceDate}T04:00:00.000Z`, 24, {
        windFromDegrees: 45,
        windSpeedKmh: 35,
      }),
    );
    const withForecast = await pacingFor(pastRaceId);
    expect(withForecast.weather).not.toBeNull();
    await startReviewFor(pastRaceId, ridden, frozenRacePlan());
    const frozen = await powerReview({ raceId: pastRaceId });
    expect(frozen.plannedSeconds).toBe(withForecast.plan!.seconds);
    expect(frozen.explanations.join(' ')).toContain('frozen with the plan');

    // Reading the forecast again, with a different wind, leaves the record alone.
    await readForecastFor(
      pastRaceId,
      forecastHours(`${pastRaceDate}T04:00:00.000Z`, 24, {
        windFromDegrees: 225,
        windSpeedKmh: 35,
      }),
    );
    const refreshed = await pacingFor(pastRaceId);
    expect(refreshed.plan!.seconds).not.toBe(withForecast.plan!.seconds);
    const after = await powerReview({ raceId: pastRaceId });
    expect(after.plannedSeconds).toBe(frozen.plannedSeconds);
    expect(after.planChangedSinceFreeze).toBe(true);
  });

  it('starts a review that names no id of its own, and freezes the plan under it', async () => {
    await uploadCourse(pastRaceId);
    await importRides(3);
    const ridden = await importRaceRide(63, 240, { localDate: pastRaceDate });
    // The contract lets the client omit the id and leaves Training to generate one. The
    // freeze used to be handed that same absent id and wrote null into a column that refuses
    // it, which rolled the whole start back — a race with a plan could not start a review.
    await saveStartTime('07:00', pastRaceId);
    await startReviewFor(pastRaceId, ridden, frozenRacePlan(), undefined);
    const reviewId = await reviewIdFor(pastRaceId);
    const frozen = await frozenFor(pastRaceId, reviewId);
    expect(frozen).not.toBeNull();
    expect(frozen!.reviewId).toBe(reviewId);
    const value = await powerReview({ raceId: pastRaceId });
    expect(value.comparedAgainst).toBe('frozen');
    expect(value.withoutSnapshot).toBe(false);
  });

  it('never hands a replacement review the plan the one before it froze', async () => {
    await uploadCourse(pastRaceId);
    await importRides(3);
    const ridden = await importRaceRide(64, 240, { localDate: pastRaceDate });
    await saveStartTime('07:00', pastRaceId);
    const firstId = randomUUID();
    await startReviewFor(pastRaceId, ridden, frozenRacePlan(), firstId);
    expect(await frozenFor(pastRaceId, firstId)).not.toBeNull();

    // Deleted and created again through Training's own mutation, which never reaches this
    // plugin: no freeze runs, so the row the first review left behind is still there. Read
    // by race alone it would be handed to the replacement as its own frozen plan — the wrong
    // targets, dated before the review that is supposed to own them.
    const sql = connection();
    await sql`delete from training.records where kind='raceReview' and data->>'eventId'=${pastRaceId}`;
    const secondId = await saveReview(ridden, pastRaceId, pastRaceDate);
    expect(secondId).not.toBe(firstId);
    expect(await frozenFor(pastRaceId, secondId)).toBeNull();
    const value = await powerReview({ raceId: pastRaceId });
    expect(value.withoutSnapshot).toBe(true);
    expect(value.comparedAgainst).toBe('current');
    expect(value.frozenAt).toBeNull();
    expect(value.explanations.join(' ')).toContain('froze no pacing plan');
  });

  it('stays usable for a review that froze no plan at all', async () => {
    await uploadCourse();
    await importRides(3);
    const ridden = await importRaceRide(47, 240);
    // Written straight to the store, as a review started before plans were frozen was.
    await saveReview(ridden);
    const value = await powerReview({ raceId: cyclingRaceId });
    expect(value.withoutSnapshot).toBe(true);
    expect(value.comparedAgainst).toBe('current');
    expect(value.frozenAt).toBeNull();
    expect(value.sectionsAligned).toBeGreaterThan(0);
    expect(value.explanations.join(' ')).toContain('froze no pacing plan');
  });

  it('freezes nothing for a race that has no plan to freeze', async () => {
    // A course but not enough recorded power for a plan: the review still starts, and there
    // is simply nothing to freeze.
    await uploadCourse(pastRaceId);
    const ridden = await importRaceRide(48, 240, { localDate: pastRaceDate });
    const reviewId = randomUUID();
    await startReviewFor(pastRaceId, ridden, null, reviewId);
    expect(await frozenFor(pastRaceId, reviewId)).toBeNull();
    const value = await powerReview({ raceId: pastRaceId });
    expect(value.withoutSnapshot).toBe(true);
    expect(value.sectionsAligned).toBe(0);
    expect(value.reasons.join(' ')).not.toBe('');
  });

  /**
   * The whole way in, with nothing seeded into the power store: a FIT file off a head unit,
   * read by the importer the application actually ships, linked to a review, and compared
   * section by section. Every other case here writes the stream itself, so none of them says
   * whether a recording can reach this comparison at all — and for as long as the only writer
   * was the trainer, which records no distance, none could.
   */
  it('compares a ride imported from a head unit file, with nothing seeded into the store', async () => {
    await uploadCourse();
    await importRides(3);
    // Eight metres a second over the whole forty kilometres of the course.
    const bytes = rideFit({
      points: 5000,
      altitudeStep: 0.4,
      startTime: '2027-07-11T05:00:00Z',
      timeCreated: '2027-07-11T04:59:00Z',
      localWallTime: '2027-07-11T07:00:00Z',
    });
    const imported = await transaction((tx) =>
      importRideFile(tx, { ride: { rideId: '908070', title: 'Gran Fondo' }, bytes }),
    );
    expect(imported.outcome).toBe('imported');
    await saveReview(imported.activityId);
    const value = await powerReview({ raceId: cyclingRaceId });
    expect(racePowerReviewSchema.parse(value)).toEqual(value);
    expect(value.reasons).toEqual([]);
    expect(value.activity!.id).toBe(imported.activityId);
    // The fixture rides 205 W to 215 W, record by record.
    expect(value.heldAverageWatts).toBeGreaterThanOrEqual(205);
    expect(value.heldAverageWatts).toBeLessThanOrEqual(215);
    expect(value.sectionsAligned).toBe(value.sections.length);
    for (const section of value.sections) expect(section.heldWatts).not.toBeNull();
    expect(value.heldLowestWorkCapacityJoules).not.toBeNull();
  });

  /**
   * An importer stores whatever the head unit measured, so a ride recorded without a power
   * meter now leaves a stream row behind: noughts for watts, every sample marked unread. The
   * comparison reads that store directly, and the row's existence is not a power meter.
   */
  it('says a ride recorded without a power meter carries none, stream row or not', async () => {
    await uploadCourse();
    await importRides(3);
    const importPowerless = async (rideId: string, withDistance: boolean) =>
      transaction((tx) =>
        importRideFile(tx, {
          ride: { rideId, title: 'Sortie sans capteur' },
          bytes: rideFit({
            points: 5000,
            power: false,
            distance: withDistance,
            altitudeStep: 0.4,
            startTime: '2027-07-11T05:00:00Z',
            timeCreated: '2027-07-11T04:59:00Z',
            localWallTime: '2027-07-11T07:00:00Z',
          }),
        }),
      );

    const placed = await importPowerless('908071', true);
    await saveReview(placed.activityId);
    const withGps = await powerReview({ raceId: cyclingRaceId });
    expect(racePowerReviewSchema.parse(withGps)).toEqual(withGps);
    expect(withGps.reasons.join(' ')).toContain('no recorded power');
    expect(withGps.sectionsAligned).toBe(0);
    expect(withGps.model).toBeNull();

    // The same ride without a distance either: still no power, which is the first thing
    // missing. Told it carries power and only wants a distance, the owner would go looking
    // for a course where the power meter is what they never had.
    const sql = connection();
    await sql`truncate activity_records.power_streams,igpsport.rides cascade`;
    const unplaced = await importPowerless('908072', false);
    await saveReview(unplaced.activityId);
    const withoutGps = await powerReview({ raceId: cyclingRaceId });
    expect(withoutGps.reasons.join(' ')).toContain('no recorded power');
    expect(withoutGps.reasons.join(' ')).not.toContain('no distance');
  });

  it('writes nothing: the comparison is read-only', async () => {
    await uploadCourse();
    await importRides(3);
    const ridden = await importRaceRide(43, 240);
    await saveReview(ridden);
    const before = await revisionOf();
    await powerReview({ raceId: cyclingRaceId });
    expect(await revisionOf()).toBe(before);
  });
});

describe('how fast this rider descends', () => {
  /** A ride that is nothing but a long descent, timed, so the speed can be read back. */
  const descentRide = (speedKmh: number) =>
    profileGpx(
      [
        [0, 1400],
        [10, 600],
      ],
      { noiseMeters: 0, speedKmh },
    );

  it("reads the descending speed out of the athlete's own routes", async () => {
    await uploadCourse();
    for (let index = 0; index < 3; index++)
      await importRide(index, {
        localDate: `2026-11-${String(10 + index).padStart(2, '0')}`,
        gpx: descentRide(40),
        durationSeconds: 900,
      });
    const value = await pacing({ raceId: cyclingRaceId });
    const descent = value.plan!.descent;
    expect(descent.ridesMeasured).toBe(3);
    expect(descent.bands.length).toBeGreaterThan(0);
    // An 800 m drop over 10 km is −8%, and it was ridden at 40 km/h.
    for (const band of descent.bands) expect(band.speedKmh).toBeCloseTo(40, 0);
    expect(value.plan!.explanations.join(' ')).toContain('3 of your own rides');
  });

  it('plans a cautious descender slower than a fast one on the same course', async () => {
    await uploadCourse();
    const finishAfterRidingAt = async (speedKmh: number) => {
      await connection()`truncate activity_records.records,activity_records.routes,
        activity_records.power_streams,activity_records.power_curves cascade`;
      for (let index = 0; index < 3; index++)
        await importRide(index, {
          localDate: `2026-11-${String(10 + index).padStart(2, '0')}`,
          gpx: descentRide(speedKmh),
          durationSeconds: 900,
        });
      const value = await pacing({ raceId: cyclingRaceId });
      return value.plan!.seconds;
    };
    const cautious = await finishAfterRidingAt(35);
    const quick = await finishAfterRidingAt(70);
    expect(cautious).toBeGreaterThan(quick);
  });

  it('says the speed is assumed when the routes carry no times', async () => {
    await uploadCourse();
    // A course drawn in a route planner has elevation but no clock, so it measures nothing.
    for (let index = 0; index < 3; index++)
      await importRide(index, {
        localDate: `2026-11-${String(10 + index).padStart(2, '0')}`,
        gpx: profileGpx([
          [0, 1400],
          [10, 600],
        ]),
        durationSeconds: 900,
      });
    const value = await pacing({ raceId: cyclingRaceId });
    expect(value.plan!.descent).toEqual({ bands: [], ridesMeasured: 0 });
    expect(value.plan!.explanations.join(' ')).toContain('is assumed at');
  });
});

describe('a plan when no effort was ridden hard enough to fit', () => {
  /** Puts an FTP in the athlete profile, which is the only place this plan may read one. */
  const setProfileFtp = async (ftpWatts: number | null) => {
    await connection()`delete from athlete.records where kind='profile'`;
    if (ftpWatts === null) return;
    await transaction(async (tx) => {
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
  };

  /** Three long rides at one steady power: power recorded, nothing ridden to the limit. */
  const importSteadyRides = async () => {
    for (let index = 0; index < 3; index++)
      await importRide(index, {
        localDate: `2026-11-${String(10 + index).padStart(2, '0')}`,
        seconds: 7200,
        baseWatts: 150,
        surgeSeconds: 0,
        averagePowerWatts: 150,
        normalizedPowerWatts: 150,
      });
  };

  it('withholds the plan when the profile carries no FTP either', async () => {
    await uploadCourse();
    await setProfileFtp(null);
    await importSteadyRides();
    const value = await pacing({ raceId: cyclingRaceId });
    expect(value.plan).toBeNull();
    expect(value.reasons.join(' ')).toContain('no effort between 2 and 20 minutes');
  });

  it('plans from the typed FTP and says the figures are not measured', async () => {
    await uploadCourse();
    await setProfileFtp(260);
    await importSteadyRides();
    const value = await pacing({ raceId: cyclingRaceId });
    expect(value.plan).not.toBeNull();
    expect(value.plan!.model.source).toBe('profile-ftp');
    expect(value.plan!.model.criticalPowerWatts).toBe(260);
    expect(value.plan!.explanations.join(' ')).toContain('FTP you typed into your profile');
  });

  it('states a wider planning range for a plan built on a typed figure', async () => {
    await uploadCourse();
    await setProfileFtp(260);
    await importSteadyRides();
    const seeded = await pacing({ raceId: cyclingRaceId });
    const spread = (plan: NonNullable<typeof seeded.plan>) =>
      (plan.highSeconds - plan.lowSeconds) / plan.seconds;
    // Without the seeded model's own contribution this lands at 0.60: the base range, low
    // confidence and the assumed fade. The figure below is what that contribution adds.
    expect(spread(seeded.plan!)).toBeGreaterThan(0.75);
  });
});

describe('what a cycling course starts at', () => {
  it('starts a cycling course at terrain 2, not the trail default of 3', async () => {
    // Level 3 is 0.0075 against a road tyre's 0.004, so every cycling race was planned about
    // twice as slow as it should be until the owner touched the field.
    await uploadCourse();
    const value = await analysis({ raceId: cyclingRaceId });
    expect(value.terrain).toBe(2);
  });

  it('leaves a trail course where it was', async () => {
    await upload(
      { name: 'trail.gpx', bytes: Buffer.from(profileGpx(coursePoints)) },
      {
        raceId: courseRaceId,
        purpose: 'course',
        expectedRevision: 0,
        idempotencyKey: randomUUID(),
      },
    );
    const value = await analysis({ raceId: courseRaceId });
    expect(value.terrain).toBe(3);
  });

  it('keeps a terrain the owner saved, whatever the default became', async () => {
    await uploadCourse();
    const { revision, sections } = await analysis({ raceId: cyclingRaceId });
    await settings({
      raceId: cyclingRaceId,
      expectedRevision: revision,
      idempotencyKey: randomUUID(),
      terrain: 4,
      sections: sections.map((section) => ({ id: section.id, toMeters: section.toMeters })),
      sectionTerrain: {},
    });
    expect((await analysis({ raceId: cyclingRaceId })).terrain).toBe(4);
  });
});

/**
 * A ride saved the way the application actually saves one: through the Trainer operation, from
 * the second-by-second watts the trainer reported. Nothing here touches the power store, so a
 * plan that follows is proof the recording path reaches it on its own.
 */
async function recordTrainerRide(
  day: number,
  options: { seconds?: number; baseWatts?: number; surgeSeconds?: number } = {},
) {
  const { seconds = 1800, baseWatts = 200, surgeSeconds = 120 } = options;
  const samples: [number, number][] = [];
  for (let second = 0; second < seconds; second++)
    samples.push([second, second >= 300 && second < 300 + surgeSeconds ? 400 : baseWatts]);
  const average = Math.round(samples.reduce((sum, [, w]) => sum + w, 0) / samples.length);
  return saveRide(
    {
      idempotencyKey: randomUUID(),
      workout: null,
      title: 'Synthetic trainer ride',
      startedAt: `2026-11-${String(day).padStart(2, '0')}T07:00:00.000Z`,
      durationSeconds: seconds,
      partial: false,
      averagePowerWatts: average,
      heartSamples: [],
      powerSamples: samples,
    },
    { actor: 'owner' },
  );
}

describe('a plan built from rides the application itself recorded', () => {
  it('plans a cycling race from trainer recordings, with nothing seeded into the power store', async () => {
    await uploadCourse();
    for (let day = 10; day < 13; day++) await recordTrainerRide(day);
    // Proof the rides reached the store through the save, not through a fixture.
    const sql = connection();
    const [stored] = await sql<{ streams: string; curves: string }[]>`select
      (select count(*) from activity_records.power_streams)::text as streams,
      (select count(*) from activity_records.power_curves)::text as curves`;
    expect(stored).toEqual({ streams: '3', curves: '3' });

    const value = await pacing({ raceId: cyclingRaceId });
    expect(cyclingPacingSchema.parse(value)).toEqual(value);
    expect(value.reasons).toEqual([]);
    const plan = value.plan!;
    expect(plan.model.criticalPowerWatts).toBeGreaterThan(100);
    expect(plan.sections.length).toBeGreaterThan(0);
    expect(plan.seconds).toBeGreaterThan(0);
    // An indoor ride carries no route, so it can feed the fit but never the replay. The plan
    // says so rather than claiming a check it never made.
    expect(plan.holdOut).toEqual({ ridesReplayed: 0, medianErrorShare: null });
    expect(plan.explanations.join(' ')).toMatch(/replay|not been checked|no ride/i);
  });

  it('asks for rides rather than a plan when the recordings are too few', async () => {
    await uploadCourse();
    await recordTrainerRide(10);
    const value = await pacing({ raceId: cyclingRaceId });
    expect(value.plan).toBeNull();
    expect(value.reasons.join(' ')).toMatch(/power/i);
  });

  it('keeps a ride whose watts say nothing out of the store rather than storing an empty stream', async () => {
    await uploadCourse();
    const saved = await saveRide(
      {
        idempotencyKey: randomUUID(),
        workout: null,
        title: 'Ride with one reading',
        startedAt: '2026-11-10T07:00:00.000Z',
        durationSeconds: 600,
        partial: false,
        averagePowerWatts: 200,
        heartSamples: [],
        powerSamples: [[0, 200]],
      },
      { actor: 'owner' },
    );
    const sql = connection();
    const [counted] = await sql<{ streams: string }[]>`select count(*)::text as streams
      from activity_records.power_streams where activity_id=${saved.id}`;
    expect(counted).toEqual({ streams: '0' });
  });

  it('still saves a ride recorded before the watts were carried', async () => {
    const saved = await saveRide(
      {
        idempotencyKey: randomUUID(),
        workout: null,
        title: 'Ride from an older tab',
        startedAt: '2026-11-10T07:00:00.000Z',
        durationSeconds: 600,
        partial: false,
        averagePowerWatts: 200,
        heartSamples: [[0, 120]],
      },
      { actor: 'owner' },
    );
    expect(saved.link).toBe('independent');
  });
});
