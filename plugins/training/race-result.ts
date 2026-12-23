import type { RaceReview } from '@athlete-panel/contracts';
import { instantAtLocalTime, isRepeatedLocalTime, isSkippedLocalTime } from './race-local-time';

export function raceStatus(review?: RaceReview) {
  switch (review?.outcome) {
    case 'finished':
      return 'finished';
    case 'didNotStart':
      return 'dns';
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
