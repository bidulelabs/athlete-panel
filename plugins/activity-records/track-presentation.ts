import type {
  ActivityTrack,
  TrackLap,
  TrackSeries,
  TrackSeriesKey,
} from '@athlete-panel/contracts';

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
export const overviewPlotHeight = 48;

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

/** A stretch of the drawn grid, by inclusive index: what the chart is looking at. */
export type Range = { from: number; to: number };

export const trackPoints = (track: ActivityTrack) =>
  track.series[0]?.values.length ?? track.distanceMeters?.length ?? 0;

export const wholeTrack = (track: ActivityTrack): Range => ({
  from: 0,
  to: Math.max(0, trackPoints(track) - 1),
});

export const showsWholeTrack = (track: ActivityTrack, range: Range) =>
  range.from <= 0 && range.to >= trackPoints(track) - 1;

/** A range as `readSeries` wants it: the end is past the last point, the way a slice is. */
export const rangeSlice = (range: Range) => ({ from: range.from, to: range.to + 1 });

/**
 * Never zoom past the point where a line stops being a line. Twelve points is a dozen pixels
 * of recording either side of the cursor, which is as close as a drawn grid can usefully go.
 */
export const narrowestRange = 12;

/** A range held inside the recording, and never narrower than one worth drawing. */
export function clampRange(track: ActivityTrack, from: number, to: number): Range {
  return clampWithin(from, to, wholeTrack(track));
}

/**
 * The same, held inside a window the reader can see rather than inside the whole recording.
 *
 * A window has a floor: fewer points than that and there is nothing to draw. Widening a short
 * drag up to that floor has to push against something, and against the whole recording it
 * pushes straight out of the stretch the reader was looking at. Against the window they drew
 * on, a drag near its right edge grows backwards instead, and stays where they put it.
 */
function clampWithin(from: number, to: number, bounds: Range): Range {
  const span = bounds.to - bounds.from;
  if (span < narrowestRange) return { from: bounds.from, to: bounds.to };
  const width = Math.max(narrowestRange, Math.min(span, Math.round(to - from)));
  let start = Math.round(from);
  if (start < bounds.from) start = bounds.from;
  if (start + width > bounds.to) start = bounds.to - width;
  return { from: start, to: start + width };
}

/**
 * Where a fraction across the drawn plot falls on the whole recording's axis.
 *
 * A fraction of the plot is not a fraction of the samples. On the distance axis the points are
 * spaced by how far the rider had travelled, so the middle of a plot covering a climb and the
 * descent after it is nowhere near the middle sample. Every place a reader points at — the two
 * ends of a drag, the anchor a click zooms around — is read back through the axis they are
 * looking at, or the window lands on a different stretch of the ride from the one they chose.
 */
export function axisValueAt(axis: readonly number[], shown: Range, fraction: number) {
  const from = axis[shown.from] ?? 0;
  const to = axis[shown.to] ?? 1;
  return from + fraction * (to - from);
}

/**
 * The window between two places on the whole recording's axis.
 *
 * A stop leaves many samples at one distance, so a place on the distance axis can name a run
 * of them rather than one. A window's near end takes the first of that run and its far end the
 * last, or a drag that begins inside a stop reaches back behind where it began. `within` holds
 * the search to what the reader can see, which is right for a drag; a zoom out leaves it off,
 * because the point of it is to reach past the window.
 */
export function rangeBetween(
  track: ActivityTrack,
  axis: readonly number[],
  from: number,
  to: number,
  within?: Range,
): Range {
  return clampWithin(
    nearestIndex(axis, from, within),
    nearestIndex(axis, to, within, 'last'),
    within ?? wholeTrack(track),
  );
}

/**
 * What a drag of the navigation strip holds on to: the axis it began on, and how wide the
 * window was then.
 *
 * Which axis is effective depends on the window, and a drag moves the window. Chosen afresh
 * on every pointer event, a window being dragged out of a stop would switch from the clock to
 * distance, and the next pixel back to the clock, so it would flicker between two places
 * instead of following the pointer. A gesture keeps what it started with until it ends.
 */
export type WindowGrip = { axis: readonly number[]; span: number };

export function gripWindow(axis: readonly number[], shown: Range): WindowGrip {
  return { axis, span: axisValueAt(axis, shown, 1) - axisValueAt(axis, shown, 0) };
}

/** Where a window lands when a drag of the strip puts its middle at this place on the axis. */
export function panWindow(track: ActivityTrack, grip: WindowGrip, centre: number): Range {
  return rangeBetween(track, grip.axis, centre - grip.span / 2, centre + grip.span / 2);
}

/**
 * The stretch of route a window picks out, or nothing when it picks none out.
 *
 * The map answers a window by dimming the rest of the route. That only means something when
 * there is a rest: on the whole ride, dimming everything to highlight everything just says the
 * route is dim. A window the odometer stood still through — a reader zoomed into a stop — has
 * both ends at one distance and no stretch between them, so the map is left alone there too.
 */
