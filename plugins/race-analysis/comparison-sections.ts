import type {
  ComparisonEffort,
  ComparisonRow,
  IntervalStats,
  PerformancePair,
  RecordedSplit,
  RecordingTraces,
  SectionChange,
} from '@athlete-panel/contracts';
import { intervalPath } from '@athlete-panel/contracts';
import { gradeBand } from './split-terrain';
import { comparisonSplits } from './recorded-splits';
import { intervalStats } from './interval-stats';
import { alignedSections, routeIndex } from './comparison-overlap';
import { change } from './comparison-summary';

function movingPace(s: IntervalStats | undefined) {
  return s?.movingSeconds && s.distanceMeters ? (1000 * s.movingSeconds) / s.distanceMeters : null;
}
function timing(a?: IntervalStats, b?: IntervalStats, reason: string | null = null) {
  const rows = [
    change(
      'elapsed',
      'Elapsed',
      's',
      'including stops',
      a?.elapsedSeconds ?? null,
      b?.elapsedSeconds ?? null,
      reason,
    ),
    change(
      'moving',
      'Moving time',
      's',
      'excluding stops',
      a?.movingSeconds ?? null,
      b?.movingSeconds ?? null,
      reason,
    ),
    change(
      'stops',
      'Stopped',
      's',
      'timer or detected',
      a?.stoppedSeconds ?? null,
      b?.stoppedSeconds ?? null,
      reason,
    ),
    change(
      'pace',
      'Moving pace',
      's/km',
      'moving time / measured distance',
      movingPace(a),
      movingPace(b),
      reason,
    ),
    change(
      'distance',
      'Measured distance',
      'm',
      'continuous edges',
      a?.distanceMeters ?? null,
      b?.distanceMeters ?? null,
    ),
    change(
      'ascent',
      'Measured ascent',
      'm',
      'covered elevation',
      a?.ascentMeters ?? null,
      b?.ascentMeters ?? null,
    ),
    change(
      'descent',
      'Measured descent',
      'm',
      'covered elevation',
      a?.descentMeters ?? null,
      b?.descentMeters ?? null,
    ),
  ];
  if (a?.sensors && b?.sensors) {
    rows.push(
      change(
        'heartRate',
        'Heart rate',
        'bpm',
        'time weighted',
        a.sensors.heartRateBpm.mean,
        b.sensors.heartRateBpm.mean,
        reason,
      ),
      change(
        'cadence',
        'Cadence',
        'cycles/min',
        'time weighted',
        a.sensors.cadenceCyclesPerMinute.mean,
        b.sensors.cadenceCyclesPerMinute.mean,
        reason,
      ),
    );
  }
  return rows;
}
// The common window starts at each slope's actual start. Do not assign
// the original split ID to a shortened interval.
function windowFor(
  trace: RecordingTraces,
  split: RecordedSplit,
  length: number,
  sensors: boolean,
): RecordedSplit | null {
  if (Math.abs(length - split.stats.distanceMeters!) < 0.001) return split;
  const interval = { ...split.interval, to: split.interval.from + length };
  const stats = intervalStats(trace, interval, !!trace.recording.coverage?.recordedPauses, sensors);
  if (
    !stats?.movingSeconds ||
    stats.gaps ||
    stats.ascentMeters === null ||
    stats.descentMeters === null ||
    Math.abs((stats.distanceMeters ?? 0) - length) > 0.001
  )
    return null;
  const grade = Number((((stats.ascentMeters - stats.descentMeters) * 100) / length).toFixed(7));
  const vertical = split.kind === 'climb' ? stats.ascentMeters : stats.descentMeters;
  return {
    ...split,
    id: split.id + '@' + length,
    interval,
    toMeters: split.fromMeters + length,
    stats,
    cumulativeElapsedSeconds:
      split.cumulativeElapsedSeconds - split.stats.elapsedSeconds + stats.elapsedSeconds,
    movingPaceSecondsPerKm: movingPace(stats),
    meanGradePercent: grade,
    gradeBand: gradeBand(grade),
    verticalMetersPerMovingHour: (3600 * vertical) / stats.movingSeconds,
    ownerPath: intervalPath(trace.recording.raceId, {
      stamp: trace.recording.splitAccess!.stamp,
      interval,
    }),
  };
}
function compareSections(
  a: RecordedSplit,
  b: RecordedSplit,
  method: SectionChange['method'],
): SectionChange {
  const rows = timing(a.stats, b.stats);
  if (a.verticalMetersPerMovingHour !== null || b.verticalMetersPerMovingHour !== null)
    rows.push(
      change(
        'vertical',
        a.kind === 'climb' ? 'Ascent rate' : 'Descent rate',
        'm/h',
        'per moving hour',
        a.verticalMetersPerMovingHour,
        b.verticalMetersPerMovingHour,
      ),
    );
  return {
    baselineSection: a.id,
    section: b.id,
    method,
    commonMeters: Math.min(a.toMeters - a.fromMeters, b.toMeters - b.fromMeters),
    rows,
  };
}
function edges(rows: RecordedSplit[], count: number) {
  return rows.length <= count ? rows : [...rows.slice(0, count / 2), ...rows.slice(-count / 2)];
}
export function measuredEffort(
  trace: RecordingTraces,
  sensors: boolean,
): ComparisonEffort | undefined {
  const { recording } = trace,
    coverage = recording.coverage;
  const stamp = recording.splitAccess?.stamp ?? recording.intervalAccess?.stamp;
  const end = trace.points.at(-1)?.seconds;
  if (!stamp || !coverage || !end) return;
  const totals = intervalStats(
    trace,
    { axis: 'seconds', from: 0, to: end },
    !!coverage.recordedPauses,
    sensors,
  );
  if (!totals) return;
  const result: ComparisonEffort = {
    stamp,
    format: coverage.format,
    source: recording.source ?? 'recording',
    pauseBasis: coverage.recordedPauses ? 'timer' : 'detected',
    totals,
    partial: trace.partialDistance || !!totals.gaps || !!coverage.missingTimestamps,
    sections: [],
    within: [],
    exclusions: [],
  };
  if (!recording.splitAccess) return result;
  const { terrain, halves, km, partialDistance } = comparisonSplits(trace, sensors);
  result.partial ||= partialDistance;
  const slopes = terrain.filter((r) => r.kind === 'climb' || r.kind === 'descent');
  result.sections = [...halves, ...edges(slopes, 38), ...edges(km, 40)];
  if (slopes.length > 38 || km.length > 40)
    result.exclusions.push('Long recording. Showing first and last 19 slopes and 20 kilometres.');
  if (result.partial)
    result.exclusions.push('Incomplete coverage. No whole-race or halves comparison.');
  if (!result.partial && halves.length === 2 && halves.every((r) => r.complete))
    result.within.push(compareSections(halves[0]!, halves[1]!, 'distance'));
  for (const kind of ['climb', 'descent'] as const) {
    const eligible = result.sections.filter(
      (r) =>
        r.kind === kind &&
        r.complete &&
        r.meanGradePercent !== null &&
        r.movingPaceSecondsPerKm !== null,
    );
    const first = eligible[0];
    const later = first
      ? eligible
          .slice(1)
          .reverse()
          .filter(
            (r) =>
              r.gradeBand === first.gradeBand &&
              Math.abs(r.meanGradePercent! - first.meanGradePercent!) <= 2 &&
              Math.min(r.stats.distanceMeters!, first.stats.distanceMeters!) >=
                0.75 * Math.max(r.stats.distanceMeters!, first.stats.distanceMeters!),
          )
      : [];
    let count = 0;
    if (first)
      for (const last of later) {
        const meters = Math.min(first.stats.distanceMeters!, last.stats.distanceMeters!);
        const left = windowFor(trace, first, meters, sensors);
        const right = windowFor(trace, last, meters, sensors);
        if (
          !left ||
          !right ||
          left.gradeBand !== right.gradeBand ||
          Math.abs(left.meanGradePercent! - right.meanGradePercent!) > 2
        )
          continue;
        for (const row of [left, right])
          if (!result.sections.some((s) => s.id === row.id)) result.sections.push(row);
        result.within.push(compareSections(left, right, 'similar slopes'));
        if (++count === 4) break;
      }
    if (!count)
      result.exclusions.push(
        'No two complete ' + kind + 's with comparable grade, length and timing.',
      );
  }
  return result;
}

