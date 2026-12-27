import {
  gradeThresholds,
  intervalPath,
  splitPageSize,
  splitVersion,
  type RecordedSplit,
  type RecordingTraces,
  type RaceSplitsResult,
  type SplitComparison,
  type SplitPreset,
} from '@athlete-panel/contracts';
import { intervalCalculator } from './interval-stats';
import {
  gradeBand,
  measuredAxis,
  terrainCells,
  terrainSections,
  type Section,
} from './split-terrain';

const round = (v: number) => Math.round(v * 1000) / 1000;
const distance = (row: RecordedSplit) => row.toMeters - row.fromMeters;
function fixed(total: number, preset: Exclude<SplitPreset, 'terrain'>): Section[] {
  if (total <= 0) return [];
  const size = { km: 1000, '5km': 5000, mile: 1609.344, halves: total / 2 }[preset];
  const count = preset === 'halves' ? 2 : Math.max(1, Math.ceil((total - 0.000001) / size));
  return Array.from({ length: count }, (_, i) => ({
    from: i * size,
    to: i === count - 1 ? total : (i + 1) * size,
    kind: preset === 'halves' ? 'half' : 'distance',
    partial: (i + 1) * size - total > 0.000001,
  }));
}

function comparison(first: RecordedSplit, last: RecordedSplit, elapsed: boolean): SplitComparison {
  const firstValue = elapsed ? first.stats.elapsedSeconds : first.movingPaceSecondsPerKm!;
  const lastValue = elapsed ? last.stats.elapsedSeconds : last.movingPaceSecondsPerKm!;
  // Compare to the nearest second, the precision used by the pace display.
  const change = Math.round(lastValue) - Math.round(firstValue);
  return {
    firstId: first.id,
    firstInterval: first.interval,
    lastInterval: last.interval,
    firstOwnerPath: first.ownerPath,
    lastOwnerPath: last.ownerPath,
    lastId: last.id,
    firstValue,
    lastValue,
    change,
    basis: elapsed ? 'elapsedSeconds' : 'movingSecondsPerKm',
    direction: change === 0 ? 'even' : change > 0 ? 'slower' : 'faster',
    firstDistanceMeters: distance(first),
    lastDistanceMeters: distance(last),
    gradeBand: !elapsed ? first.gradeBand : null,
  };
}
function similar(a: RecordedSplit, b: RecordedSplit) {
  return (
    a.gradeBand !== null &&
    a.gradeBand === b.gradeBand &&
    Math.abs(a.meanGradePercent! - b.meanGradePercent!) <= 2
  );
}
function slopeComparison(rows: RecordedSplit[], kind: 'climb' | 'descent') {
  const eligible = rows.filter(
    (r) =>
      r.kind === kind && r.complete && r.movingPaceSecondsPerKm !== null && r.gradeBand !== null,
  );
  const first = eligible[0];
  if (!first) return null;
  const last = eligible
    .reverse()
    .find(
      (r) =>
        r !== first &&
        similar(first, r) &&
        Math.min(distance(first), distance(r)) >= 0.75 * Math.max(distance(first), distance(r)),
    );
  return last ? comparison(first, last, false) : null;
}

function splitProjection(trace: RecordingTraces, includeSensors: boolean) {
  const { recording, points } = trace;
  const { raceId, coverage } = recording;
  const { stamp } = recording.splitAccess!;
  const { axis, total, original, unlocatedGain, unlocatedLoss } = measuredAxis(points);
  const elapsedSeconds = points.at(-1)?.seconds ?? 0;
  const partialDistance =
    trace.partialDistance ||
    points.some(
      (p, i) =>
        i > 0 &&
        (p.breakBefore === 'gap' ||
          p.breakBefore === 'reset' ||
          !p.distanceKnown ||
          (p.breakBefore === 'pause' && p.meters !== points[i - 1]!.meters)),
    );
  const timer = !!coverage?.recordedPauses;
  const read = intervalCalculator(trace, timer, includeSensors && recording.splitAccess!.sensors);
  const intervalFor = ({ from, to }: Section) => ({
    axis: 'meters' as const,
    from: original(from),
    to: original(to),
  });
  const cells = terrainCells(points, axis);

  return {
    raceId,
    stamp,
    partialDistance,
    timer,
    read,
    intervalFor,
    cells,
    total,
    elapsedSeconds,
    unlocatedGain,
    unlocatedLoss,
  };
}
type Projection = ReturnType<typeof splitProjection>;

