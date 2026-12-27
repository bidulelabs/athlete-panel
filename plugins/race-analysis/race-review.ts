import type {
  Activity,
  CourseEstimate,
  CourseSection,
  NutritionProduct,
  RacePlan,
  RaceReview,
} from '@athlete-panel/contracts';
import { addDays, localDate } from '@athlete-panel/ui/calendar-dates';
import { adjustedEstimate, stationArrivals } from './race-day';
import { plannedItems } from './rehearsal';

export type PlannedRace = NonNullable<RaceReview['planned']>;

export function showReviewFueling(review: RaceReview) {
  return (
    review.outcome !== 'didNotStart' &&
    (!!review.planned?.fueling.length ||
      review.extraFluidMillilitres != null ||
      !!review.extraFuel ||
      !!review.stomach)
  );
}

export const outcomeLabels = {
  finished: 'Finished',
  didNotFinish: 'Did not finish (DNF)',
  stoppedAtStation: 'Stopped at a station',
  missedCutoff: 'Missed a cutoff',
  didNotStart: 'Did not start',
} as const;

const clockInZone = (instant: Date, timezone: string) =>
  new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(instant);

export function watchClocks(
  activity: Pick<NonNullable<RaceReview['activity']>, 'startedAt' | 'durationSeconds'>,
  raceDate: string,
  timezone: string,
) {
  const started = new Date(activity.startedAt);
  const finished =
    activity.durationSeconds === null
      ? null
      : new Date(started.getTime() + activity.durationSeconds * 1000);
  const finishedDate = finished && localDate(finished, timezone);
  const dayOffset = [0, 1, 2, 3, 4, 5, 6].find((days) => addDays(raceDate, days) === finishedDate);
  return {
    startedAt: clockInZone(started, timezone),
    finishedAt:
      finished && dayOffset !== undefined
        ? { dayOffset, time: clockInZone(finished, timezone) }
        : null,
  };
}

export const reachableStations = (planned: PlannedRace) =>
  planned.stations.filter((station) => !station.beyondCourse);

export const reviewActivity = (activity: Activity): NonNullable<RaceReview['activity']> => ({
  id: activity.id,
  startedAt: activity.startedAt,
  durationSeconds: activity.elapsedSeconds ?? activity.durationSeconds,
  distanceMeters: activity.distanceMeters,
  elevationGainMeters: activity.elevationMeters,
  averageHeartRate: activity.averageHeartRateBpm,
});

export const writtenForEarlierCourse = (plan: RacePlan, currentCourseId: string | null) =>
  plan.writtenFor.courseId !== currentCourseId;

export function freezePlan(
  plan: RacePlan,
  estimate: CourseEstimate | null,
  sections: readonly CourseSection[],
  products: readonly NutritionProduct[],
  now: Date,
  currentCourseId: string | null,
): PlannedRace {
  if (writtenForEarlierCourse(plan, currentCourseId))
    throw new Error('Written for an earlier course: review the plan first.');
  const planned = adjustedEstimate(estimate, plan);
  const arrivals = stationArrivals(planned, sections, plan);
  return {
    frozenAt: now.toISOString(),
    planRevision: plan.revision,
    courseId: plan.writtenFor.courseId,
    startTime: plan.startTime,
    finishCutoff: plan.finishCutoff,
    effortPercent: plan.effortPercent,
    weatherPercent: plan.weatherPercent,
    estimate: planned && {
      seconds: planned.seconds,
      lowSeconds: planned.lowSeconds,
      highSeconds: planned.highSeconds,
    },
    finish: arrivals.finish.timeOfDay,
    stations: arrivals.stations.map(({ station, beyondCourse, timeOfDay }) => ({
      id: station.id,
      name: station.name,
      distanceMeters: station.distanceMeters,
      cutoff: station.cutoff,
      stopSeconds: station.stopSeconds,
      beyondCourse,
      arrival: timeOfDay,
    })),
    fueling: plannedItems(plan.nutrition.schedule, products, planned?.seconds ?? null).map(
      (item) => ({ id: crypto.randomUUID(), ...item }),
    ),
  };
}

// A refreshed estimate changes arrival times and planned servings. Preserve the
// draft's local line IDs only while the same stations and products are in use.
export function refreshedDraftPlan(opened: PlannedRace | null, current: PlannedRace | null) {
  if (!opened || !current) return opened === current ? null : undefined;
  if (
    opened.planRevision !== current.planRevision ||
    opened.courseId !== current.courseId ||
    opened.stations.length !== current.stations.length ||
    opened.stations.some((s, i) => s.id !== current.stations[i]?.id) ||
    opened.fueling.length !== current.fueling.length ||
    opened.fueling.some((line, i) => {
      const next = current.fueling[i];
      return (
        line.productName !== next?.productName ||
        line.carbohydrateGrams !== next.carbohydrateGrams ||
        line.fluidMillilitres !== next.fluidMillilitres ||
        line.sodiumMilligrams !== next.sodiumMilligrams
      );
    })
  )
    return undefined;
  return {
    ...current,
    fueling: current.fueling.map((line, i) => ({ ...line, id: opened.fueling[i]!.id })),
  };
}

export const activityImportFailedOn = (
  failedWindows: ReadonlyArray<{ stream: string; from: string; to: string }>,
  date: string,
) =>
  failedWindows.some(
    (window) => window.stream === 'activities' && window.from <= date && date <= window.to,
  );
