import {
  comparisonVersion,
  type ComparisonRow,
  type PerformanceComparison,
  type PerformancePair,
  type RaceHistoryRow,
} from '@athlete-panel/contracts';

export type RaceFacts = Pick<
  RaceHistoryRow,
  'id' | 'date' | 'title' | 'type' | 'status' | 'edition' | 'recording' | 'activityId'
> & {
  ownerSeconds: number | null;
  official: number | null;
  reportedPartial: number | null;
  revision: string;
};
const rounded = (n: number) => Number(n.toFixed(3));
export function change(
  metric: string,
  source: string,
  unit: ComparisonRow['unit'],
  basis: string,
  baseline: number | null,
  value: number | null,
  reason: string | null = null,
  lowerIsBetter = unit === 's' || unit === 's/km',
): ComparisonRow {
  const delta = baseline === null || value === null || reason ? null : rounded(value - baseline);
  return {
    metric,
    source,
    unit,
    basis,
    baseline,
    value,
    lowerIsBetter,
    delta,
    percent: delta === null || !baseline ? null : rounded((100 * delta) / baseline),
    exclusion: reason ?? (delta === null ? 'Missing measurement' : null),
  };
}

export function courseDistance(r: RaceFacts) {
  return (
    r.edition?.distanceMeters ??
    (r.status === 'finished' ? r.recording?.distanceMeters : null) ??
    null
  );
}
export function courseMatch(
  a: RaceFacts,
  b: RaceFacts,
): Pick<PerformancePair, 'match' | 'reasons'> {
  const x = courseDistance(a),
    y = courseDistance(b);
  const reasons: string[] = [];
  const series = !!a.edition && a.edition.series === b.edition?.series;
  if (series) reasons.push('Confirmed series');
  if (a.type !== b.type) reasons.push('Different race types');
  if (x && y && x !== y) reasons.push('Different distances');
  if (series && a.edition!.variant !== b.edition!.variant)
    reasons.push('Different course variants');
  if (series && a.type === b.type && x === y && a.edition!.variant === b.edition!.variant)
    return { match: 'same course', reasons: [...reasons, 'Confirmed variant and distance'] };
  const close = !!x && !!y && Math.min(x, y) >= 0.9 * Math.max(x, y);
  if (close) reasons.push('Distances within 10%');
  const ascentA = a.recording?.ascentMeters,
    ascentB = b.recording?.ascentMeters;
  const climb =
    !!x &&
    !!y &&
    ascentA != null &&
    ascentB != null &&
    Math.abs((ascentA * 1000) / x - (ascentB * 1000) / y) <= 5;
  if (climb) reasons.push('Ascent within 5 m per km');
  const similar = a.type === b.type && close && climb;
  if (!series) reasons.push('Course identity unconfirmed');
  return { match: similar ? 'broadly similar' : 'uncertain', reasons };
}

