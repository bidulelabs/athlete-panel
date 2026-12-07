import { distance, elevation } from '@athlete-panel/ui';
import type { RacePoint } from '@athlete-panel/contracts';
import { slopeBandKey, type SlopeBandKey } from './presentation';

const slopeBandMeters = 400;
const roundPercent = (value: number) => Number(value.toFixed(2));

export type CourseProfilePin = {
  label: string;
  leftPercent: number;
  topPercent: number | null;
  filled: boolean;
};

export type CourseProfile = {
  summary: string;
  description: string;
  elevationTicks: { label: string; topPercent: number }[];
  distanceTicks: { label: string; leftPercent: number }[];
  linePath: string;
  areaPath: string;
  pins: CourseProfilePin[];
  slopeBands: {
    leftPercent: number;
    widthPercent: number;
    band: SlopeBandKey;
  }[];
};

function distanceTickStep(totalInUnit: number) {
  return [1, 2, 5, 10, 20, 50, 100].find((step) => totalInUnit / step <= 6) ?? 200;
}

function elevationTickStep(range: number) {
  return range > 2400 ? 1000 : range > 1000 ? 500 : 200;
}

export function courseProfile({
  points,
  totalMeters,
  ascentMeters,
  stations,
  units,
}: {
  points: readonly RacePoint[];
  totalMeters: number;
  ascentMeters: number | null;
  stations: readonly { label: string; distanceMeters: number }[];
  units: string;
}): CourseProfile | null {
  const measured = points.filter((point) => point.elevationMeters !== null);
  if (measured.length < 2 || totalMeters <= 0) return null;
  const imperial = units === 'imperial';
  const heightFactor = imperial ? 3.28084 : 1;
  const heights = measured.map((point) => point.elevationMeters! * heightFactor);
  const lowest = Math.floor(Math.min(...heights) / 100) * 100;
  const highest = Math.max(lowest + 100, Math.ceil(Math.max(...heights) / 100) * 100);
  const left = (meters: number) => roundPercent((meters / totalMeters) * 100);
  const top = (height: number) => roundPercent((1 - (height - lowest) / (highest - lowest)) * 100);
  const stretches: RacePoint[][] = [];
  for (const [index, point] of points.entries()) {
    if (point.elevationMeters === null) continue;
    const previous = points[index - 1];
    const continues =
      previous && previous.elevationMeters !== null && previous.segment === point.segment;
    if (continues) stretches.at(-1)!.push(point);
    else stretches.push([point]);
  }
  const drawable = stretches.filter((stretch) => stretch.length > 1);
  if (drawable.length === 0) return null;
  const topAt = (meters: number) => {
    const stretch = drawable.find(
      (candidate) =>
        candidate[0]!.distanceMeters <= meters && meters <= candidate.at(-1)!.distanceMeters,
    );
    if (!stretch) return null;
    const next = stretch.findIndex((point) => point.distanceMeters >= meters);
    const after = stretch[next]!;
    const before = stretch[Math.max(next - 1, 0)]!;
    const span = after.distanceMeters - before.distanceMeters;
    const share = span === 0 ? 0 : (meters - before.distanceMeters) / span;
    const height =
      before.elevationMeters! + share * (after.elevationMeters! - before.elevationMeters!);
    return top(height * heightFactor);
  };
  const coordinates = (point: RacePoint) =>
    `${left(point.distanceMeters)} ${top(point.elevationMeters! * heightFactor)}`;
  const linePath = drawable
    .map((stretch) =>
      stretch.map((point, index) => `${index ? 'L' : 'M'}${coordinates(point)}`).join(' '),
    )
    .join(' ');
  const areaPath = drawable
    .map((stretch) => {
      const first = left(stretch[0]!.distanceMeters);
      const last = left(stretch.at(-1)!.distanceMeters);
      return `${stretch.map((point, index) => `${index ? 'L' : 'M'}${coordinates(point)}`).join(' ')} L${last} 100 L${first} 100 Z`;
    })
    .join(' ');
  const tickStep = elevationTickStep(highest - lowest);
  const elevationTicks = [];
  for (
    let value = (Math.floor(lowest / tickStep) + 1) * tickStep;
    value < highest;
    value += tickStep
  )
    elevationTicks.push({
      label: elevation(value / heightFactor, units),
      topPercent: top(value),
    });
  const unitMeters = imperial ? 1609.344 : 1000;
  const unitName = imperial ? 'mi' : 'km';
  const step = distanceTickStep(totalMeters / unitMeters);
  const distanceTicks = [];
  for (let value = 0; value * unitMeters <= totalMeters; value += step)
    distanceTicks.push({
      label: `${value} ${unitName}`,
      leftPercent: left(value * unitMeters),
    });
  const slopeRuns: {
    fromMeters: number;
    toMeters: number;
    band: SlopeBandKey;
  }[] = [];
  for (let fromMeters = 0; fromMeters < totalMeters; fromMeters += slopeBandMeters) {
    const toMeters = Math.min(fromMeters + slopeBandMeters, totalMeters);
    const slopes = points
      .filter((point) => point.distanceMeters >= fromMeters && point.distanceMeters < toMeters)
      .flatMap((point) => (point.slopePercent === null ? [] : [point.slopePercent]));
    if (slopes.length === 0) continue;
    const band = slopeBandKey(slopes.reduce((sum, slope) => sum + slope, 0) / slopes.length);
    const previous = slopeRuns.at(-1);
    if (previous && previous.band === band && previous.toMeters === fromMeters)
      previous.toMeters = toMeters;
    else slopeRuns.push({ fromMeters, toMeters, band });
  }
  const slopeBands = slopeRuns.map((run) => ({
    leftPercent: left(run.fromMeters),
    widthPercent: roundPercent(left(run.toMeters) - left(run.fromMeters)),
    band: run.band,
  }));
  const stationsOnCourse = stations.filter((station) => station.distanceMeters <= totalMeters);
  const pins: CourseProfilePin[] = [
    { label: 'S', meters: 0, filled: true },
    ...stationsOnCourse.map((station) => ({
      label: station.label,
      meters: station.distanceMeters,
      filled: false,
    })),
    { label: 'F', meters: totalMeters, filled: true },
  ].map(({ label, meters, filled }) => ({
    label,
    leftPercent: left(meters),
    topPercent: topAt(meters),
    filled,
  }));
  const totalLabel = distance(totalMeters, units);
  const summary =
    ascentMeters === null ? totalLabel : `${totalLabel} · ${elevation(ascentMeters, units)} up`;
  return {
    summary,
    description: `Course profile, ${summary}. Aid stations at ${stationsOnCourse.map((station) => distance(station.distanceMeters, units)).join(', ') || 'none'}.`,
    elevationTicks,
    distanceTicks,
    linePath,
    areaPath,
    pins,
    slopeBands,
  };
}
