import {
  chartsSports,
  type ChartsBucket,
  type ChartsSummary,
  type Period,
  type Profile,
} from '@athlete-panel/contracts';
import { duration, elevation } from '@athlete-panel/ui';
import { targetRangeLabel, type MetricTotal } from '../training/public/shared';
import { addMetricTotals } from './metric-totals';

export type UnitSystem = Profile['units'];
export type WeekMark = 'partial' | 'missing' | null;

export type VolumeWeek = {
  startDate: string;
  endDate: string;
  inProgress: boolean;
  runningHours: number | null;
  otherSportsHours: number | null;
  recordedHours: number | null;
  plannedHours: number | null;
  targetHours: [number, number] | null;
  recordedSessionCount: number;
  plannedSessionCount: number;
  hoursMark: WeekMark;
  recordedLabel: string;
  runningLabel: string;
  otherSportsLabel: string;
  plannedLabel: string;
  targetLabel: string;
  runningElevation: number | null;
  otherSportsElevation: number | null;
  recordedElevation: number | null;
  targetElevation: [number, number] | null;
  elevationMark: WeekMark;
  elevationLoss: number | null;
  elevationLossMark: WeekMark;
  elevationLossLabel: string;
  recordedElevationLabel: string;
  runningElevationLabel: string;
  targetElevationLabel: string;
  runningClimb: string;
  races: string[];
};

export type VolumePhase = {
  name: string;
  firstIndex: number;
  lastIndex: number;
  targetText: string;
};

const feetPerMeter = 3.28084;
const metersPerMile = 1609.344;

export const elevationUnitLabel = (units: UnitSystem) => (units === 'imperial' ? 'ft' : 'm');
const climbUnitLabel = (units: UnitSystem) => (units === 'imperial' ? 'ft/mi' : 'm/km');

export const sessionCount = (measure: MetricTotal) => measure.knownCount + measure.missingCount;

const sumMeasures = (measures: MetricTotal[]) =>
  measures.reduce(addMetricTotals, { value: 0, knownCount: 0, missingCount: 0 });

const otherSportsMeasure = (bySport: ChartsBucket['recordedSecondsBySport']) =>
  sumMeasures(chartsSports.filter((sport) => sport !== 'running').map((sport) => bySport[sport]));

function markOf(measure: MetricTotal, upcoming: boolean): WeekMark {
  if (upcoming || sessionCount(measure) === 0) return null;
  if (measure.value === null) return 'missing';
  return measure.missingCount ? 'partial' : null;
}

function measureLabel(
  measure: MetricTotal,
  format: (value: number) => string,
  missingName: string,
  upcoming: boolean,
) {
  if (upcoming) return 'Upcoming';
  if (sessionCount(measure) === 0) return 'No sessions recorded';
  if (measure.value === null) return `${missingName} missing`;
  if (!measure.missingCount) return format(measure.value);
  return `${format(measure.value)} (${measure.missingCount} of ${sessionCount(measure)} sessions without ${missingName.toLowerCase()})`;
}

const knownValue = (measure: MetricTotal, upcoming: boolean) =>
  upcoming || sessionCount(measure) === 0 ? null : measure.value;

function elevationLossLabel(measure: MetricTotal, units: UnitSystem, upcoming: boolean) {
  if (upcoming) return 'Upcoming';
  if (sessionCount(measure) === 0) return 'No sessions recorded';
  if (measure.value === null) return 'Not measured';
  const knownLoss = elevation(measure.value, units);
  return measure.missingCount ? `${knownLoss} (partial)` : knownLoss;
}

function runningClimbLabel(climb: ChartsBucket['runningClimb'], units: UnitSystem) {
  if (!climb.sessionCount) return 'No running';
  if (!climb.measuredSessionCount) return 'Not measured';
  const value =
    units === 'imperial'
      ? (climb.elevationMeters * feetPerMeter) / (climb.distanceMeters / metersPerMile)
      : climb.elevationMeters / (climb.distanceMeters / 1000);
  const partial = climb.measuredSessionCount < climb.sessionCount ? ' (partial)' : '';
  return `${Math.round(value)} ${climbUnitLabel(units)}${partial}`;
}

