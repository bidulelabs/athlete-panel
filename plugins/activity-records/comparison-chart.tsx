'use client';
import { useRef, useState } from 'react';
import { Button } from '@athlete-panel/ui';
import type { ActivityComparison } from '@athlete-panel/contracts';
import { clockTime } from './track-presentation';

export const timeText = (s: number) => clockTime(Math.abs(s)).replace(/^0(?=\d:)/, '');
export const sign = (n: number) => (n < 0 ? '−' : n > 0 ? '+' : '');
export type Range = { from: number; to: number };
export function label(value: number, time: boolean, miles: boolean) {
  return time
    ? timeText(value)
    : (value / (miles ? 1609.344 : 1000)).toFixed(2) + (miles ? ' mi' : ' km');
}
export function rangeLabel({ from, to }: Range, time: boolean, miles: boolean) {
  return (
    (time ? timeText(from) : (from / (miles ? 1609.344 : 1000)).toFixed(2)) +
    '–' +
    label(to, time, miles)
  );
}
export function DifferenceChart({
  plot,
  baselineId,
  time,
  miles,
  selection,
  onChange,
}: {
  plot: NonNullable<ActivityComparison['plot']>;
  baselineId: string;
  time: boolean;
  miles: boolean;
  selection?: Range;
  onChange?: (r: Range) => void;
}) {
  const { points, stops } = plot;
  const length = points.at(-1)!.at;
  const [cursor, setCursor] = useState(selection?.to ?? length);
  const start = useRef<number | null>(null);
  const [drag, setDrag] = useState<Range>();
  const shown = drag ?? selection;
  const step = length / 80;
  const x = (v: number) => (v * 640) / length;
  const values = points.flatMap((p) => [p.elapsed, p.moving ?? 0]);
  const tick = Math.max(1, Math.ceil((Math.max(...values) - Math.min(...values)) / 3));
  const top = Math.max(tick, Math.ceil(Math.max(...values) / tick) * tick);
  const bottom = Math.min(-tick, Math.floor(Math.min(...values) / tick) * tick);
  const y = (s: number) => 8 + (128 * (top - s)) / (top - bottom);
  const line = (key: 'elapsed' | 'moving') =>
    points
      .filter((p) => p[key] !== null)
      .map((p) => x(p.at) + ',' + y(p[key]!))
      .join(' ');
  const at = (e: React.PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    return Math.min(
      length,
      Math.max(0, Math.round(((e.clientX - box.left) * 80) / box.width) * step),
    );
  };
  const range = (a: number, b: number) => ({ from: Math.min(a, b), to: Math.max(a, b) });
  const ticks = Array.from(
    { length: Math.round((top - bottom) / tick) + 1 },
    (_, i) => top - i * tick,
  );
  const motion = points.every((p) => p.moving !== null);
  return (
    <>
      <div className="ac-graph">
        <div
          className="ac-plot"
          data-edit={!!onChange}
          onPointerDown={(e) => {
            if (onChange) {
              e.currentTarget.setPointerCapture(e.pointerId);
              start.current = at(e);
              setCursor(at(e));
            }
          }}
          onPointerMove={(e) => {
            if (start.current !== null) {
              setCursor(at(e));
              setDrag(range(start.current, at(e)));
            }
          }}
          onPointerUp={(e) => {
            if (start.current !== null && start.current !== at(e))
              onChange?.(range(start.current, at(e)));
            start.current = null;
            setDrag(undefined);
          }}
          onPointerCancel={() => {
            setDrag(undefined);
            start.current = null;
          }}
        >
          {ticks.map((v) => (
            <span className="ac-y" key={v} style={{ top: y(v) / 1.44 + '%' }}>
              {sign(v)}
              {Math.abs(v)}s
            </span>
          ))}
          <svg
            viewBox="0 0 640 144"
            preserveAspectRatio="none"
            role="img"
            aria-label="Cumulative change in seconds from baseline. Negative values mean less time."
          >
            {ticks.map((v) => (
              <line
                key={v}
                x1={0}
                x2={640}
                y1={y(v)}
                y2={y(v)}
                stroke={v === 0 ? 'var(--muted)' : 'var(--line)'}
              />
            ))}
            <polygon
              points={'0,' + y(0) + ' ' + line('elapsed') + ' 640,' + y(0)}
              fill="var(--ac-teal)"
              opacity=".09"
            />
            <polyline
              points={line('elapsed')}
              fill="none"
              stroke="var(--ac-teal)"
              strokeWidth="2"
              vectorEffect="non-scaling-stroke"
            />
            {motion && (
              <polyline
                points={line('moving')}
                fill="none"
                stroke="var(--ac-blue)"
                strokeWidth="1.7"
                strokeDasharray="6 4"
                vectorEffect="non-scaling-stroke"
              />
            )}
          </svg>
          {stops.map((stop, i) => {
            const baseline = stop.sourceId === baselineId;
            const source = baseline ? 'Baseline' : 'Compared';
            const description =
              'Detected stop · ' +
              source +
              ' · ' +
              label(stop.from, time, miles) +
              ' · ' +
              timeText(stop.durationSeconds);
            const first = i === 0 || stops[i - 1]?.sourceId !== stop.sourceId;
            return (
              <span
                key={stop.sourceId + '-' + i}
                className="ac-stop"
                data-baseline={baseline}
                role="img"
                aria-label={description}
                title={description}
                style={{
                  left: (stop.from / length) * 100 + '%',
                  width: ((stop.to - stop.from) / length) * 100 + '%',
                }}
              >
                {first && (
                  <span
                    style={stop.from > length * 0.45 ? { right: 'calc(100% + 5px)' } : { left: 5 }}
                  >
                    {source} stop
                  </span>
                )}
              </span>
            );
          })}
          {shown && (
            <span
              className="ac-selection"
              style={{
                left: (shown.from / length) * 100 + '%',
                width: ((shown.to - shown.from) / length) * 100 + '%',
              }}
            />
          )}
          {onChange && (
            <span className="ac-cursor" style={{ left: (cursor / length) * 100 + '%' }} />
          )}
        </div>
        <div className="ac-x">
          {[0, 1, 2, 3, 4].map((t) => (
            <span key={t}>
              {!t ? '0' : label((length * t) / 4, time, miles).split(' ')[0]}
              {!time && t === 4 ? (miles ? ' mi' : ' km') : ''}
            </span>
          ))}
        </div>
      </div>
      {plot.omittedStops > 0 && <p>{plot.omittedStops} more stops included in the totals.</p>}
      {onChange && shown && (
        <>
          <label className="ac-range">
            Cursor at {label(cursor, time, miles)}
            <input
              type="range"
              min={0}
              max={80}
              step={1}
              value={Math.round(cursor / step)}
              aria-label="Interval cursor"
              aria-valuetext={label(cursor, time, miles)}
              onChange={(e) => setCursor(Number(e.target.value) * step)}
            />
          </label>
          <div className="ac-controls">
            <Button
              variant="outline"
              disabled={cursor >= shown.to}
              onClick={() => onChange({ ...shown, from: cursor })}
            >
              Set start
            </Button>
            <Button
              variant="outline"
              disabled={cursor <= shown.from}
              onClick={() => onChange({ ...shown, to: cursor })}
            >
              Set end
            </Button>
            <Button
              variant="ghost"
              onClick={() => {
                onChange({ from: 0, to: length });
                setCursor(length);
              }}
            >
              Clear
            </Button>
          </div>
        </>
      )}
    </>
  );
}
