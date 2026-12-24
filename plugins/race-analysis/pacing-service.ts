import {
  cyclingPacingSchema,
  cyclingPacingSettingsSchema,
  powerProfileLookbackDays,
  raceSelectionSchema,
  type PowerProfile,
} from '@athlete-panel/contracts';
import { connection, type Transaction } from '../../packages/host/src/db';
import { assert } from '../../packages/host/src/errors';
import {
  countCyclingRides,
  readPowerCurves,
  powerProfileFrom,
} from '../activity-records/public/server';
import { readRuntimePluginEnabled } from '../../packages/host/src/plugins';
import { addDays, todayInTimeZone } from '../training/public/shared';
import { historicalProfile } from '../athlete/public/server';
import { descentProfileForPlanning } from './descent-profile';
import { planCourse } from './pacing';
import { pacingHoldOut } from './pacing-holdout';
import { readPacing, writePacing } from './pacing-repository';
import { readAsset, readCourse } from './repository';
import { sectionsFromEnds } from './section-layout';
import { bumpCourseRevision, requireRace, writeCourse } from './service';

/** The recorded power the plan is allowed to read: one bounded year of cycling rides. */
export async function powerProfileForPlanning(
  tx: Transaction,
  lastDay: string,
  ftpWatts: number | null,
): Promise<PowerProfile> {
  const range = { from: addDays(lastDay, 1 - powerProfileLookbackDays), to: lastDay };
  const [curves, rideCount, trainerRecording] = await Promise.all([
    readPowerCurves(tx, range),
    countCyclingRides(tx, range),
    // The sentence this page shows where no ride carries power names the only source that
    // records it, so it has to know whether this instance has that source at all.
    readRuntimePluginEnabled('trainer-control', tx),
  ]);
  return powerProfileFrom({
    curves,
    rideCount,
    from: range.from,
    to: range.to,
    ftpWatts,
    trainerRecording,
  });
}

export async function pacing(body: unknown) {
  const { raceId } = raceSelectionSchema.parse(body);
  return connection().begin('isolation level repeatable read read only', async (tx) => {
    const race = await requireRace(raceId, tx);
    assert(
      race.raceType === 'cycling',
      'not_a_cycling_race',
      'Pacing in watts is prepared for a cycling race. Change the race type to Cycling first.',
    );
    const current = await readCourse(raceId, tx, race.raceType);
    const course = current.assetId ? await readAsset(current.assetId, tx) : null;
    const sections = course ? sectionsFromEnds(course.analysis.points, current.sections) : [];
    const stored = await readPacing(raceId, tx);
    const athlete = await historicalProfile(tx);
    const profile = await powerProfileForPlanning(
      tx,
      todayInTimeZone(athlete?.timezone),
      athlete?.ftpWatts ?? null,
    );
    // Descending speed is read before the hold-out, because the replay descends at it too.
    const descent = await descentProfileForPlanning(tx);
    const holdOut = profile.model
      ? await pacingHoldOut(stored.setup, current.terrain, descent, tx)
      : { ridesReplayed: 0, medianErrorShare: null };
    const { plan, reasons } = planCourse({
      track: course && { ...course.analysis, sections },
      terrain: current.terrain,
      sectionTerrain: current.sectionTerrain,
      setup: stored.setup,
      objective: stored.objective,
      arriveBySeconds: stored.arriveBySeconds,
      evidence: { profile, holdOut, descent },
    });
    return cyclingPacingSchema.parse({
      race: { id: race.id, title: race.title, date: race.date },
      revision: current.revision,
      ...stored,
      plan,
      reasons,
    });
  });
}

export async function savePacingSettings(body: unknown) {
  const input = cyclingPacingSettingsSchema.parse(body);
  return writeCourse('pacing-settings', input, async (current, tx) => {
    const race = await requireRace(input.raceId, tx);
    assert(
      race.raceType === 'cycling',
      'not_a_cycling_race',
      'Pacing in watts is prepared for a cycling race.',
    );
    assert(current.assetId, 'course_missing', 'Upload a course before saving a pacing plan.');
    await writePacing(
      input.raceId,
      { setup: input.setup, objective: input.objective, arriveBySeconds: input.arriveBySeconds },
      tx,
    );
    return bumpCourseRevision(input.raceId, current, tx);
  });
}