export function summaryPair(a: RaceFacts, b: RaceFacts): PerformancePair {
  const { match, reasons } = courseMatch(a, b);
  const finish = a.status === 'finished' && b.status === 'finished';
  const duplicate = !!a.activityId && a.activityId === b.activityId;
  const course = match === 'same course' ? null : 'Course differs or is unconfirmed';
  const timing = !finish ? 'Two finishes required' : course;
  const short = [a, b].some(
    (r) =>
      r.edition &&
      r.recording?.distanceMeters != null &&
      Math.abs(r.edition.distanceMeters - r.recording.distanceMeters) >
        0.05 * r.edition.distanceMeters,
  );
  const watch = duplicate ? 'Same recording' : short ? 'Different recording coverage' : timing;
  const rec = (r: RaceFacts, source: 'watch' | 'manual') =>
    r.recording?.source === source ? r.recording : undefined;
  const rows = [
    change(
      'official',
      'Official finish',
      's',
      'official elapsed',
      a.status === 'finished' ? a.official : null,
      b.status === 'finished' ? b.official : null,
      timing,
    ),
    change(
      'watch',
      'Watch time',
      's',
      'recorded duration',
      rec(a, 'watch')?.durationSeconds ?? null,
      rec(b, 'watch')?.durationSeconds ?? null,
      watch,
    ),
    change('owner', 'Owner time', 's', 'reported elapsed', a.ownerSeconds, b.ownerSeconds, timing),
    change(
      'manual',
      'Manual workout',
      's',
      'logged duration',
      rec(a, 'manual')?.durationSeconds ?? null,
      rec(b, 'manual')?.durationSeconds ?? null,
      watch,
    ),
    change(
      'course',
      'Course distance',
      'm',
      'confirmed edition',
      a.edition?.distanceMeters ?? null,
      b.edition?.distanceMeters ?? null,
    ),
    change(
      'partial',
      'DNF distance',
      'm',
      'reported partial',
      a.reportedPartial,
      b.reportedPartial,
    ),
  ];
  for (const source of ['watch', 'manual'] as const) {
    const x = rec(a, source),
      y = rec(b, source);
    if (!x && !y) continue;
    const name = source === 'watch' ? 'Watch' : 'Logged';
    const skip = duplicate ? 'Same recording' : null;
    rows.push(
      change(
        source + 'Distance',
        name + ' distance',
        'm',
        'recorded',
        x?.distanceMeters ?? null,
        y?.distanceMeters ?? null,
        skip,
      ),
      change(
        source + 'Ascent',
        name + ' ascent',
        'm',
        'recorded',
        x?.ascentMeters ?? null,
        y?.ascentMeters ?? null,
        skip,
      ),
      change(
        source + 'Pace',
        name + ' pace',
        's/km',
        'duration / distance',
        x?.paceSecondsPerKm ?? null,
        y?.paceSecondsPerKm ?? null,
        watch,
      ),
    );
  }
  const exclusions = [
    ...(course ? [course + '. Compare local changes only on reliable overlap.'] : []),
    ...(!finish ? ['Partial or unknown outcome. No finish comparison.'] : []),
    ...(short
      ? [
          'Recorded distance differs from the course by more than 5%. Compare watch times as raw facts only.',
        ]
      : []),
    ...(duplicate ? ['Same recording. Do not count as separate efforts.'] : []),
  ];
  return {
    id: b.id,
    match,
    reasons,
    rows: rows.filter(
      (r) =>
        r.metric === 'official' || r.metric === 'watch' || r.baseline !== null || r.value !== null,
    ),
    sections: [],
    exclusions,
  };
}

export function comparisonResult(
  races: RaceFacts[],
  baselineId: string,
  metric: string,
  pairs: PerformancePair[],
  recordings?: ReadonlyMap<string, { key: string }>,
): PerformanceComparison {
  const sources = races.map(({ id, date, revision, recording, status }) => ({
    id,
    date,
    revision,
    ownerPath: '/races?race=' + id + '&tab=review',
    coverage: status + ' · ' + (recording?.source ?? 'no recording summary'),
  }));
  const trend: PerformanceComparison['trend'] = [];
  // Official and owner clocks belong to the event even when two events
  // reference one upload. A recording may have several activity IDs, or none.
  const recordedMetric = metric !== 'official' && metric !== 'owner';
  const seen = new Set<string>();
  const streams = new Set<string>();
  const baseline = races.find((r) => r.id === baselineId)!;
  for (const r of [baseline, ...races.filter((r) => r !== baseline)]) {
    const row = pairs
      .find(
        (p) =>
          baseline.status === 'finished' &&
          p.match === 'same course' &&
          (r === baseline || p.id === r.id) &&
          p.rows.some((v) => v.metric === metric && v.delta !== null),
      )
      ?.rows.find((v) => v.metric === metric);
    const value = r === baseline ? row?.baseline : row?.value;
    if (!row || value == null || r.status !== 'finished') continue;
    if (recordedMetric) {
      const key = recordings?.get(r.id)?.key;
      if ((r.activityId && seen.has(r.activityId)) || (key && streams.has(key))) continue;
      if (r.activityId) seen.add(r.activityId);
      if (key) streams.add(key);
    }
    trend.push({ id: r.id, date: r.date, value, unit: row.unit });
  }
  return {
    version: comparisonVersion,
    baselineId,
    metric,
    sources,
    pairs,
    trend: trend.length >= 3 ? trend.sort((x, y) => x.date.localeCompare(y.date)) : [],
  };
}