function gradientSummary({
  read,
  intervalFor,
  cells,
  total,
  elapsedSeconds,
  unlocatedGain,
  unlocatedLoss,
}: Projection) {
  const bands: RaceSplitsResult['bands'] = Array.from({ length: 8 }, (_, i) => ({
    band: i === 7 ? null : i,
    fromPercent: gradeThresholds[i - 1] ?? null,
    toPercent: i === 7 ? null : (gradeThresholds[i] ?? null),
    distanceMeters: 0,
    elapsedSeconds: 0,
    ascentMeters: i === 7 && unlocatedGain !== null ? round(unlocatedGain) : null,
    descentMeters: i === 7 && unlocatedLoss !== null ? round(unlocatedLoss) : null,
  }));
  for (const cell of cells) {
    const band = bands[cell.band ?? 7]!;
    const stats = read(intervalFor(cell))!;
    band.distanceMeters += cell.to - cell.from;
    band.elapsedSeconds += stats.elapsedSeconds - stats.excludedSeconds;
    bands[7]!.elapsedSeconds += stats.excludedSeconds;
    if (stats.ascentMeters !== null)
      band.ascentMeters = (band.ascentMeters ?? 0) + stats.ascentMeters;
    if (stats.descentMeters !== null)
      band.descentMeters = (band.descentMeters ?? 0) + stats.descentMeters;
  }
  if (!total) bands[7]!.elapsedSeconds = elapsedSeconds;
  return bands;
}
function completeTiming(stats: RecordedSplit['stats'], meters: number) {
  return (
    stats.gaps === 0 &&
    stats.elapsedSeconds > 0 &&
    stats.movingSeconds !== null &&
    stats.movingSeconds > 0 &&
    stats.distanceMeters !== null &&
    Math.abs(stats.distanceMeters - meters) < 0.001
  );
}

function sectionRows(
  { read, intervalFor, cells, raceId, stamp }: Projection,
  sections: Section[],
  name: SplitPreset,
) {
  let cumulative = 0,
    cellIndex = 0;
  const previous = new Map<number, RecordedSplit>();
  return sections.map((s, i): RecordedSplit => {
    const interval = intervalFor(s);
    const stats = read(interval)!;
    cumulative += stats.elapsedSeconds;
    const meters = s.to - s.from;
    const complete = completeTiming(stats, meters);
    while (cells[cellIndex] && cells[cellIndex]!.to <= s.from) cellIndex++;
    let known = true;
    for (let j = cellIndex; j < cells.length && cells[j]!.from < s.to; j++)
      if (cells[j]!.band === null) known = false;
    const grade =
      known && stats.ascentMeters !== null && stats.descentMeters !== null
        ? Number(((100 * (stats.ascentMeters - stats.descentMeters)) / meters).toFixed(7))
        : null;
    const vertical =
      s.kind === 'climb' ? stats.ascentMeters : s.kind === 'descent' ? stats.descentMeters : null;
    const row: RecordedSplit = {
      id: name + '-' + (i + 1),
      kind: s.kind,
      partial: s.partial,
      fromMeters: s.from,
      toMeters: s.to,
      interval,
      ownerPath: intervalPath(raceId, { stamp, interval }),
      stats,
      cumulativeElapsedSeconds: round(cumulative),
      complete,
      meanGradePercent: grade,
      gradeBand: gradeBand(grade),
      verticalMetersPerMovingHour:
        complete && vertical !== null ? round((3600 * vertical) / stats.movingSeconds!) : null,
      movingPaceSecondsPerKm: complete ? round((1000 * stats.movingSeconds!) / meters) : null,
      previousId: null,
      elapsedChangeSeconds: null,
    };
    if (complete && !s.partial && s.kind === 'distance' && row.gradeBand !== null) {
      const prior = previous.get(row.gradeBand);
      if (prior && similar(prior, row)) {
        row.previousId = prior.id;
        row.elapsedChangeSeconds =
          Math.round(stats.elapsedSeconds) - Math.round(prior.stats.elapsedSeconds);
      }
      previous.set(row.gradeBand, row);
    }
    return row;
  });
}

