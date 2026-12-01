import type { Activity, RaceReview } from '@athlete-panel/contracts';
import { cutoffToSeconds, secondsAfterMidnight } from './race-day';
import {
  browserTimeZone,
  instantAtLocalTime,
  isRepeatedLocalTime,
  localSecondsAfterMidnight,
} from './local-time';
import { reachableStations, reviewActivity } from './race-review';

export const watchDisagreementSeconds = 300;

const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);

export function reviewComparison(
  review: RaceReview,
  raceDayActivities: readonly Activity[],
  timezone: string = browserTimeZone(),
) {
  const { planned, outcome } = review;
  const instant = (clockSeconds: number) =>
    instantAtLocalTime(review.raceDate, clockSeconds, timezone);
  const secondsBetween = (laterClock: number, earlierClock: number) =>
    (instant(laterClock) - instant(earlierClock)) / 1000;
  const plannedStations = planned ? reachableStations(planned) : [];
  const outcomeIndex = plannedStations.findIndex(
    (station) => station.id === review.outcomeStationId,
  );
  const lastReachedIndex =
    outcome === 'didNotStart'
      ? -1
      : (outcome === 'stoppedAtStation' || outcome === 'missedCutoff') && outcomeIndex >= 0
        ? outcomeIndex
        : plannedStations.length;
  const isRepeated = (clockSeconds: number | null) =>
    clockSeconds !== null && isRepeatedLocalTime(review.raceDate, clockSeconds, timezone);
  const stations = plannedStations.map((station, index) => {
    const line = review.stations.find((candidate) => candidate.stationId === station.id);
    const arrivedSeconds = cutoffToSeconds(line?.arrivedAt ?? null);
    const cutoffSeconds = cutoffToSeconds(station.cutoff);
    return {
      id: station.id,
      name: station.name,
      distanceMeters: station.distanceMeters,
      cutoff: station.cutoff,
      reached: index <= lastReachedIndex,
      planned: station.arrival,
      plannedStopSeconds: station.stopSeconds,
      arrivedSeconds,
      stopSeconds: line?.stopSeconds ?? null,
      differenceSeconds:
        arrivedSeconds !== null && station.arrival
          ? secondsBetween(arrivedSeconds, station.arrival.seconds)
          : null,
      plannedCutoffMarginSeconds:
        cutoffSeconds !== null && station.arrival && !isRepeated(cutoffSeconds)
          ? secondsBetween(cutoffSeconds, station.arrival.highSeconds)
          : null,
      actualCutoffMarginSeconds:
        cutoffSeconds !== null &&
        arrivedSeconds !== null &&
        !isRepeated(cutoffSeconds) &&
        !isRepeated(arrivedSeconds)
          ? secondsBetween(cutoffSeconds, arrivedSeconds)
          : null,
      cutoffMarginUnknown:
        cutoffSeconds !== null &&
        arrivedSeconds !== null &&
        (isRepeated(cutoffSeconds) || isRepeated(arrivedSeconds)),
    };
  });
  const startSeconds = review.startedAt === null ? null : secondsAfterMidnight(review.startedAt);
  const plannedStartSeconds = planned?.startTime ? secondsAfterMidnight(planned.startTime) : null;
  const finishedSeconds = cutoffToSeconds(review.finishedAt);
  const repeatedHour = {
    startedAt: isRepeated(startSeconds),
    finishedAt: isRepeated(finishedSeconds),
  };
  const finishCutoffSeconds = cutoffToSeconds(planned?.finishCutoff ?? null);
  const finishPlanned = planned?.finish ?? null;
  const reachedStations = stations.filter((station) => station.reached);
  const knownStops = reachedStations.flatMap((station) =>
    station.stopSeconds === null ? [] : [station.stopSeconds],
  );

  const points = [
    ...(startSeconds !== null && plannedStartSeconds !== null
      ? [
          {
            name: 'Start',
            index: -1,
            distanceMeters: 0,
            planned: plannedStartSeconds,
            actual: startSeconds,
          },
        ]
      : []),
    ...stations.flatMap((station, index) =>
      station.arrivedSeconds !== null && station.planned
        ? [
            {
              name: station.name,
              index,
              distanceMeters: station.distanceMeters,
              planned: station.planned.seconds,
              actual: station.arrivedSeconds,
            },
          ]
        : [],
    ),
    ...(finishedSeconds !== null && finishPlanned
      ? [
          {
            name: 'Finish',
            index: stations.length,
            distanceMeters: null,
            planned: finishPlanned.seconds,
            actual: finishedSeconds,
          },
        ]
      : []),
  ].map((point) => ({ ...point, behindSeconds: secondsBetween(point.actual, point.planned) }));
  const legs = points.slice(1).map((to, position) => {
    const from = points[position]!;
    const legStations = stations.slice(Math.max(from.index, 0), to.index);
    const knownLegStops = legStations.filter((station) => station.stopSeconds !== null);
    return {
      from: from.name,
      to: to.name,
      fromDistanceMeters: from.distanceMeters,
      toDistanceMeters: to.distanceMeters,
      lostSeconds: to.behindSeconds - from.behindSeconds,
      actualStopSeconds: sum(knownLegStops.map((station) => station.stopSeconds!)),
      plannedStopSeconds: sum(legStations.map((station) => station.plannedStopSeconds)),
      stopsAreAtLeast: knownLegStops.length < legStations.length,
      unplacedStations: legStations
        .filter((station) => station.arrivedSeconds === null)
        .map((station) => station.name),
    };
  });

  const savedActivity = review.activity;
  const currentActivity = raceDayActivities.find((activity) => activity.id === savedActivity?.id);
  const current = currentActivity && reviewActivity(currentActivity);
  const revisedFields = (
    [
      'startedAt',
      'durationSeconds',
      'distanceMeters',
      'elevationGainMeters',
      'averageHeartRate',
    ] as const
  )
    .filter((field) => savedActivity && current && savedActivity[field] !== current[field])
    .map((field) => ({ field, before: savedActivity![field], after: current![field] }));
  const watch = current ?? savedActivity;
  const watchEndMilliseconds =
    watch?.durationSeconds != null
      ? Date.parse(watch.startedAt) + watch.durationSeconds * 1000
      : null;
  const watchDifferenceSeconds =
    finishedSeconds !== null && !repeatedHour.finishedAt && watchEndMilliseconds !== null
      ? (watchEndMilliseconds - instant(finishedSeconds)) / 1000
      : null;

  return {
    timezone,
    stations,
    finish: {
      reached: outcome === null || outcome === 'finished',
      planned: finishPlanned,
      plannedStopSeconds: sum(reachedStations.map((station) => station.plannedStopSeconds)),
      finishedSeconds,
      differenceSeconds:
        finishedSeconds !== null && finishPlanned
          ? secondsBetween(finishedSeconds, finishPlanned.seconds)
          : null,
      insidePlannedRange:
        finishedSeconds !== null && finishPlanned
          ? secondsBetween(finishedSeconds, finishPlanned.lowSeconds) >= 0 &&
            secondsBetween(finishPlanned.highSeconds, finishedSeconds) >= 0
          : null,
      cutoff: planned?.finishCutoff ?? null,
      plannedCutoffMarginSeconds:
        finishCutoffSeconds !== null && finishPlanned && !isRepeated(finishCutoffSeconds)
          ? secondsBetween(finishCutoffSeconds, finishPlanned.highSeconds)
          : null,
      actualCutoffMarginSeconds:
        finishCutoffSeconds !== null &&
        finishedSeconds !== null &&
        !isRepeated(finishCutoffSeconds) &&
        !repeatedHour.finishedAt
          ? secondsBetween(finishCutoffSeconds, finishedSeconds)
          : null,
      cutoffMarginUnknown:
        finishCutoffSeconds !== null &&
        finishedSeconds !== null &&
        (isRepeated(finishCutoffSeconds) || repeatedHour.finishedAt),
    },
    startedSeconds: startSeconds,
    repeatedHour,
    elapsedSeconds:
      startSeconds !== null &&
      finishedSeconds !== null &&
      !repeatedHour.startedAt &&
      !repeatedHour.finishedAt
        ? secondsBetween(finishedSeconds, startSeconds)
        : null,
    stops: {
      knownSeconds: sum(knownStops),
      knownCount: knownStops.length,
      stationCount: reachedStations.length,
      plannedSeconds: sum(reachedStations.map((station) => station.plannedStopSeconds)),
    },
    points,
    legs,
    activity: !savedActivity
      ? ('none' as const)
      : !current
        ? ('removed' as const)
        : revisedFields.length
          ? ('revised' as const)
          : ('linked' as const),
    revisedFields,
    watch: {
      endSeconds:
        watchEndMilliseconds === null
          ? null
          : localSecondsAfterMidnight(watchEndMilliseconds, review.raceDate, timezone),
      differenceSeconds: watchDifferenceSeconds,
      disagrees:
        watchDifferenceSeconds === null
          ? null
          : Math.abs(watchDifferenceSeconds) > watchDisagreementSeconds,
    },
  };
}

export type ReviewComparison = ReturnType<typeof reviewComparison>;
