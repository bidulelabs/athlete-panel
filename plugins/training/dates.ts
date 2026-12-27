import {
  dateSchema,
  includesAgentDate,
  type AgentDates,
  type Plan,
  type Schedule,
  type Workout,
} from '@athlete-panel/contracts';

/** Floating dates are calculated in UTC; no viewer/server timezone participates. */
export function addDays(date: string, days: number): string {
  dateSchema.parse(date);
  if (!Number.isSafeInteger(days)) throw new Error('Day offset must be an integer.');
  const result = new Date(`${date}T12:00:00.000Z`);
  result.setUTCDate(result.getUTCDate() + days);
  return dateSchema.parse(result.toISOString().slice(0, 10));
}

export function formatDateInTimeZone(instant: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(instant);
  const part = (type: 'year' | 'month' | 'day') => parts.find((item) => item.type === type)!.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}

function offsetMilliseconds(instant: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(instant);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((item) => item.type === type)!.value);
  const wallClockAsUtc = Date.UTC(
    part('year'),
    part('month') - 1,
    part('day'),
    part('hour'),
    part('minute'),
    part('second'),
  );
  return wallClockAsUtc - instant;
}

export function instantsOfWallClock(
  date: string,
  secondsAfterMidnight: number,
  timeZone: string,
): { earliest: number; latest: number } | null {
  const wallClockAsUtc = Date.parse(`${date}T00:00:00.000Z`) + secondsAfterMidnight * 1000;
  const dayMilliseconds = 86400000;
  const offsetsAroundTheDay = new Set([
    offsetMilliseconds(wallClockAsUtc - dayMilliseconds, timeZone),
    offsetMilliseconds(wallClockAsUtc + dayMilliseconds, timeZone),
  ]);
  const instants = [...offsetsAroundTheDay]
    .map((offset) => wallClockAsUtc - offset)
    .filter((instant) => wallClockAsUtc - instant === offsetMilliseconds(instant, timeZone));
  if (instants.length === 0) return null;
  return { earliest: Math.min(...instants), latest: Math.max(...instants) };
}

export function todayInTimeZone(timeZone = 'UTC') {
  return formatDateInTimeZone(new Date(), timeZone);
}

export function scheduleDate(schedule: Schedule, plans: readonly Plan[]): string | null {
  if (schedule.kind === 'independent') return schedule.date;
  const plan = plans.find((candidate) => candidate.id === schedule.planId);
  return plan?.startDate ? addDays(plan.startDate, schedule.day - 1) : null;
}

export function effectiveDate(
  item: Pick<Workout, 'schedule'> | Schedule,
  plans: readonly Plan[],
): string | null {
  return scheduleDate('schedule' in item ? item.schedule : item, plans);
}

/** Sharing a whole workout requires both its prescription and its recorded day. */
export function workoutInWindow(
  workout: Pick<Workout, 'schedule' | 'completion'>,
  plans: readonly Plan[],
  dates: AgentDates,
) {
  return (
    includesAgentDate(dates, effectiveDate(workout, plans)) &&
    (!workout.completion || includesAgentDate(dates, workout.completion.performedDate))
  );
}

export function activityLocalDate(startedAt: string, offsetSeconds: number): string {
  const milliseconds = Date.parse(startedAt);
  if (
    !Number.isFinite(milliseconds) ||
    !Number.isFinite(offsetSeconds) ||
    Math.abs(offsetSeconds) > 86400
  )
    throw new Error('Invalid activity timestamp or offset.');
  return dateSchema.parse(new Date(milliseconds + offsetSeconds * 1000).toISOString().slice(0, 10));
}

export function mondayOf(date: string): string {
  dateSchema.parse(date);
  const weekday = new Date(`${date}T12:00:00Z`).getUTCDay();
  return addDays(date, -((weekday + 6) % 7));
}

export function distanceToMeters(value: number, units: 'metric' | 'imperial'): number {
  if (!Number.isFinite(value) || value < 0)
    throw new Error('Distance must be a finite nonnegative number.');
  return value * (units === 'imperial' ? 1609.344 : 1000);
}

export function distanceFromMeters(value: number, units: 'metric' | 'imperial'): number {
  if (!Number.isFinite(value) || value < 0)
    throw new Error('Distance must be a finite nonnegative number.');
  return value / (units === 'imperial' ? 1609.344 : 1000);
}
