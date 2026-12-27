import { useId, useMemo, useRef, type CSSProperties, type PointerEvent } from 'react';
import {
  Activity,
  ArrowUpDown,
  Footprints,
  HeartPulse,
  Mountain,
  Timer,
  TrendingUp,
} from 'lucide-react';
import type { TracePoint } from '@athlete-panel/contracts';
import {
  clock,
  metricNames,
  nearest,
  seriesPlot,
  type Axis,
  type Metric,
  type TraceEvent,
  type TraceUnits,
} from './trace-display';

const icons = {
  elevation: Mountain,
  pace: Timer,
  heartRate: HeartPulse,
  cadence: Footprints,
  gradient: TrendingUp,
  vertical: ArrowUpDown,
};

function Lane({
  points,
  axis,
  metric,
  units,
  index,
}: {
  points: TracePoint[];
  axis: Axis;
  metric: Metric;
  units: TraceUnits;
  index: number;
}) {
  const id = useId();
  const Icon = icons[metric];
  const plot = useMemo(() => seriesPlot(points, axis, metric), [points, axis, metric]);
  const v = points[index]![metric];
  return (
    <div className="trace-lane" data-series={metric}>
      <div className="trace-label">
        <span>
          <Icon size={15} />
          {metricNames[metric]}
          {plot.logarithmic && ' · log scale'}
        </span>
        <strong>{units.value(metric, v)}</strong> <small>{units.labels[metric]}</small>
      </div>
      <div className="trace-limits" aria-hidden="true">
        <span>{units.value(metric, plot.high)}</span>
        {plot.low !== plot.high && <span>{units.value(metric, plot.low)}</span>}
      </div>
      <div className="trace-plot" aria-hidden="true">
        <svg viewBox="0 0 1000 100" preserveAspectRatio="none">
          <defs>
            <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
              <stop stopColor="currentColor" stopOpacity=".33" />
              <stop offset="1" stopColor="currentColor" stopOpacity=".04" />
            </linearGradient>
          </defs>
          <path d={plot.area} fill={'url(#' + id + ')'} />
          <path
            d={plot.line}
            stroke="currentColor"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth="1.8"
            vectorEffect="non-scaling-stroke"
            fill="none"
          />
        </svg>
        {v !== null && <i style={{ top: plot.y(v) + '%' }} />}
      </div>
    </div>
  );
}

function ticks(total: number, axis: Axis, units: TraceUnits) {
  const unit = axis === 'meters' ? units.length : 60;
  const raw = total / unit / 5;
  const step =
    (axis === 'seconds'
      ? [
          1 / 60,
          5 / 60,
          10 / 60,
          15 / 60,
          30 / 60,
          1,
          2,
          5,
          10,
          15,
          20,
          30,
          45,
          60,
          90,
          120,
          180,
          240,
        ]
      : [0.01, 0.025, 0.05, 0.1, 0.2, 0.25, 0.5, 1, 2, 3, 4, 5, 10, 15, 20, 25, 30, 40, 50]
    ).find((d) => d >= raw * 0.8) ?? Math.ceil(raw);
  const items = [];
  for (let n = 0; n * unit * step <= total; n++) {
    const v = n * step * unit;
    items.push({
      left: (v / total) * 100 + '%',
      label: axis === 'seconds' ? clock(v) : Number((n * step).toFixed(3)) + ' ' + units.unit,
    });
  }
  return items;
}

export function TraceCharts({
  points,
  units,
  index,
  select,
  axis,
  visible,
  events,
  extent,
  choose,
}: {
  points: TracePoint[];
  units: TraceUnits;
  index: number;
  select: (i: number) => void;
  axis: Axis;
  visible: Metric[];
  events: TraceEvent[];
  extent?: { from: number; to: number };
  choose: (from: number, to: number) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const drag = useRef<{ start: number; x: number } | null>(null);
  const total = points.at(-1)![axis] || 1;
  const sample = points[index]!;
  const x = (sample[axis] / total) * 100;
  const cursor = points.at(-1)!.meters
    ? axis === 'meters'
      ? units.distance(sample.meters) + ' · ' + clock(sample.seconds)
      : clock(sample.seconds) + ' · ' + units.distance(sample.meters)
    : clock(sample.seconds);
  function seek(e: PointerEvent<HTMLDivElement>) {
    const rect = ref.current!.getBoundingClientRect();
    const fraction = (e.clientX - rect.left) / rect.width;
    if (fraction < 0 || fraction > 1) {
      if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
    }
    const at = nearest(points, axis, total * Math.max(0, Math.min(fraction, 1)));
    select(at);
    return points[at]![axis];
  }
  if (!visible.length)
    return (
      <p className="trace-empty">
        <Activity />
        No measurements to chart. Try a FIT with elevation or sensor data.
      </p>
    );
  return (
    <div
      className="trace-charts"
      style={{ '--cursor': x + '%' } as CSSProperties}
      onPointerDown={(e) => {
        if (e.clientX >= ref.current!.getBoundingClientRect().left - 5) {
          e.currentTarget.setPointerCapture(e.pointerId);
          const start = seek(e);
          if (start !== undefined) drag.current = { start, x: e.clientX };
        }
      }}
      onPointerUp={(e) => {
        if (!drag.current) return;
        const { start, x } = drag.current;
        drag.current = null;
        if (Math.abs(x - e.clientX) < 5) return;
        const end = seek(e);
        if (end !== undefined) choose(Math.min(start, end), Math.max(start, end));
      }}
      onPointerCancel={() => {
        drag.current = null;
      }}
      onPointerMove={(e) => {
        if (e.pointerType === 'mouse' || e.currentTarget.hasPointerCapture(e.pointerId)) seek(e);
      }}
    >
      <div className="trace-grid" aria-hidden="true" ref={ref}>
        {extent && (
          <div
            className="trace-highlight"
            style={{
              left: (extent.from / total) * 100 + '%',
              width: ((extent.to - extent.from) / total) * 100 + '%',
            }}
          />
        )}
        {ticks(total, axis, units).map((t) => (
          <span key={t.label} style={{ left: t.left }}>
            <span>{t.label}</span>
          </span>
        ))}
        {events.slice(0, 100).map((e, i) => {
          const start = axis === 'seconds' ? e.start : points[e.index]!.meters;
          const end =
            axis === 'seconds' ? e.end : points[nearest(points, 'seconds', e.end)]!.meters;
          return (
            <i
              key={i}
              style={{
                left: (start / total) * 100 + '%',
                width: ((end - start) / total) * 100 + '%',
              }}
              data-pause={e.label === 'Pause'}
            />
          );
        })}
        <b>
          <span
            style={{
              transform: 'translateX(' + -x + '%)',
            }}
          >
            {cursor}
          </span>
        </b>
      </div>
      {visible.map((metric) => (
        <Lane key={metric} {...{ points, metric, units, index, axis }} />
      ))}
    </div>
  );
}
