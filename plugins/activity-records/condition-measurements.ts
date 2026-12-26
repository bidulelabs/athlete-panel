import type {
  Temperature,
  OwnerConditions,
  ConditionGrouping,
  ConditionGroups,
  EffortConditions,
  ActivityComparisonEvidence,
} from '@athlete-panel/contracts';
import { commonGap } from './recording-cadence';

export function convertTemperature(t: Temperature, unit: Temperature['unit']) {
  return t.unit === unit
    ? t.value
    : unit === 'C'
      ? ((t.value - 32) * 5) / 9
      : (t.value * 9) / 5 + 32;
}

export type DeviceSample = { time: number; value: number | null; breakBefore?: boolean };
// Credit at most one observed sampling period, never interpolate through a dropout.
export function temperatureSeries(
  samples: DeviceSample[],
  start: number,
  elapsed: number | null,
  format: 'fit' | 'gpx',
  origin: 'recording' | 'route' = 'recording',
) {
  const seconds = samples.map((s) => (s.time - start) / 1000);
  const step = Math.min(60, commonGap(seconds));
  const plot: NonNullable<OwnerConditions['plot']> = [],
    gaps: { fromSeconds: number; toSeconds: number }[] = [];
  let end = 0,
    sum = 0,
    coveredSeconds = 0,
    first: number | undefined,
    last = 0,
    min = Infinity,
    max = -Infinity,
    count = 0;
  for (const [index, s] of samples.entries()) {
    const from = seconds[index]!,
      next = seconds[index + 1];
    if (s.value === null || from < 0 || from < end || from > (elapsed ?? 2592000)) continue;
    if (from > end) gaps.push({ fromSeconds: end, toSeconds: from });
    const until = Math.min(from + step, next ?? from, elapsed ?? 2592000);
    end = Math.max(from, until);
    const previous = plot.at(-1);
    if (previous && previous.toSeconds === from && previous.celsius === s.value && !s.breakBefore)
      previous.toSeconds = end;
    else plot.push({ fromSeconds: from, toSeconds: end, celsius: s.value });
    first ??= s.time;
    last = s.time;
    count++;
    min = Math.min(s.value, min);
    max = Math.max(s.value, max);
    sum += s.value * (end - from);
    coveredSeconds += end - from;
  }
  if (first === undefined) return {};
  if (elapsed !== null && end < elapsed) gaps.push({ fromSeconds: end, toSeconds: elapsed });
  return {
    device: {
      source: 'device' as const,
      format,
      origin,
      unit: 'C' as const,
      observedAt: new Date(first).toISOString(),
      lastObservedAt: new Date(last).toISOString(),
      sampleSeconds: step,
      samples: count,
      coveredSeconds,
      min,
      max,
      mean: coveredSeconds ? sum / coveredSeconds : null,
      atStart: first === start ? plot[0]!.celsius : null,
      gapCount: gaps.length,
      gaps: gaps.slice(0, 100),
    },
    plot: plot.length <= 500 ? plot : compactPlot(plot),
  };
}

// Combine adjacent readings for display only. Do not draw across a dropout
// or turn discarded points into gaps. Highly fragmented traces stay text-only.
function compactPlot(plot: NonNullable<OwnerConditions['plot']>) {
  const stride = Math.ceil(plot.length / 400);
  const rows: typeof plot = [];
  for (const [i, point] of plot.entries()) {
    const last = rows.at(-1);
    if (last && i % stride && last.toSeconds === point.fromSeconds)
      last.toSeconds = point.toSeconds;
    else rows.push({ ...point });
    if (rows.length > 500) return [];
  }
  return rows;
}

export function coverageText(v: EffortConditions['observations'][number]['values']['coverage']) {
  switch (v.kind) {
    case 'effort':
      return 'Whole effort';
    case 'unknown':
      return 'Coverage unknown';
    case 'point':
      return v.fromSeconds === 0 ? 'At the start' : `At +${v.fromSeconds} s`;
    case 'interval':
      return `${v.fromSeconds}–${v.toSeconds} s from start`;
  }
}
function summarize(page: EffortConditions, q: ConditionGrouping) {
  const device = page.device;
  const row = page.observations.find((o) =>
    q.source === 'report' ? o.source === 'report' : q.source === 'ambient' && o.source !== 'report',
  );
  if (q.source === 'device') {
    const full =
      !!device &&
      page.elapsedSeconds !== null &&
      device.gapCount === 0 &&
      device.coveredSeconds >= page.elapsedSeconds;
    const value = q.coverage === 'start' ? device?.atStart : device?.mean;
    return {
      source: device?.source ?? null,
      observedAt: device?.observedAt ?? null,
      samples: device?.samples ?? 0,
      coverage: device
        ? `${device.origin === 'route' ? 'Activity route' : 'Race recording'} · ${device.format.toUpperCase()} · ${device.coveredSeconds} s covered · ${device.gapCount} gaps`
        : 'No device readings',
      temperature:
        value != null ? convertTemperature({ value, unit: 'C' }, q.threshold.unit) : null,
      exclusion:
        value == null || (q.coverage === 'effort' && !full) ? 'Incomplete device coverage' : null,
    };
  }
  const c = row?.values.coverage,
    t = row?.values.temperature;
  const covers =
    c?.kind === 'effort' ||
    (q.coverage === 'start' && c && 'fromSeconds' in c && c.fromSeconds === 0) ||
    (c?.kind === 'interval' &&
      c.fromSeconds === 0 &&
      page.elapsedSeconds !== null &&
      c.toSeconds >= page.elapsedSeconds);
  return {
    source: row?.source ?? null,
    observedAt: row?.observedAt ?? null,
    samples: t ? 1 : 0,
    coverage: c ? coverageText(c) : 'No observation',
    temperature: t ? convertTemperature(t, q.threshold.unit) : null,
    exclusion: !t
      ? 'Temperature unknown'
      : row?.stale
        ? 'Stale observation'
        : !covers
          ? 'Insufficient coverage'
          : null,
  };
}