export function volumeWeeks(
  summary: ChartsSummary,
  today: string,
  units: UnitSystem,
): VolumeWeek[] {
  const toUnits = (meters: number) => meters * (units === 'imperial' ? feetPerMeter : 1);
  return (summary.volume?.buckets ?? []).map((bucket) => {
    const upcoming = bucket.startDate > today;
    const otherSecondsMeasure = otherSportsMeasure(bucket.recordedSecondsBySport);
    const otherElevationMeasure = otherSportsMeasure(bucket.recordedElevationMetersBySport);
    const runningSeconds = bucket.recordedSecondsBySport.running;
    const runningElevationMeasure = bucket.recordedElevationMetersBySport.running;
    const totalElevation = sumMeasures(Object.values(bucket.recordedElevationMetersBySport));
    const elevationLossMeasure = bucket.recordedElevationLossMeters;
    const hours = (measure: MetricTotal) => {
      const seconds = knownValue(measure, upcoming);
      return seconds === null ? null : seconds / 3600;
    };
    const metersToUnits = (measure: MetricTotal) => {
      const meters = knownValue(measure, upcoming);
      return meters === null ? null : toUnits(meters);
    };
    const planned = bucket.plannedSeconds;
    return {
      startDate: bucket.startDate,
      endDate: bucket.endDate,
      inProgress: bucket.startDate <= today && today <= bucket.endDate,
      runningHours: hours(runningSeconds),
      otherSportsHours: hours(otherSecondsMeasure),
      recordedHours: hours(bucket.recordedSeconds),
      plannedHours:
        sessionCount(planned) === 0 || planned.value === null ? null : planned.value / 3600,
      targetHours: bucket.targetSeconds && [
        bucket.targetSeconds.min / 3600,
        bucket.targetSeconds.max / 3600,
      ],
      recordedSessionCount: upcoming ? 0 : sessionCount(bucket.recordedSeconds),
      plannedSessionCount: sessionCount(planned),
      hoursMark: markOf(bucket.recordedSeconds, upcoming),
      recordedLabel: measureLabel(bucket.recordedSeconds, duration, 'Duration', upcoming),
      runningLabel: measureLabel(runningSeconds, duration, 'Duration', upcoming),
      otherSportsLabel: measureLabel(otherSecondsMeasure, duration, 'Duration', upcoming),
      plannedLabel:
        sessionCount(planned) === 0
          ? 'No plan'
          : measureLabel(planned, duration, 'Duration', false),
      targetLabel: targetRangeLabel(bucket.targetSeconds, duration),
      runningElevation: metersToUnits(runningElevationMeasure),
      otherSportsElevation: metersToUnits(otherElevationMeasure),
      recordedElevation: metersToUnits(totalElevation),
      targetElevation: bucket.targetElevationMeters && [
        toUnits(bucket.targetElevationMeters.min),
        toUnits(bucket.targetElevationMeters.max),
      ],
      elevationMark: markOf(totalElevation, upcoming),
      elevationLoss: metersToUnits(elevationLossMeasure),
      elevationLossMark: markOf(elevationLossMeasure, upcoming),
      elevationLossLabel: elevationLossLabel(elevationLossMeasure, units, upcoming),
      recordedElevationLabel: measureLabel(
        totalElevation,
        (meters) => elevation(meters, units),
        'Elevation',
        upcoming,
      ),
      runningElevationLabel: measureLabel(
        runningElevationMeasure,
        (meters) => elevation(meters, units),
        'Elevation',
        upcoming,
      ),
      targetElevationLabel: targetRangeLabel(bucket.targetElevationMeters, (meters) =>
        elevation(meters, units),
      ),
      runningClimb: upcoming ? 'Upcoming' : runningClimbLabel(bucket.runningClimb, units),
      races: summary.races
        .filter((race) => race.date >= bucket.startDate && race.date <= bucket.endDate)
        .map((race) => race.title),
    };
  });
}

export function hasSessionsOrTargets(summary: ChartsSummary) {
  return (summary.volume?.buckets ?? []).some(
    (bucket) =>
      sessionCount(bucket.recordedSeconds) > 0 ||
      sessionCount(bucket.plannedSeconds) > 0 ||
      bucket.targetSeconds !== null ||
      bucket.targetElevationMeters !== null,
  );
}

const recordedOrMissing = (week: VolumeWeek) =>
  week.recordedHours === null ? week.recordedLabel.toLowerCase() : `${week.recordedLabel} recorded`;
const plannedOrMissing = (week: VolumeWeek) =>
  week.plannedHours === null ? week.plannedLabel.toLowerCase() : `${week.plannedLabel} planned`;

function weekSentence(opening: string, connector: 'against' | 'of', week: VolumeWeek) {
  if (week.recordedHours === null || week.plannedHours === null)
    return `${opening}: ${recordedOrMissing(week)}, ${plannedOrMissing(week)}.`;
  return connector === 'against'
    ? `${opening} ${week.recordedLabel} recorded against ${week.plannedLabel} planned.`
    : `${opening} ${week.recordedLabel} of ${week.plannedLabel}.`;
}

export function volumeHeadline(weeks: VolumeWeek[]) {
  const currentIndex = weeks.findIndex((week) => week.inProgress);
  if (currentIndex >= 0) {
    const current = weeks[currentIndex]!;
    const thisWeek = weekSentence('This week so far', 'of', current);
    const last = weeks[currentIndex - 1];
    return last ? `${weekSentence('Last week', 'against', last)} ${thisWeek}` : thisWeek;
  }
  const known = (hours: (number | null)[]) =>
    hours.some((value) => value !== null)
      ? duration(hours.reduce<number>((sum, value) => sum + (value ?? 0), 0) * 3600)
      : null;
  const recorded = known(weeks.map((week) => week.recordedHours));
  const planned = known(weeks.map((week) => week.plannedHours));
  const recordedSessionCount = weeks.reduce((sum, week) => sum + week.recordedSessionCount, 0);
  const plannedSessionCount = weeks.reduce((sum, week) => sum + week.plannedSessionCount, 0);
  const recordedText = recorded
    ? `${recorded} recorded`
    : recordedSessionCount
      ? 'recorded sessions without duration'
      : 'no sessions recorded';
  const plannedText = planned
    ? `${planned} planned`
    : plannedSessionCount
      ? 'planned sessions without duration'
      : 'no plan';
  return `Over these ${weeks.length} weeks: ${recordedText}, ${plannedText}.`;
}

export function volumePhases(periods: Period[], weeks: VolumeWeek[], buckets: ChartsBucket[]) {
  return periods.flatMap((period): VolumePhase[] => {
    const indexes = weeks.flatMap((week, index) =>
      period.startDate <= week.startDate && week.startDate <= period.endDate ? [index] : [],
    );
    if (!indexes.length) return [];
    const targets = indexes.flatMap((index) => buckets[index]!.targetSeconds ?? []);
    const low = Math.floor(Math.min(...targets.map((target) => target.min)) / 3600);
    const high = Math.ceil(Math.max(...targets.map((target) => target.max)) / 3600);
    return [
      {
        name: period.name,
        firstIndex: indexes[0]!,
        lastIndex: indexes.at(-1)!,
        targetText: targets.length ? `${low === high ? low : `${low} to ${high}`} h/week` : '',
      },
    ];
  });
}
