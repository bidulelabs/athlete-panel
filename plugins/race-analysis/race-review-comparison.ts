import type { Activity, RaceReview } from '@athlete-panel/contracts';
import { snapshotTiming } from '../training/public/shared';
import { cutoffToSeconds, secondsAfterMidnight } from './race-day';
import {
  instantAtLocalTime,
  isRepeatedLocalTime,
  isSkippedLocalTime,
  localSecondsAfterMidnight,
} from './local-time';
import { reachableStations, reviewActivity } from './race-review';

export const watchDisagreementSeconds = 300;

const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);

export function reviewComparison(review: RaceReview, raceDayActivities: readonly Activity[]) {
  const timezone = review.timezone;
  const { planned, outcome } = review;
  const isClockChange = (clockSeconds: number | null) =>
    clockSeconds !== null &&
    (isRepeatedLocalTime(review.raceDate, clockSeconds, timezone) ||
      isSkippedLocalTime(review.raceDate, clockSeconds, timezone));
  const instant = (clockSeconds: number) =>
    isClockChange(clockSeconds)
      ? null
      : instantAtLocalTime(review.raceDate, clockSeconds, timezone);
  const secondsBetween = (laterClock: number, earlierClock: number) => {
    const later = instant(laterClock);
    const earlier = instant(earlierClock);
    return later === null || earlier === null ? null : (later - earlier) / 1000;
  };
  const difference = (laterClock: number | null, earlierClock: number | null) => {
    const seconds =
      laterClock === null || earlierClock === null
        ? null
        : secondsBetween(laterClock, earlierClock);
    return { seconds, unknown: seconds === null && laterClock !== null && earlierClock !== null };
  };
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
  const stations = plannedStations.map((station, index) => {
    const line = review.stations.find((candidate) => candidate.stationId === station.id);
    const arrivedSeconds = cutoffToSeconds(line?.arrivedAt ?? null);
    const cutoffSeconds = cutoffToSeconds(station.cutoff);
    const arrivalDifference = difference(arrivedSeconds, station.arrival?.seconds ?? null);
    const plannedMargin = difference(cutoffSeconds, station.arrival?.highSeconds ?? null);
    const actualMargin = difference(cutoffSeconds, arrivedSeconds);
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
      differenceSeconds: arrivalDifference.seconds,
      differenceUnknown: arrivalDifference.unknown,
      plannedCutoffMarginSeconds: plannedMargin.seconds,
      plannedCutoffMarginUnknown: plannedMargin.unknown,
      actualCutoffMarginSeconds: actualMargin.seconds,
      cutoffMarginUnknown: actualMargin.unknown,
    };
  });
  const startSeconds = review.startedAt === null ? null : secondsAfterMidnight(review.startedAt);
  const plannedStartSeconds = planned?.startTime ? secondsAfterMidnight(planned.startTime) : null;
  const finishedSeconds = cutoffToSeconds(review.finishedAt);
  const clockChange = {
    startedAt: isClockChange(startSeconds),
    finishedAt: isClockChange(finishedSeconds),
  };
  const finishCutoffSeconds = cutoffToSeconds(planned?.finishCutoff ?? null);
  const finishPlanned = planned?.finish ?? null;
  const finishDifference = difference(finishedSeconds, finishPlanned?.seconds ?? null);
  const finishFromLow = difference(finishedSeconds, finishPlanned?.lowSeconds ?? null);
  const finishToHigh = difference(finishPlanned?.highSeconds ?? null, finishedSeconds);
  const finishPlannedMargin = difference(finishCutoffSeconds, finishPlanned?.highSeconds ?? null);
  const finishActualMargin = difference(finishCutoffSeconds, finishedSeconds);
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
      lostSeconds:
        to.behindSeconds === null || from.behindSeconds === null
          ? null
          : to.behindSeconds - from.behindSeconds,
      lostUnknown: to.behindSeconds === null || from.behindSeconds === null,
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
  const watch = savedActivity;
  const watchEndMilliseconds =
    watch?.durationSeconds != null
      ? Date.parse(watch.startedAt) + watch.durationSeconds * 1000
      : null;
  const finishInstant = finishedSeconds === null ? null : instant(finishedSeconds);
  const watchDifferenceSeconds =
    finishInstant !== null && watchEndMilliseconds !== null
      ? (watchEndMilliseconds - finishInstant) / 1000
      : null;

  return {
    timezone,
    snapshot: snapshotTiming(review),
    officialDifference:
      review.officialSeconds != null && watch?.durationSeconds != null
        ? watch.durationSeconds - review.officialSeconds
        : null,
    stations,
    finish: {
      reached: outcome === null || outcome === 'finished',
      planned: finishPlanned,
      plannedStopSeconds: sum(reachedStations.map((station) => station.plannedStopSeconds)),
      finishedSeconds,
      differenceSeconds: finishDifference.seconds,
      differenceUnknown: finishDifference.unknown,
      insidePlannedRange:
        finishFromLow.seconds === null || finishToHigh.seconds === null
          ? null
          : finishFromLow.seconds >= 0 && finishToHigh.seconds >= 0,
      insidePlannedRangeUnknown: finishFromLow.unknown || finishToHigh.unknown,
      cutoff: planned?.finishCutoff ?? null,
      plannedCutoffMarginSeconds: finishPlannedMargin.seconds,
      plannedCutoffMarginUnknown: finishPlannedMargin.unknown,
      actualCutoffMarginSeconds: finishActualMargin.seconds,
      cutoffMarginUnknown: finishActualMargin.unknown,
    },
    startedSeconds: startSeconds,
    clockChange,
    elapsedSeconds:
      startSeconds !== null && finishedSeconds !== null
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
