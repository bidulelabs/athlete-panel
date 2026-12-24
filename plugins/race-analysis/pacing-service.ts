import {
  cyclingPacingSchema,
  cyclingPacingSettingsSchema,
  powerProfileLookbackDays,
  raceSelectionSchema,
  raceWeatherOverviewSchema,
  raceWeatherSaveSchema,
  weatherProviderNames,
  weatherStaleHours,
  type CyclingPacingPlan,
  type PowerProfile,
  type RaceWeather,
  type RaceWeatherReading,
  type RaceType,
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
import { raceStartTime } from '../training/public/server';
import { historicalProfile } from '../athlete/public/server';
import { descentProfileForPlanning } from './descent-profile';
import type { CourseTrack } from './estimate';
import { instantAtLocalTime } from './local-time';
import { planCourse } from './pacing';
import {
  fluidMillilitresPerHour,
  forecastPointOf,
  readingIsPrediction,
  readingIsStale,
  weatherForSections,
  readingMatchesCourse,
} from './weather';
import { readRaceWeather, writeRaceWeather } from './weather-repository';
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

/**
 * Why a stored reading produced no forecast. Each one is the athlete's to act on: a start
 * time they have not entered, or a reading that covers none of the hours they will ride.
 * Returning a bare null for both left "Read the forecast" succeeding in silence.
 */
export type WeatherUnapplied = 'no-start-time' | 'no-covered-hours';
export const weatherUnappliedWords: Record<WeatherUnapplied, string> = {
  'no-start-time':
    'The forecast is stored but not applied: this race has no start time, so there is no hour to read the weather at. Set the start time on the race, and the forecast applies itself.',
  'no-covered-hours':
    'The forecast is stored but not applied: it covers none of the hours this race is ridden in. A forecast reaches a limited number of days ahead — read it again nearer the race.',
};
export type WeatherOutcome =
  { weather: RaceWeather; unapplied: null } | { weather: null; unapplied: WeatherUnapplied };

/**
 * The plan with the forecast against the plan without it. The arrival times come from the
 * plan without weather: a forecast is read once for the race, not re-read for a re-solve,
 * so the hour a section is met is the hour the plain plan says.
 */
export function weatherEffect({
  plain,
  reading,
  track,
  startedAtMilliseconds,
  replan,
  now,
}: {
  plain: CyclingPacingPlan;
  reading: RaceWeatherReading;
  track: CourseTrack;
  startedAtMilliseconds: number | null;
  replan: (sections: ReturnType<typeof weatherForSections>) => CyclingPacingPlan | null;
  now: string;
}): WeatherOutcome {
  if (startedAtMilliseconds === null) return { weather: null, unapplied: 'no-start-time' };
  const sections = weatherForSections({
    track,
    sections: plain.sections,
    reading,
    startedAt: new Date(startedAtMilliseconds).toISOString(),
  });
  if (!sections.length) return { weather: null, unapplied: 'no-covered-hours' };
  const withWeather = replan(sections);
  const hottest = Math.max(...sections.map((section) => section.temperatureCelsius));
  const headwinds = sections.filter((section) => section.headwindKmh >= 5);
  const stale = readingIsStale(reading, now);
  const prediction = readingIsPrediction(reading, startedAtMilliseconds);
  const difference = (withWeather?.seconds ?? plain.seconds) - plain.seconds;
  // By the start instant, not the calendar date: an afternoon race has not started at 9am.
  const started = Date.parse(now) >= startedAtMilliseconds;
  const explanations = [
    `Forecast read ${new Date(reading.readAt).toISOString().slice(0, 16).replace('T', ' ')} UTC from ${weatherProviderNames[reading.provider]}, for ${reading.latitude.toFixed(2)}, ${reading.longitude.toFixed(2)} — one point for the whole course, rounded to about a kilometre.`,
    `The wind is projected onto each section's own straight-line bearing, so a section that doubles back reads as less wind than it holds.`,
    `${headwinds.length} of ${sections.length} sections meet a headwind of 5 km/h or more.`,
    difference === 0
      ? 'The forecast moves the finish by less than a second.'
      : `The forecast ${difference > 0 ? 'adds' : 'takes off'} ${Math.round(Math.abs(difference) / 60)} min against the same plan in still air at 15 °C.`,
    `Drinking is a product assumption, not a measurement: ${fluidMillilitresPerHour(hottest)} ml an hour at the ${Math.round(hottest)} °C forecast for the warmest section.`,
  ];
  // Telling the owner to read a fresher forecast is advice for a race still to come. After
  // the gun it would ask them to replace the very reading these targets were solved with.
  if (stale && !started)
    explanations.unshift(
      `This forecast is more than ${weatherStaleHours} hours old. Read it again before you ride on it.`,
    );
  if (!prediction)
    explanations.unshift(
      `This forecast was read after the race started, so it is not a prediction of it: it describes weather already met. Only a forecast read before the start is counted as one.`,
    );
  return {
    weather: {
      reading,
      stale,
      prediction,
      started,
      sections,
      secondsWithoutWeather: plain.seconds,
      secondsWithWeather: withWeather?.seconds ?? plain.seconds,
      fluidMillilitresPerHour: fluidMillilitresPerHour(hottest),
      explanations,
    },
    unapplied: null,
  };
}

/**
 * The plan a cycling race has right now: the saved setup and objective, the recorded power,
 * and the forecast when one was read. Every screen that shows the plan reads it through
 * here, so the Pacing tab and the Review of a ride can never compare against two different
 * plans for the same saved settings.
 */
export async function savedPlan(
  race: { id: string; date: string; raceType?: RaceType | null },
  tx: Transaction,
) {
  const raceId = race.id;
  const current = await readCourse(raceId, tx, race.raceType ?? null);
  const course = current.assetId ? await readAsset(current.assetId, tx) : null;
  const sections = course ? sectionsFromEnds(course.analysis.points, current.sections) : [];
  const stored = await readPacing(raceId, tx);
  const athlete = await historicalProfile(tx);
  const timeZone = athlete?.timezone ?? 'UTC';
  const profile = await powerProfileForPlanning(
    tx,
    todayInTimeZone(timeZone),
    athlete?.ftpWatts ?? null,
  );
  // Descending speed is read before the hold-out, because the replay descends at it too.
  const descent = await descentProfileForPlanning(tx);
  const holdOut = profile.model
    ? await pacingHoldOut(stored.setup, current.terrain, descent, tx)
    : { ridesReplayed: 0, medianErrorShare: null };
  const track = course && { ...course.analysis, sections };
  const planWith = (weather?: ReturnType<typeof weatherForSections>) =>
    planCourse({
      track,
      terrain: current.terrain,
      sectionTerrain: current.sectionTerrain,
      setup: stored.setup,
      objective: stored.objective,
      arriveBySeconds: stored.arriveBySeconds,
      evidence: { profile, holdOut, descent },
      weather,
    });
  const { plan: plain, reasons } = planWith();
  const [reading, startTime] = await Promise.all([
    readRaceWeather(raceId, tx),
    raceStartTime(raceId, tx),
  ]);
  const point = track ? forecastPointOf(track) : null;
  // A reading is keyed by race, and replacing the course does not clear it: a forecast read
  // for another place must not shape this course's targets.
  const forCourse = reading && point ? readingMatchesCourse(reading, point) : false;
  const elsewhere = reading !== null && point !== null && !forCourse;
  const outcome: WeatherOutcome | null =
    plain && reading && forCourse && track
      ? weatherEffect({
          plain,
          reading,
          track,
          startedAtMilliseconds: startTime
            ? instantAtLocalTime(race.date, secondsOfClock(startTime), timeZone)
            : null,
          replan: (sections) => planWith(sections).plan,
          now: new Date().toISOString(),
        })
      : null;
  const weather = outcome?.weather ?? null;
  // Whenever the forecast was applied, the plan that carries it is the plan: an arrive-by
  // objective can reach the same finish on different section targets, and comparing finish
  // times would then quietly hand back the still-air intensities.
  const plan = weather ? (planWith(weather.sections).plan ?? plain) : plain;
  // Every way a stored reading can fail to reach the plan, said in the same list: read for
  // another place, read for a race with no start time, or reaching none of its hours. A
  // reading that is stored and silently ignored is the one state this feature must not have.
  const forecastReasons = [
    ...(elsewhere
      ? [
          'The forecast stored for this race was read for another place, so it is not applied: the course has been replaced since. Read the forecast again to use it.',
        ]
      : []),
    ...(outcome?.unapplied ? [weatherUnappliedWords[outcome.unapplied]] : []),
  ];
  return {
    plan,
    reasons: [...reasons, ...forecastReasons],
    /** The forecast reasons on their own, for a surface that shows them beside a plan. */
    forecastReasons,
    weather,
    stored,
    revision: current.revision,
    forecastPoint: point,
    courseMeters: course?.analysis.distanceMeters ?? 0,
  };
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
    const { plan, reasons, forecastReasons, weather, stored, revision, forecastPoint } =
      await savedPlan(race, tx);
    return cyclingPacingSchema.parse({
      race: { id: race.id, title: race.title, date: race.date },
      revision,
      ...stored,
      plan,
      weather,
      forecastPoint,
      reasons,
      forecastReasons,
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

const secondsOfClock = (time: string) => {
  const [hours, minutes] = time.split(':');
  return Number(hours) * 3600 + Number(minutes ?? 0) * 60;
};

/**
 * Store a forecast the browser read. The server makes no outbound request: it keeps what
 * the browser brought, with its provider and the time it was read.
 * [ADR 065](../../docs/decisions/065-race-weather-forecast.md)
 */
export async function saveRaceWeather(body: unknown) {
  const input = raceWeatherSaveSchema.parse(body);
  return writeCourse('race-weather', input, async (current, tx) => {
    const race = await requireRace(input.raceId, tx);
    assert(
      race.raceType === 'cycling',
      'not_a_cycling_race',
      'A forecast is read for the pacing plan of a cycling race.',
    );
    assert(current.assetId, 'course_missing', 'Upload a course before reading a forecast for it.');
    await writeRaceWeather(input.raceId, input.reading, tx);
    return bumpCourseRevision(input.raceId, current, tx);
  });
}

/**
 * The forecast in one line, for the Overview of a cycling race. It is read through
 * `savedPlan`, the one path the Pacing tab reads too, so Overview can never show a forecast
 * or a freshness the Pacing tab disagrees with. Read-only: no forecast is requested here and
 * none is written. The coordinates stay out; the point a forecast was read for belongs
 * beside the sentence on the Pacing tab that says what leaves the browser.
 */
export async function weatherOverview(body: unknown) {
  const { raceId } = raceSelectionSchema.parse(body);
  return connection().begin('isolation level repeatable read read only', async (tx) => {
    const race = await requireRace(raceId, tx);
    const identity = { id: race.id };
    if (race.raceType !== 'cycling')
      return raceWeatherOverviewSchema.parse({ race: identity, summary: null, reasons: [] });
    const { plan, weather, reasons, forecastReasons } = await savedPlan(race, tx);
    if (!weather)
      return raceWeatherOverviewSchema.parse({
        race: identity,
        summary: null,
        // Telling the owner no forecast is applied *yet* is right only when none is stored.
        // Where one is stored and could not be used, `forecastReasons` already says which
        // way, and asking them to read a forecast they have read would read as a dead end.
        reasons:
          plan && !forecastReasons.length
            ? [
                ...reasons,
                'No forecast is applied to this course yet. Read one on the Pacing tab, where the request and what it carries are described.',
              ]
            : reasons,
      });
    return raceWeatherOverviewSchema.parse({
      race: identity,
      summary: {
        provider: weather.reading.provider,
        readAt: weather.reading.readAt,
        stale: weather.stale,
        prediction: weather.prediction,
        started: weather.started,
        sectionsCovered: weather.sections.length,
        sectionCount: plan?.sections.length ?? 0,
        secondsWithoutWeather: weather.secondsWithoutWeather,
        secondsWithWeather: weather.secondsWithWeather,
      },
      reasons: [],
    });
  });
}
