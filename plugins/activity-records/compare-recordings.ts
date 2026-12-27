import {
  type ActivityComparison,
  type ActivityComparisonQuery,
  type ComparisonSensor,
  type ActivityInterval,
  type PerformancePair,
  type ComparisonRow,
  type PerformanceComparison,
  activityComparisonPath,
  comparisonVersion,
  sensorNames,
} from '@athlete-panel/contracts';
import { comparisonImproved } from '../training/public/shared';
import { change, timing, gradeBand } from './comparison-rows';
import { measureRecording, type RecordingInput } from './comparison-trace';
import { alignedSections, routeIndex } from './comparison-overlap';

type Measured = ReturnType<typeof measureRecording>;
type Status = ActivityComparison['matches'][number]['status'];
type Query = ActivityComparisonQuery;
export function activityBounds(q: Query, from: number) {
  return {
    axis: q.method === 'equal time' ? ('seconds' as const) : ('meters' as const),
    from: from + (q.window?.from ?? 0),
    to: from + (q.window?.to ?? q.length),
  };
}
function match(q: Query, a: Measured, b: Measured, duplicate: boolean): [Status, string | null] {
  const x = a.interval,
    y = b.interval;
  if (duplicate) return ['incompatible', 'Duplicate recording or overlapping clocks.'];
  if (x.sport !== q.sport || y.sport !== q.sport)
    return ['incompatible', 'Different or unresolved sport.'];
  const reason = x.exclusions[0] ?? y.exclusions[0];
  if (reason) return ['insufficient coverage', reason];
  if (x.protocolCoverage && y.protocolCoverage) return ['exact', null];
  if (q.method === 'confirmed section') {
    if (!a.geometry.length || !b.geometry.length)
      return ['insufficient coverage', 'Both sections need a continuous timed route.'];
    const section = (r: ActivityInterval) => ({
      interval: r.bounds,
      complete: true,
      partial: false,
      kind: 'distance' as const,
    });
    const first = routeIndex({ points: a.geometry }),
      second = routeIndex({ points: b.geometry });
    if (
      !alignedSections(first, second, false)(section(x), section(y)) ||
      !alignedSections(second, first, false)(section(y), section(x))
    )
      return ['incompatible', 'Ambiguous loop, interrupted route or no unique forward overlap.'];
  }
  if (q.method === 'similar gradient') {
    const g = x.gradePercent,
      h = y.gradePercent;
    if (g === null || h === null)
      return ['insufficient coverage', 'Complete elevation and distance required.'];
    if (Math.abs(g - h) > 2 || gradeBand(g) !== gradeBand(h) || Math.sign(g) !== Math.sign(h))
      return [
        'incompatible',
        'Different direction or grade band, or over two percentage points apart.',
      ];
    return ['approximate', null];
  }
  return ['exact', null];
}
const units = { power: 'W', heartRate: 'bpm', cadence: 'cycles/min' } as const;
function sensorChange(
  a: ActivityInterval,
  b: ActivityInterval,
  key: ComparisonSensor,
  reason: string | null,
) {
  const x = a.sensors[key],
    y = b.sensors[key];
  const adequate = (i: ActivityInterval, s: typeof x) =>
    i.stats && s && s.coveredSeconds >= 0.9 * i.stats.elapsedSeconds;
  return change(
    key,
    sensorNames[key],
    units[key],
    a.protocolCoverage ? 'verified protocol average' : 'time weighted',
    x?.mean ?? null,
    y?.mean ?? null,
    reason ??
      (key === 'power' && (x?.mean == null || y?.mean == null)
        ? 'Power needs a complete measured one-second grid or a verified benchmark average.'
        : adequate(a, x) && adequate(b, y)
          ? null
          : 'Less than 90% sensor coverage.'),
  );
}
function rows(q: Query, a: ActivityInterval, b: ActivityInterval, error: string | null) {
  const rows = timing(a.stats ?? undefined, b.stats ?? undefined, error);
  for (const r of rows) {
    const unavailable =
      error ??
      (['distance', 'pace', 'moving', 'stops'].includes(r.metric)
        ? (a.distanceExclusion ?? b.distanceExclusion)
        : null) ??
      (q.method === 'equal time' && ['elapsed', 'pace'].includes(r.metric)
        ? 'Fixed time. Compare distance or sensor averages.'
        : ['ascent', 'descent'].includes(r.metric) &&
            (a.gradePercent === null || b.gradePercent === null)
          ? 'Incomplete elevation or distance.'
          : null);
    if (unavailable) {
      r.delta = null;
      r.percent = null;
      r.exclusion = unavailable;
    }
  }
  return [...rows, ...q.sensors.map((k) => sensorChange(a, b, k, error))];
}
function plot(q: Query, a: Measured, b: Measured) {
  const points: NonNullable<ActivityComparison['plot']>['points'] = [
    { at: 0, elapsed: 0, moving: 0 },
  ];
  let elapsed = 0,
    moving = 0;
  const size = q.length;
  for (let i = 1; i <= 80; i++) {
    const at = (size * i) / 80;
    const slice = (m: Measured) => {
      const { axis, from, to } = activityBounds(
        { ...q, window: undefined },
        q.sources.find((v) => v.id === m.interval.id)!.from,
      );
      return m.read({ axis, from: from + (size * (i - 1)) / 80, to: i === 80 ? to : from + at });
    };
    const x = slice(a),
      y = slice(b);
    if (!x || !y || x.gaps || y.gaps) return undefined;
    elapsed += y.elapsedSeconds - x.elapsedSeconds;
    moving += (y.movingSeconds ?? 0) - (x.movingSeconds ?? 0);
    points.push({
      at,
      elapsed,
      moving: x.movingSeconds === null || y.movingSeconds === null ? null : moving,
    });
  }
  if (points.some((p) => p.moving === null)) for (const p of points) p.moving = null;
  return { points, stops: [...a.stops, ...b.stops], omittedStops: a.omittedStops + b.omittedStops };
}
function trend(q: Query, intervals: ActivityInterval[], pairs: PerformancePair[]) {
  const values = new Map<string, ComparisonRow>();
  for (const p of pairs) {
    const row = p.rows.find((r) => r.metric === q.metric);
    if (row && row.delta !== null) {
      values.set(p.id, row);
      values.set(q.baselineId, row);
    }
  }
  if (values.size < 3) return [];
  return intervals
    .flatMap(({ id, date }) => {
      const r = values.get(id);
      return r
        ? [{ id, date, value: (id === q.baselineId ? r.baseline : r.value)!, unit: r.unit }]
        : [];
    })
    .sort((a, b) => a.date.localeCompare(b.date));
}
function duplicate(a: RecordingInput, b: RecordingInput) {
  const end = (r: RecordingInput) =>
    Math.max(
      r.start +
        1000 *
          Math.max(
            r.option.durationSeconds ?? 0,
            r.option.elapsedSeconds ?? 0,
            r.grid ? (r.grid.count - 1) * r.grid.sampleSeconds : 0,
          ),
      r.fixes.at(-1)?.time ?? 0,
    );
  return a.start === b.start || (a.start < end(b) && b.start < end(a));
}

