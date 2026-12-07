import type { CourseSection, RacePlan, RacePoint } from '@athlete-panel/contracts';
import { duration, elevation } from '@athlete-panel/ui';
import type { StopArrival } from './race-day';
import { terrainKind, type TerrainKind } from './terrain-sections';

export const terrainNames = ['Smooth', 'Stony', 'Mountain', 'Rocky', 'Scrambling'];
const terrainKindNames: Record<TerrainKind, string> = {
  climb: 'Climb',
  descent: 'Descent',
  flat: 'Flat or rolling',
};
export const sectionKindName = ({
  ascentMeters,
  descentMeters,
  fromMeters,
  toMeters,
}: CourseSection) =>
  ascentMeters === null || descentMeters === null
    ? null
    : terrainKindNames[terrainKind(ascentMeters - descentMeters, toMeters - fromMeters)];
export const slopeBands = [
  { key: 'down-steep', name: 'Steep downhill', range: 'below −10%' },
  { key: 'down', name: 'Downhill', range: '−10 to −3%' },
  { key: 'flat', name: 'Flat', range: '−3 to 3%' },
  { key: 'up', name: 'Uphill', range: '3 to 10%' },
  { key: 'up-steep', name: 'Steep uphill', range: 'above 10%' },
];
export type SlopeBandKey = 'down-steep' | 'down' | 'flat' | 'up' | 'up-steep';
export function slopeBandKey(slope: number): SlopeBandKey;
export function slopeBandKey(slope: number | null): SlopeBandKey | 'unknown';
export function slopeBandKey(slope: number | null) {
  return slope === null
    ? 'unknown'
    : slope < -10
      ? 'down-steep'
      : slope < -3
        ? 'down'
        : slope <= 3
          ? 'flat'
          : slope <= 10
            ? 'up'
            : 'up-steep';
}
export const slopeColor = (slope: number | null) => `var(--race-${slopeBandKey(slope)})`;
export function slopeStripGradient(
  points: { distanceMeters: number; slopePercent: number | null }[],
  totalMeters: number,
) {
  if (!points.length || totalMeters <= 0) return null;
  const runs: { color: string; end: number }[] = [];
  points.forEach((point, index) => {
    const end =
      index < points.length - 1
        ? (point.distanceMeters + points[index + 1]!.distanceMeters) / 2
        : totalMeters;
    const color = slopeColor(point.slopePercent);
    if (runs.at(-1)?.color === color) runs.at(-1)!.end = end;
    else runs.push({ color, end });
  });
  const stops = runs.map(({ color, end }, index) => {
    const start = index ? runs[index - 1]!.end : 0;
    return `${color} ${(start / totalMeters) * 100}%, ${color} ${(end / totalMeters) * 100}%`;
  });
  return `linear-gradient(to right, ${stops.join(', ')})`;
}
export function finishTime(seconds: number | null | undefined) {
  if (seconds === null || seconds === undefined) return 'Not available';
  const minutes = Math.round(seconds / 60);
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m`;
}
export const elevationLabel = (meters: number | null, units: string) =>
  meters === null ? 'Unknown' : elevation(meters, units);
export const routeViewSize = 320;
const routeDrawingSize = 260;
export function mercatorY(latitude: number) {
  return (Math.asinh(Math.tan((latitude * Math.PI) / 180)) * 180) / Math.PI;
}
export function projectRoute(points: RacePoint[]) {
  let longitude = points[0]?.longitude ?? 0;
  const projected = points.map((p, i) => {
    if (i) longitude += ((p.longitude - points[i - 1]!.longitude + 540) % 360) - 180;
    return { x: longitude, y: -mercatorY(p.latitude) };
  });
  const minX = Math.min(...projected.map((p) => p.x)),
    maxX = Math.max(...projected.map((p) => p.x));
  const minY = Math.min(...projected.map((p) => p.y)),
    maxY = Math.max(...projected.map((p) => p.y));
  return {
    projected,
    centerX: (minX + maxX) / 2,
    centerY: (minY + maxY) / 2,
    scale: routeDrawingSize / Math.max(maxX - minX, maxY - minY, 0.000001),
  };
}
export function routeCoordinates(points: RacePoint[]) {
  const { projected, centerX, centerY, scale } = projectRoute(points);
  return projected.map((p) => ({
    x: routeViewSize / 2 + (p.x - centerX) * scale,
    y: routeViewSize / 2 + (p.y - centerY) * scale,
  }));
}
export function clockTime(secondsAfterRaceDayMidnight: number) {
  const minutes = Math.round(secondsAfterRaceDayMidnight / 60);
  const days = Math.floor(minutes / 1440);
  const time = `${String(Math.floor((minutes % 1440) / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
  return days ? `${time} +${days} day${days === 1 ? '' : 's'}` : time;
}
export function arrivalBounds(arrival: StopArrival) {
  if (arrival.timeOfDay)
    return {
      low: clockTime(arrival.timeOfDay.lowSeconds),
      high: clockTime(arrival.timeOfDay.highSeconds),
    };
  if (arrival.fromStart)
    return {
      low: finishTime(arrival.fromStart.lowSeconds),
      high: finishTime(arrival.fromStart.highSeconds),
    };
  return null;
}
export function arrivalRangeLabel(arrival: StopArrival) {
  const bounds = arrivalBounds(arrival);
  if (!bounds) return null;
  return {
    range: `${bounds.low}–${bounds.high}`,
    aim: arrival.timeOfDay ? `aim ${clockTime(arrival.timeOfDay.seconds)}` : 'after the start',
  };
}
export function cutoffMarginText(arrival: Pick<StopArrival, 'cutoffMarginSeconds'>) {
  const margin = arrival.cutoffMarginSeconds;
  if (margin === null) return null;
  return margin >= 0 ? `${duration(margin)} margin` : `${duration(-margin)} after the cutoff`;
}
export const signedPercent = (percent: number) => `${percent > 0 ? '+' : ''}${percent} %`;
export const effortAndWeatherText = (plan?: Pick<RacePlan, 'effortPercent' | 'weatherPercent'>) =>
  !plan || (plan.effortPercent === 0 && plan.weatherPercent === 0)
    ? null
    : `Effort ${signedPercent(plan.effortPercent)} · weather ${signedPercent(plan.weatherPercent)} (your assumption)`;