export type Measured = {
  effort: ComparisonEffort;
  index: ReturnType<typeof routeIndex>;
  key: string;
};
export function compareEfforts(pair: PerformancePair, a?: Measured, b?: Measured) {
  if (!a && !b) return;
  const x = a?.effort,
    y = b?.effort;
  const duplicate =
    (a && b && a.key === b.key) || pair.exclusions.some((r) => r.startsWith('Same recording'));
  const partial = x?.partial || y?.partial;
  const reason = duplicate
    ? 'Same recording'
    : partial
      ? 'Partial recording'
      : pair.rows.find((r) => r.metric === 'watch')?.exclusion;
  const skip = reason === 'Missing measurement' ? null : reason;
  const rows = timing(x?.totals, y?.totals, skip);
  if (duplicate) {
    if (!pair.exclusions.some((r) => r.startsWith('Same recording')))
      pair.exclusions.push('Same recording. Local comparison excluded.');
    const suppress = (r: ComparisonRow) => {
      r.delta = null;
      r.percent = null;
      r.exclusion = 'Same recording';
    };
    for (const row of [...rows, ...pair.rows.filter((r) => r.metric.startsWith('watch'))])
      suppress(row);
  }
  pair.rows.push(...rows);
  if (x && y && x.pauseBasis !== y.pauseBasis)
    pair.exclusions.push(
      'Stop timing differs. One recording has timer events and the other uses detected stops.',
    );
  if (!a || !b || !x || !y || duplicate || !x.sections.length || !y.sections.length) return;
  const same = pair.match === 'same course' && !skip;
  const align = alignedSections(a.index, b.index, same);
  const skipped: string[] = [];
  for (const left of x.sections) {
    if (left.id.includes('@')) continue;
    const match = y.sections.flatMap((right) => {
      if (right.id.includes('@')) return [];
      if (left.kind === 'half' && (!same || left.id !== right.id)) return [];
      const method = align(left, right);
      return method ? [{ right, method }] : [];
    });
    const one = match[0];
    if (one && match.length === 1) pair.sections.push(compareSections(left, one.right, one.method));
    else if (left.kind !== 'half') skipped.push(left.id);
  }
  for (const kind of ['climb', 'descent'] as const) {
    const changes = pair.sections.filter(
      (c) => x.sections.find((r) => r.id === c.baselineSection)?.kind === kind,
    );
    if (!changes.length) continue;
    for (const key of ['elapsed', 'stops'] as const) {
      const terms = changes.map((c) => c.rows.find((r) => r.metric === key)!);
      if (terms.some((t) => t.delta === null)) continue;
      const sum = (side: 'baseline' | 'value') => terms.reduce((s, t) => s + t[side]!, 0);
      pair.rows.push(
        change(
          kind + (key === 'elapsed' ? 'Time' : 'Stops'),
          'Matched ' + kind + ' ' + (key === 'elapsed' ? 'time' : 'stops'),
          's',
          key === 'elapsed' ? 'including stops' : 'timer or detected',
          sum('baseline'),
          sum('value'),
        ),
      );
    }
  }
  if (pair.sections.length && pair.match !== 'same course') pair.match = 'shared sections';
  const unmatched = y.sections
    .filter(
      (r) =>
        !r.id.includes('@') && r.kind !== 'half' && !pair.sections.some((c) => c.section === r.id),
    )
    .map((r) => r.id);
  if (skipped.length || unmatched.length || !pair.sections.length) {
    pair.exclusions.push(
      'Unmatched or ambiguous sections excluded (gaps, changed start, reversed or repeated passes, or insufficient coverage).',
    );
    for (const [label, ids] of [
      ['baseline', skipped],
      ['comparison', unmatched],
    ] as const) {
      if (ids.length)
        pair.exclusions.push(
          'Unmatched on ' +
            label +
            ' · ' +
            ids.slice(0, 10).join(', ') +
            (ids.length > 10 ? ' …' : ''),
        );
    }
  }
}
