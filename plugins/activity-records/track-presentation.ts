import type { ActivityTrack, TrackSeries, TrackSeriesKey } from '@athlete-panel/contracts';

/**
 * Turning one recording into something a reader can follow.
 * [Activity track charts](../../docs/features/activity-track-charts.md)
 *
 * Everything here is pure: the same recording, axis and selection always give the same figure.
 * That is what lets the numbers beside a chart be tested without a browser.
 */

export const plotWidth = 1000;
export const plotHeight = 220;
export const lanePlotHeight = 120;

export type Axis = 'time' | 'distance';
export type Layout = 'overlay' | 'stacked';

type SeriesLook = {
  key: TrackSeriesKey;
  name: string;
  unit: (units: string) => string;
  /** How a single reading is written beside the cursor. */
  value: (value: number, units: string) => string;
  /** Converted for drawing, so an imperial axis is not a metric line relabelled. */
  display: (value: number, units: string) => number;
  axis: 'left' | 'right';
  /** Elevation reads as ground under the line rather than as another measurement. */
  fill: boolean;
};

const imperial = (units: string) => units === 'imperial';
const kmh = (mps: number) => mps * 3.6;
const mph = (mps: number) => mps * 2.236936;

export const seriesLooks: Record<TrackSeriesKey, SeriesLook> = {
  speed: {
    key: 'speed',
    name: 'Speed',
    unit: (units) => (imperial(units) ? 'mph' : 'km/h'),
    value: (value, units) =>
      `${(imperial(units) ? mph(value) : kmh(value)).toFixed(1)} ${imperial(units) ? 'mph' : 'km/h'}`,
    display: (value, units) => (imperial(units) ? mph(value) : kmh(value)),
    axis: 'left',
    fill: false,
  },
  heartRate: {
    key: 'heartRate',
    name: 'Heart rate',
    unit: () => 'bpm',
    value: (value) => `${Math.round(value)} bpm`,
    display: (value) => value,
    axis: 'right',
    fill: false,
  },
  power: {
    key: 'power',
    name: 'Power',
    unit: () => 'W',
    value: (value) => `${Math.round(value)} W`,
    display: (value) => value,
    axis: 'right',
    fill: false,
  },
  cadence: {
    key: 'cadence',
    name: 'Cadence',
    unit: () => 'rpm',
    value: (value) => `${Math.round(value)} rpm`,
    display: (value) => value,
    axis: 'right',
    fill: false,
  },
  elevation: {
    key: 'elevation',
    name: 'Elevation',
    unit: (units) => (imperial(units) ? 'ft' : 'm'),
    value: (value, units) =>
      imperial(units) ? `${Math.round(value * 3.28084)} ft` : `${Math.round(value)} m`,
    display: (value, units) => (imperial(units) ? value * 3.28084 : value),
    axis: 'left',
    fill: true,
  },
};

/** The order the chart draws and lists series in, whatever order the server sent them. */
export const seriesOrder: TrackSeriesKey[] = [
  'speed',
  'power',
  'heartRate',
  'cadence',
  'elevation',
];

export const orderedSeries = (track: ActivityTrack) =>
  seriesOrder.flatMap((key) => track.series.filter((series) => series.key === key));

/** Every series the recording could carry, so a missing one can be named rather than hidden. */
export function seriesChips(track: ActivityTrack) {
  return seriesOrder.map((key) => ({
    key,
    name: seriesLooks[key].name,
    series: track.series.find((series) => series.key === key) ?? null,
  }));
}

export type Selection = { from: number; to: number };

/** The points a selection covers, as indexes into the drawn grid. */
export function selectionSlice(track: ActivityTrack, selection: Selection | null) {
  const points = track.series[0]?.values.length ?? track.distanceMeters?.length ?? 0;
  if (!selection || points === 0) return { from: 0, to: points };
  const from = Math.max(0, Math.min(points - 1, Math.floor(selection.from * points)));
  const to = Math.max(from + 1, Math.min(points, Math.ceil(selection.to * points)));
  return { from, to };
}

/**
 * A series as the reader sees it right now: the figures follow a selection when there is one,
 * and otherwise come straight from the server, which measured them over the whole recording
 * rather than over the drawn points.
 */
export type ReadSeries = {
  series: TrackSeries;
  average: number | null;
  maximum: number | null;
  minimum: number | null;
  /** True while the figures are read off the drawn points rather than the whole recording. */
  fromSelection: boolean;
};

export function readSeries(series: TrackSeries, slice: { from: number; to: number } | null) {
  if (!slice) return { series, ...series, fromSelection: false } satisfies ReadSeries;
  const values = series.values
    .slice(slice.from, slice.to)
    .filter((value): value is number => value !== null);
  if (!values.length)
    return { series, average: null, maximum: null, minimum: null, fromSelection: true };
  const total = values.reduce((sum, value) => sum + value, 0);
  const decimals = series.key === 'speed' ? 2 : series.key === 'elevation' ? 1 : 0;
  const round = (value: number) => Number(value.toFixed(decimals));
  return {
    series,
    average: round(total / values.length),
    maximum: round(Math.max(...values)),
    minimum: round(Math.min(...values)),
    fromSelection: true,
  };
}