// Inputs have already passed selection, revision and sensor gates. Keep their order.
export function compareRecordings(q: Query, records: RecordingInput[], owner = false) {
  const protocol = !!records[0]?.protocol;
  const showPlot = !protocol && owner && records.length === 2;
  const measured = records.map((r, i) =>
    measureRecording(
      r,
      activityBounds(q, q.sources[i]!.from),
      q.sensors,
      showPlot ? activityBounds({ ...q, window: undefined }, q.sources[i]!.from) : undefined,
    ),
  );
  const intervals = measured.map((m) => m.interval);
  const index = intervals.findIndex((r) => r.id === q.baselineId);
  const base = measured[index]!,
    reference = records[index]!;
  const matches: ActivityComparison['matches'] = [];
  const pairs: PerformancePair[] = [];
  let chart: ActivityComparison['plot'];
  const seen = [reference];
  for (const [i, record] of records.entries()) {
    if (i === index) continue;
    const other = measured[i]!,
      a = base.interval,
      b = other.interval;
    const [status, reason] = match(
      q,
      base,
      other,
      seen.some((r) => duplicate(record, r)),
    );
    seen.push(record);
    const changes = rows(q, a, b, reason);
    if (protocol)
      for (const row of changes) {
        if (row.metric === 'distance') row.basis = 'confirmed benchmark distance';
        if (row.metric === 'elapsed') row.basis = 'verified elapsed protocol clock';
      }
    const deviceChange =
      reference.option.provider !== record.option.provider || reference.device !== record.device;
    const primary = changes.find((r) => r.metric === q.metric)!;
    const missing = primary.exclusion;
    const distanceWarning = a.distanceExclusion ?? b.distanceExclusion;
    const exclusions = [
      ...new Set([
        ...a.exclusions,
        ...b.exclusions,
        ...(reason ? [reason] : []),
        ...(missing ? [missing] : []),
      ]),
    ];
    matches.push({
      id: b.id,
      improved: q.direction === 'context' ? null : comparisonImproved(primary),
      status: !reason && missing ? 'insufficient coverage' : status,
    });
    pairs.push({
      id: b.id,
      match: reason
        ? 'uncertain'
        : q.method === 'confirmed section'
          ? 'shared sections'
          : 'broadly similar',
      reasons: [
        protocol ? 'Same benchmark protocol' : q.method,
        ...(distanceWarning && !exclusions.includes(distanceWarning) ? [distanceWarning] : []),
        ...(deviceChange ? ['Device or provider changed. Compare readings cautiously.'] : []),
      ],
      rows: changes,
      sections:
        protocol || reason || a.bounds.axis !== 'meters'
          ? []
          : [
              {
                baselineSection: a.bounds.from + '–' + a.bounds.to + ' m',
                section: b.bounds.from + '–' + b.bounds.to + ' m',
                commonMeters: a.bounds.to - a.bounds.from,
                method:
                  q.method === 'confirmed section'
                    ? 'directed overlap'
                    : q.method === 'similar gradient'
                      ? 'similar slopes'
                      : 'distance',
                rows: changes,
              },
            ],
      exclusions,
    });
    if (showPlot && !reason) chart = plot(q, base, other);
  }
  const result: PerformanceComparison = {
    version: comparisonVersion,
    baselineId: q.baselineId,
    metric: q.metric,
    pairs,
    sources: intervals.map(
      ({ id, date, revision, stats, exclusions, distanceExclusion, protocolCoverage }) => {
        const other = id === q.baselineId ? pairs[0]!.id : id;
        const pair = {
          ...q,
          sources: q.sources.filter((s) => s.id === q.baselineId || s.id === other),
        };
        return {
          id,
          date,
          revision,
          ownerPath: activityComparisonPath(pair),
          coverage:
            exclusions[0] ??
            distanceExclusion ??
            protocolCoverage ??
            stats?.elapsedSeconds + ' s measured · stationary stops detected at 10 s',
        };
      },
    ),
    trend: trend(q, intervals, pairs),
  };
  const limitations = [
    'Changes are selected minus baseline. Percentages require a positive baseline. Stationary runs of at least 10 seconds count as detected stops.',
    'Clock precision is limited by sampling and interpolation. Device, conditions and effort may differ.',
    ...(protocol
      ? [
          'Exact benchmark bounds. Elapsed time includes pauses. Movement and stops require an independently measured section.',
        ]
      : q.method === 'confirmed section'
        ? ['Unique forward GPS overlap checked every 25 m with up to 35 m drift.']
        : ['Length, time or grade alone cannot establish equal terrain.']),
    ...(!protocol && q.sensors.length
      ? ['Sensor changes need at least 30 seconds, three edges and 90% coverage per side.']
      : []),
    ...(!protocol && q.sensors.includes('power')
      ? [
          'Power excludes wide buckets, filled grids and zero readings that could represent dropouts.',
        ]
      : []),
  ];
  return {
    result,
    intervals,
    matches,
    limitations,
    ownerPath: activityComparisonPath(q),
    ...(chart && { plot: chart }),
  };
}