// The owner view, server and evidence replay use this same versioned projection.
// The chart axis may include a device delta across a gap. Never use that delta
// to set a split length. Map cuts back only for the existing interval reader.
export function calculateSplits(
  trace: RecordingTraces,
  preset: SplitPreset,
  includeSensors: boolean,
  page = 1,
): RaceSplitsResult {
  const projection = splitProjection(trace, includeSensors);
  const { raceId, stamp, total, elapsedSeconds, partialDistance, timer, cells } = projection;
  const bands = gradientSummary(projection);
  const { source, coverage } = trace.recording;
  const terrain = sectionRows(projection, terrainSections(cells), 'terrain');
  const halves = sectionRows(projection, fixed(total, 'halves'), 'halves');
  const rows =
    preset === 'halves'
      ? halves
      : preset === 'terrain'
        ? terrain
        : sectionRows(projection, fixed(total, preset), preset);
  const halfComparison =
    !partialDistance && halves.length === 2 && halves.every((h) => h.complete)
      ? comparison(halves[0]!, halves[1]!, true)
      : null;
  const climbs = slopeComparison(terrain, 'climb'),
    descents = slopeComparison(terrain, 'descent');
  const limitations = [
    'Recorded distance only. A partial recording or DNF does not represent a full course. Elapsed time includes stops.',
    'Grade is not technical difficulty. Runnable denotes terrain only. Time differences alone do not establish fatigue or hiking.',
    'Compare complete sections in the same grade band within 2 percentage points. Slopes use the first and last match within a 4:3 distance ratio.',
    ...(!total ? ['No measured distance.'] : []),
    ...(partialDistance
      ? ['Distance is incomplete. Interrupted edges contribute no distance.']
      : []),
    ...(!halfComparison ? ['Insufficient continuous distance or timing for both halves.'] : []),
    ...(!climbs ? ['No comparable pair of sustained climbs with moving time.'] : []),
    ...(!descents ? ['No comparable pair of sustained descents with moving time.'] : []),
    ...(bands[7]!.distanceMeters > 0
      ? ['Elevation is missing on some or all of this recording.']
      : []),
  ];
  return {
    version: splitVersion,
    raceId,
    stamp,
    source,
    format: coverage!.format,
    preset,
    page,
    nextPage: page * splitPageSize < rows.length ? page + 1 : null,
    totalRows: rows.length,
    measuredMeters: total,
    elapsedSeconds,
    partialDistance,
    excludedSeconds: round(rows.reduce((n, r) => n + r.stats.excludedSeconds, 0)),
    units: { distance: 'm', time: 's', grade: '%', pace: 's/km', verticalSpeed: 'm/moving h' },
    timing: 'elapsed including stops',
    pauseBasis: timer ? 'timer' : 'detected',
    rows: rows.slice((page - 1) * splitPageSize, page * splitPageSize),
    bands,
    halves: halfComparison,
    climbs,
    descents,
    limitations,
  };
}

// Cross-recording analysis needs the same unpaged ordinal IDs, including late
// climbs on long courses. Build the measured axis and stop detector only once.
export function comparisonSplits(trace: RecordingTraces, sensors: boolean) {
  const projection = splitProjection(trace, sensors);
  const { cells, total, partialDistance } = projection;
  return {
    partialDistance,
    terrain: sectionRows(projection, terrainSections(cells), 'terrain'),
    halves: sectionRows(projection, fixed(total, 'halves'), 'halves'),
    km: sectionRows(projection, fixed(total, 'km'), 'km'),
  };
}
