import {
  safeResultsUrl,
  type RaceReview,
  type RaceResultSummary,
  type ResultDesignation,
} from '@athlete-panel/contracts';
import { instantAtLocalTime, isRepeatedLocalTime, isSkippedLocalTime } from './race-local-time';

import { currentEvidence, publishedSummary } from './result-evidence';

export function raceStatus(review?: RaceReview) {
  switch (review?.outcome) {
    case 'finished':
      return 'finished';
    case 'didNotStart':
      return 'dns';
    case 'didNotFinish':
    case 'stoppedAtStation':
    case 'missedCutoff':
      return 'dnf';
    default:
      return 'unknown';
  }
}

function clock(value: string) {
  return Number(value.slice(0, 2)) * 3600 + Number(value.slice(3)) * 60;
}

// Legacy reviews hold wall clocks, not an official chip time. Avoid ambiguous DST intervals.
export function reviewedRaceSeconds(review?: RaceReview) {
  if (!review?.startedAt || !review.finishedAt || review.outcome !== 'finished') return null;
  const { raceDate, timezone, finishedAt } = review;
  const start = clock(review.startedAt),
    end = clock(finishedAt.time) + 86400 * finishedAt.dayOffset;
  if (
    [start, end].some(
      (t) =>
        isRepeatedLocalTime(raceDate, t, timezone) || isSkippedLocalTime(raceDate, t, timezone),
    )
  )
    return null;
  const began = instantAtLocalTime(raceDate, start, timezone);
  const ended = instantAtLocalTime(raceDate, end, timezone);
  // Clocks populated from a watch are minute-rounded. Retain the original recording precision.
  const a = review.activity;
  if (a && a.durationSeconds !== null) {
    const recorded = Date.parse(a.startedAt);
    if (
      Math.floor(recorded / 60000) === began / 60000 &&
      Math.floor((recorded + a.durationSeconds * 1000) / 60000) === ended / 60000
    )
      return null;
  }
  return ended > began ? (ended - began) / 1000 : null;
}

// These checks also run against the merged review after a partial update.
export function resultProblem(r: Partial<RaceReview>) {
  for (const [rank, size] of [
    ['overallRank', 'overallFieldSize'],
    ['genderRank', 'genderFieldSize'],
    ['categoryRank', 'categoryFieldSize'],
  ] as const) {
    if (r[rank] != null && r[size] != null && r[rank] > r[size])
      return { field: rank, message: 'Place cannot exceed the corresponding field size.' };
  }
  if (r.outcome !== 'finished') {
    for (const field of [
      'officialSeconds',
      'overallRank',
      'categoryRank',
      'overallFieldSize',
      'categoryFieldSize',
      'genderRank',
      'genderFieldSize',
      'genderLabel',
      'categoryLabel',
      'winnerGapSeconds',
      'raceScore',
      'scoreProvider',
    ] as const)
      if (r[field] != null)
        return {
          field,
          message:
            'Only a finish can have an official time or placing. Clear this value or choose Finished.',
        };
  }
  if (
    r.partialDistanceMeters != null &&
    !['didNotFinish', 'missedCutoff', 'stoppedAtStation'].includes(r.outcome ?? '')
  )
    return {
      field: 'partialDistanceMeters',
      message: 'Partial distance requires a DNF, a stop or a missed cutoff.',
    };
  if (r.outcome === 'didNotStart' && r.startedAt)
    return { field: 'startedAt', message: 'A race that did not start has no start time.' };
  if (r.outcome !== 'finished' && r.finishedAt)
    return { field: 'finishedAtTime', message: 'A finish time goes with finished.' };
  return null;
}

export function snapshotTiming(r: RaceReview) {
  if (!r.planned) return null;
  const frozen = Date.parse(r.planned.frozenAt);
  const localStart = r.startedAt ?? r.planned.startTime;
  const day = instantAtLocalTime(r.raceDate, 0, r.timezone);
  if (frozen < day) return 'beforeStart';
  if (frozen >= instantAtLocalTime(r.raceDate, 86400, r.timezone)) return 'afterStart';
  if (!localStart) return 'unknown';
  const seconds = clock(localStart);
  if (
    isRepeatedLocalTime(r.raceDate, seconds, r.timezone) ||
    isSkippedLocalTime(r.raceDate, seconds, r.timezone)
  )
    return 'unknown';
  return frozen < instantAtLocalTime(r.raceDate, seconds, r.timezone)
    ? 'beforeStart'
    : 'afterStart';
}

export function resultSummary(
  r?: RaceReview,
  published = false,
  designation?: ResultDesignation,
): RaceResultSummary {
  const snapshot = r ? snapshotTiming(r) : null;
  const plan = r?.planned;
  const privateSource =
    !published &&
    r?.resultsUrl &&
    currentEvidence(r).some((e) => e.source !== 'owner' && !!e.values.resultsUrl);
  const resultsUrl = privateSource ? null : safeResultsUrl(r?.resultsUrl);
  return {
    outcome: r?.outcome ?? null,
    officialSeconds: r?.officialSeconds ?? null,
    overallRank: r?.overallRank ?? null,
    overallFieldSize: r?.overallFieldSize ?? null,
    categoryRank: r?.categoryRank ?? null,
    categoryFieldSize: r?.categoryFieldSize ?? null,
    resultsUrl,
    ...(r?.resultsUrl && !resultsUrl && { resultsUrlWithheld: true as const }),
    ...(published && publishedSummary(r, designation)),
    partialDistanceMeters: r?.partialDistanceMeters ?? null,
    snapshot,
    forecastSeconds:
      snapshot === 'beforeStart' && plan?.estimate
        ? plan.estimate.seconds +
          plan.stations.reduce((seconds, s) => seconds + (s.beyondCourse ? 0 : s.stopSeconds), 0)
        : null,
  };
}