export function framedRoute(track: ActivityTrack, shown: Range) {
  if (!track.distanceMeters || showsWholeTrack(track, shown)) return null;
  const fromMeters = track.distanceMeters[shown.from] ?? null;
  const toMeters = track.distanceMeters[shown.to] ?? null;
  if (fromMeters === null || toMeters === null || toMeters <= fromMeters) return null;
  return { fromMeters, toMeters };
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

/**
 * The range a line is drawn against, padded so a flat line is not a line on the floor.
 *
 * Ground gets more room beneath it than a trace does, so the fill reads as a hillside rather
 * than as a band stuck to the bottom of the frame. What it must not get is a floor of nought:
 * a ride between 417 and 684 metres drawn from sea level is a flat grey smear in the top third
 * of the plot, which says nothing about the climbing the rider actually did.
 */
export function seriesScale(values: readonly (number | null)[], ground: boolean) {
  const readings = values.filter((value): value is number => value !== null);
  if (!readings.length) return { low: 0, high: 1 };
  const lowest = Math.min(...readings);
  const highest = Math.max(...readings);
  if (highest === lowest) return { low: lowest - 1, high: highest + 1 };
  const span = highest - lowest;
  return { low: lowest - span * (ground ? 0.2 : 0.08), high: highest + span * 0.08 };
}

/**
 * The x of each drawn point, from 0 to 1.
 *
 * On the time axis the points are evenly spaced, because the grid is evenly spaced in time. On
 * the distance axis they are not: a rider stopped at a junction puts many samples at one metre,
 * and spreading them evenly would stretch that junction across the chart.
 */
export function axisPositions(track: ActivityTrack, axis: Axis, shown?: Range): number[] {
  const points = trackPoints(track);
  const range = shown ?? wholeTrack(track);
  const byTime = () => {
    const width = range.to - range.from;
    return Array.from({ length: points }, (_, index) =>
      width < 1 ? 0 : (index - range.from) / width,
    );
  };
  if (axis === 'time' || !track.distanceMeters) return byTime();
  let furthest = 0;
  const travelled = track.distanceMeters.map((value) => {
    if (value !== null && value >= furthest) furthest = value;
    return furthest;
  });
  const first = travelled[range.from] ?? 0;
  const width = (travelled[range.to] ?? first) - first;
  // A window the rider never moved through covers no distance. Spaced by distance those
  // samples would all land on one another and nothing a reader points at could tell them
  // apart; the clock still can, so inside a stop the plot falls back to time.
  if (width <= 0) return byTime();
  return travelled.map((value) => (value - first) / width);
}

/** The unbroken stretches of a series, as drawing coordinates, within the range on show. */
function runs(
  values: readonly (number | null)[],
  positions: readonly number[],
  scale: { low: number; high: number },
  height: number,
  shown?: Range,
) {
  const span = scale.high - scale.low || 1;
  const from = Math.max(0, shown?.from ?? 0);
  const to = Math.min(values.length - 1, shown?.to ?? values.length - 1);
  const drawn: { x: number; y: number }[][] = [];
  let run: { x: number; y: number }[] = [];
  for (let index = from; index <= to; index += 1) {
    const value = values[index];
    if (value === null || value === undefined) {
      if (run.length) drawn.push(run);
      run = [];
      continue;
    }
    run.push({
      x: (positions[index] ?? 0) * plotWidth,
      y: height - ((value - scale.low) / span) * height,
    });
  }
  if (run.length) drawn.push(run);
  return drawn;
}

const trace = (run: { x: number; y: number }[]) =>
  run
    .map((point, index) => `${index ? 'L' : 'M'}${point.x.toFixed(1)} ${point.y.toFixed(1)}`)
    .join('');

/** A line, broken wherever the sensor said nothing, so a dropout is a gap and not a shortcut. */
export function linePath(
  values: readonly (number | null)[],
  positions: readonly number[],
  scale: { low: number; high: number },
  height: number,
  shown?: Range,
) {
  return runs(values, positions, scale, height, shown).map(trace).join('');
}

/**
 * The same line closed to the floor, for elevation, which reads as ground rather than a trace.
 *
 * Each unbroken stretch is closed on its own base. Closing the whole broken line once leaves
 * the fill to run from the last stretch back to the first — the diagonal ghost that used to
 * cross the elevation profile of any ride the rider had paused.
 */
export function areaPath(
  values: readonly (number | null)[],
  positions: readonly number[],
  scale: { low: number; high: number },
  height: number,
  shown?: Range,
) {
  return runs(values, positions, scale, height, shown)
    .filter((run) => run.length > 1)
    .map(
      (run) =>
        `${trace(run)}L${run.at(-1)!.x.toFixed(1)} ${height}L${run[0]!.x.toFixed(1)} ${height}Z`,
    )
    .join('');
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
export function nearestIndex(
  positions: readonly number[],
  fraction: number,
  shown?: Range,
  tie: 'first' | 'last' = 'first',
) {
  if (!positions.length) return 0;
  const from = Math.max(0, shown?.from ?? 0);
  const to = Math.min(positions.length - 1, shown?.to ?? positions.length - 1);
  let best = from;
  let bestGap = Infinity;
  for (let index = from; index <= to; index += 1) {
    const gap = Math.abs((positions[index] ?? 0) - fraction);
    // Samples a rider stood still through share one place on the distance axis. Which of them
    // is meant depends on what is being asked for: the start of a window, or its end.
    if (gap < bestGap || (tie === 'last' && gap === bestGap)) {
      bestGap = gap;
      best = index;
    }
  }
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

/**
 * How a lap sat on the ground.
 *
 * The average gradient of a lap is its net climb over its distance, which is the one figure
 * that tells a col from a valley road: a lap can gain three hundred metres and give them all
 * back. Three percent is the line because a road lap rarely averages more — at five percent
 * almost nothing on a day in the hills would read as a climb at all.
 */
export const climbGradePercent = 3;

export type LapTerrain = 'climb' | 'flat' | 'descent';

export function lapGradePercent(lap: TrackLap) {
  if (lap.elevationChangeMeters === null || !lap.distanceMeters) return null;
  return Number(((lap.elevationChangeMeters / lap.distanceMeters) * 100).toFixed(1));
}

export function lapTerrain(lap: TrackLap): LapTerrain | null {
  const grade = lapGradePercent(lap);
  if (grade === null) return null;
  if (grade >= climbGradePercent) return 'climb';
  if (grade <= -climbGradePercent) return 'descent';
  return 'flat';
}
