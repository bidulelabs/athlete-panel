import type { RecordingTraces, TracePoint } from '@athlete-panel/contracts';

export const metrics = [
  'elevation',
  'pace',
  'heartRate',
  'cadence',
  'gradient',
  'vertical',
] as const;
export type Metric = (typeof metrics)[number];
export type Axis = 'meters' | 'seconds';
export const metricNames = {
  elevation: 'Elevation',
  pace: 'Pace',
  heartRate: 'Heart rate',
  cadence: 'Cadence',
  gradient: 'Gradient',
  vertical: 'Vertical speed',
};

export function clock(seconds: number) {
  const n = Math.round(seconds);
  const two = (v: number) => String(v).padStart(2, '0');
  return (
    (n >= 3600
      ? Math.floor(n / 3600) + ':' + two(Math.floor(n / 60) % 60)
      : String(Math.floor(n / 60))) +
    ':' +
    two(n % 60)
  );
}

export function displayUnits(imperial: boolean) {
  const length = imperial ? 1609.344 : 1000;
  const unit = imperial ? 'mi' : 'km';
  const height = imperial ? 'ft' : 'm';
  const labels = {
    elevation: height,
    pace: '/' + unit,
    heartRate: 'bpm',
    cadence: 'cyc/min',
    gradient: '%',
    vertical: height + '/h',
  };
  const value = (key: Metric, v: number | null) => {
    if (v === null) return '—';
    if (key === 'pace') return clock((v * length) / 1000);
    if (key === 'gradient') return v.toFixed(1);
    const scale = imperial && (key === 'elevation' || key === 'vertical') ? 1 / 0.3048 : 1;
    return String(Math.round(v * scale));
  };
  return {
    length,
    unit,
    labels,
    value,
    distance: (m: number) => (m / length).toFixed(2) + ' ' + unit,
  };
}
export type TraceUnits = ReturnType<typeof displayUnits>;

export function nearest(points: TracePoint[], axis: Axis, target: number) {
  let low = 0,
    high = points.length - 1;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (points[mid]![axis] < target) low = mid + 1;
    else high = mid;
  }
  return low > 0 && target - points[low - 1]![axis] < points[low]![axis] - target ? low - 1 : low;
}

export type TraceEvent = { label: string; start: number; end: number; index: number };
export function traceEvents({ points, pauses }: Pick<RecordingTraces, 'points' | 'pauses'>) {
  const events: TraceEvent[] = pauses.map((p) => ({
    ...p,
    label: 'Pause',
    index: nearest(points, 'seconds', p.start),
  }));
  for (const [i, p] of points.entries()) {
    if (!i || p.breakBefore === 'pause') continue;
    const prev = points[i - 1]!;
    if (!p.position && prev.position) {
      let end = i;
      while (end < points.length - 1 && !points[end]!.position) end++;
      events.push({
        start: prev.seconds,
        end: points[end]!.seconds,
        index: i - 1,
        label: 'GPS gap',
      });
    }
    if (p.breakBefore) {
      events.push({
        start: prev.seconds,
        end: p.seconds,
        index: i - 1,
        label: p.breakBefore === 'reset' ? 'Distance reset' : 'Gap',
      });
    }
  }
  return events.sort((a, b) => a.start - b.start);
}

// A path per continuous run. Screen-space thinning keeps endpoints of every break.
export function seriesPlot(points: TracePoint[], axis: Axis, key: Metric) {
  const total = points.at(-1)![axis] || 1;
  const { min, max, y, logarithmic } = axisScale(points, key);
  let line = '',
    area = '',
    run = '',
    first = 0,
    last = 0;
  const close = () => {
    if (!run) return;
    if (last === first) run += 'h0.1';
    line += run;
    area += run + 'L' + last + ' 100H' + first + 'Z';
    run = '';
  };
  for (const [i, p] of points.entries()) {
    const v = p[key];
    if (p.breakBefore || v === null) close();
    if (v === null) continue;
    const x = Number(((p[axis] * 1000) / total).toFixed(2));
    const next = points[i + 1];
    if (
      run &&
      x - last < 0.25 &&
      next &&
      !next.breakBefore &&
      next[key] !== null &&
      next[axis] > p[axis]
    )
      continue;
    if (!run) first = x;
    run += (run ? 'L' : 'M') + x + ' ' + y(v).toFixed(2);
    last = x;
  }
  close();
  const [high, low] = key === 'pace' ? ([min, max] as const) : ([max, min] as const);
  return { line, area, y, high, low, logarithmic };
}

function axisScale(points: TracePoint[], key: Metric) {
  let min = Infinity,
    max = -Infinity;
  for (const p of points) {
    const v = p[key];
    if (v !== null) {
      min = Math.min(v, min);
      max = Math.max(v, max);
    }
  }
  // The axis must not turn GPS rounding noise into an apparent surge.
  const minimum = {
    pace: 30,
    heartRate: 10,
    cadence: 10,
    elevation: 10,
    gradient: 2,
    vertical: 100,
  }[key];
  if (Number.isFinite(min) && max - min < minimum) {
    const lower = (min + max - minimum) / 2;
    min = key === 'pace' || key === 'heartRate' || key === 'cadence' ? Math.max(0, lower) : lower;
    max = min + minimum;
  }
  // Keep the entire slow tail on mixed trails. Equal pace ratios get equal
  // space when a linear axis would squeeze the running sections together.
  const logarithmic = key === 'pace' && min > 0 && max > 4 * min;
  const span = logarithmic ? Math.log(max / min) : max - min;
  const y = (v: number) =>
    span === 0
      ? 50
      : 9 + (82 * (logarithmic ? Math.log(v / min) : key === 'pace' ? v - min : max - v)) / span;
  return { min, max, y, logarithmic };
}