/** The range a line is drawn against, padded so a flat line is not a line on the floor. */
export function seriesScale(values: readonly (number | null)[], zeroFloor: boolean) {
  const readings = values.filter((value): value is number => value !== null);
  if (!readings.length) return { low: 0, high: 1 };
  const lowest = Math.min(...readings);
  const highest = Math.max(...readings);
  if (highest === lowest) return { low: lowest - 1, high: highest + 1 };
  const padding = (highest - lowest) * 0.08;
  return { low: zeroFloor ? Math.min(0, lowest) : lowest - padding, high: highest + padding };
}

/**
 * The x of each drawn point, from 0 to 1.
 *
 * On the time axis the points are evenly spaced, because the grid is evenly spaced in time. On
 * the distance axis they are not: a rider stopped at a junction puts many samples at one metre,
 * and spreading them evenly would stretch that junction across the chart.
 */
export function axisPositions(track: ActivityTrack, axis: Axis): number[] {
  const points = track.series[0]?.values.length ?? track.distanceMeters?.length ?? 0;
  if (axis === 'time' || !track.distanceMeters)
    return Array.from({ length: points }, (_, index) => (points < 2 ? 0 : index / (points - 1)));
  let furthest = 0;
  const travelled = track.distanceMeters.map((value) => {
    if (value !== null && value >= furthest) furthest = value;
    return furthest;
  });
  const total = travelled.at(-1) ?? 0;
  return travelled.map((value) => (total > 0 ? value / total : 0));
}

/** A line, broken wherever the sensor said nothing, so a dropout is a gap and not a shortcut. */
export function linePath(
  values: readonly (number | null)[],
  positions: readonly number[],
  scale: { low: number; high: number },
  height: number,
) {
  const span = scale.high - scale.low || 1;
  let path = '';
  let open = false;
  values.forEach((value, index) => {
    if (value === null) {
      open = false;
      return;
    }
    const x = (positions[index] ?? 0) * plotWidth;
    const y = height - ((value - scale.low) / span) * height;
    path += `${open ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`;
    open = true;
  });
  return path;
}

/** The same line closed to the floor, for elevation, which reads as ground rather than a trace. */
export function areaPath(
  values: readonly (number | null)[],
  positions: readonly number[],
  scale: { low: number; high: number },
  height: number,
) {
  const line = linePath(values, positions, scale, height);
  if (!line) return '';
  const drawn = values.flatMap((value, index) => (value === null ? [] : [positions[index] ?? 0]));
  const first = (drawn[0] ?? 0) * plotWidth;
  const last = (drawn.at(-1) ?? 0) * plotWidth;
  return `${line}L${last.toFixed(1)} ${height}L${first.toFixed(1)} ${height}Z`;
}

export function clockTime(seconds: number) {
  const total = Math.max(0, Math.round(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = String(Math.floor((total % 3600) / 60)).padStart(2, '0');
  const rest = String(total % 60).padStart(2, '0');
  return hours ? `${hours}:${minutes}:${rest}` : `${minutes}:${rest}`;
}

/** A duration in the words the rest of the application uses for one. */
export function spanLabel(seconds: number) {
  const total = Math.max(0, Math.round(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  if (!hours && !minutes) return `${total % 60}s`;
  if (!hours) return total % 60 ? `${minutes}m ${total % 60}s` : `${minutes}m`;
  return `${hours}h ${String(minutes).padStart(2, '0')}m`;
}

/** Where the cursor sits, in each of the ways a reader asks about it. */
export function cursorFacts(track: ActivityTrack, index: number, positions: readonly number[]) {
  const travelled = track.distanceMeters?.[index] ?? null;
  return {
    index,
    seconds: Math.round(index * track.sampleSeconds),
    distanceMeters: travelled,
    left: (positions[index] ?? 0) * 100,
  };
}

/** The drawn point nearest a fraction across the plot, on whichever axis is in use. */
export function nearestIndex(positions: readonly number[], fraction: number) {
  if (!positions.length) return 0;
  let best = 0;
  let bestGap = Infinity;
  positions.forEach((position, index) => {
    const gap = Math.abs(position - fraction);
    if (gap < bestGap) {
      bestGap = gap;
      best = index;
    }
  });
  return best;
}

/** Where a point of the recording sits along the stored route, placed by distance travelled. */
export function routeIndexAt(
  route: ActivityTrack['route'],
  distanceMeters: number | null,
): number | null {
  if (!route?.length || distanceMeters === null) return null;
  let best = 0;
  let bestGap = Infinity;
  route.forEach((point, index) => {
    const gap = Math.abs(point.distanceMeters - distanceMeters);
    if (gap < bestGap) {
      bestGap = gap;
      best = index;
    }
  });
  return best;
}

/** The zone names this application reads power zones in, from the recovery end up. */
export const powerZoneNames = [
  'Active recovery',
  'Endurance',
  'Tempo',
  'Threshold',
  'VO₂ max',
  'Anaerobic',
  'Neuromuscular',
];

export function powerZoneRange(bounds: readonly number[], index: number) {
  const lower = bounds[index - 1];
  const upper = bounds[index];
  if (lower === undefined) return `≤ ${upper} W`;
  return upper === undefined ? `> ${lower} W` : `${lower + 1}–${upper} W`;
}