export function groupConditions(
  q: ConditionGrouping,
  pages: EffortConditions[],
  observations: ActivityComparisonEvidence['observations'],
): ConditionGroups {
  const dates = pages.map((p) => p.date).sort();
  const efforts = pages.map((p, i) => {
    const item = summarize(p, q),
      o = observations[i]!;
    const exclusion = o.exclusion ?? (o.value === null ? 'No comparable interval' : item.exclusion);
    return {
      id: o.id,
      date: p.date,
      revision: p.contextDigest,
      ownerPath: p.ownerPath,
      ...item,
      warnings: p.warnings,
      exclusion,
      band:
        exclusion || item.temperature === null
          ? null
          : item.temperature >= q.threshold.value
            ? ('warm' as const)
            : ('mild' as const),
    };
  });
  const groups = (['mild', 'warm'] as const).map((band) => {
    const values = efforts.flatMap((e, i) => (e.band === band ? [observations[i]!.value!] : []));
    return {
      band,
      count: values.length,
      mean: values.length ? values.reduce((a, b) => a + b, 0) / values.length : null,
    };
  });
  const included = groups[0]!.count + groups[1]!.count;
  return {
    from: dates[0]!,
    to: dates.at(-1)!,
    eligible: pages.length,
    included,
    excluded: pages.length - included,
    groups,
    efforts,
    limitations: [
      'Effort, terrain, wind, stops and equipment may differ. These observations cannot establish cause.',
      q.coverage === 'start'
        ? 'Start conditions may change along the course.'
        : 'Only whole-effort coverage qualifies.',
      q.source === 'device'
        ? 'Body heat can affect device readings. These are not ambient estimates.'
        : 'One observation cannot verify conditions along a long course.',
    ],
  };
}
export function observationText(
  v: EffortConditions['observations'][number]['values'],
  unit = v.temperature?.unit,
) {
  const { temperature: t, humidityPercent: h, wind: w, surface } = v;
  return [
    t &&
      unit &&
      (unit === t.unit ? t.value : Number(convertTemperature(t, unit).toFixed(2))) + ' °' + unit,
    h !== undefined && h + '% humidity',
    w && [w.speed, w.unit, w.direction].filter((n) => n !== undefined).join(' '),
    surface,
    coverageText(v.coverage),
  ]
    .filter(Boolean)
    .join(' · ');
}

// Compare like sources at the same relative instant. The elapsed difference
// must come from an eligible #535 pair, never from two duration totals.
export function startContrast(
  current: EffortConditions,
  baseline: EffortConditions,
  seconds: number,
) {
  for (const source of ['ambient', 'report'] as const) {
    const select = (page: EffortConditions) =>
      page.observations.find(
        (row) =>
          !row.stale &&
          (row.source === 'report') === (source === 'report') &&
          row.values.temperature &&
          'fromSeconds' in row.values.coverage &&
          row.values.coverage.fromSeconds === 0,
      );
    const a = select(current),
      b = select(baseline);
    if (a?.values.temperature && b?.values.temperature) {
      return {
        source,
        baselineDate: baseline.date,
        seconds,
        deltaC:
          convertTemperature(a.values.temperature, 'C') -
          convertTemperature(b.values.temperature, 'C'),
      };
    }
  }
  return null;
}
export function contrastText(c: { deltaC: number; seconds: number }, unit: Temperature['unit']) {
  const delta = Number((c.deltaC * (unit === 'C' ? 1 : 1.8)).toFixed(2));
  const seconds = Number(c.seconds.toFixed(1));
  return (
    (delta === 0
      ? 'Same temperature'
      : Math.abs(delta) + ' °' + unit + (delta > 0 ? ' warmer' : ' cooler')) +
    ' at the start · ' +
    (seconds === 0
      ? 'Same time'
      : (seconds % 60 === 0 ? Math.abs(seconds / 60) + ' min' : Math.abs(seconds) + ' s') +
        (seconds > 0 ? ' slower' : ' faster'))
  );
}
