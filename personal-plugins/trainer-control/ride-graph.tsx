import { useId, useRef, useState, useEffect, type PointerEvent } from 'react';
import { zoneNumber } from '../../plugins/training/public/shared';
import { type TrainerSessionState as Ride } from './engine';
import {
  extensionEnd,
  settings,
  label,
  modes,
  targetWatts,
  brief,
  biasAt,
  bound,
  type IntervalDraft,
} from './intervals';
import { formatClock } from './cockpit-parts';
import type { TracePoint } from './recording';

export const layerNames = { power: 'Power', heart: 'HR', cadence: 'Cadence', ftp: 'FTP' };
export type Layers = Record<keyof typeof layerNames, boolean>;
export type Selection = { index: number; draft: IntervalDraft; expanded: boolean };
export const zoneColor = (z: number | null) => (z ? 'var(--trainer-z' + z + ')' : 'var(--muted)');
export function RideGraph({
  ride: s,
  trace,
  ftp,
  zones,
  layers,
  selection,
  zoom,
  select,
  preview,
}: {
  ride: Ride;
  trace: TracePoint[];
  ftp: number | null;
  zones: readonly number[];
  layers: Layers;
  selection: Selection | null;
  zoom: number | 'follow' | null;
  select: (index: number) => void;
  preview: (draft: IntervalDraft) => void;
}) {
  const plot = useRef<HTMLDivElement>(null);
  const [size, resize] = useState({ width: 800, height: 300 });
  useEffect(() => {
    const node = plot.current!;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) resize({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const id = useId();
  const drag = useRef<{
    x: number;
    y: number;
    start: IntervalDraft;
    factor: number;
    dx: number;
    dy: number;
  } | null>(null);
  const { width: w, height: h } = size,
    phone = w < 540;
  const secondary = layers.heart || layers.cadence;
  const left = phone ? 31 : 43,
    right = Math.max(left + 1, w - (secondary ? 37 : 16)),
    top = h < 165 ? 18 : 32,
    bottom = Math.max(top + 32, h - 23);
  const elapsed = s.segmentElapsedMs / 1000;
  let total = 0,
    peak = Math.max(100, layers.ftp ? (ftp ?? 0) : 0);
  const blocks = s.plan.segments.map((seg, i) => {
    const d = settings(s, seg),
      bias = biasAt(s, i),
      start = total;
    const span = Math.max(
      d.duration ?? 60,
      i === s.segmentIndex ? (extensionEnd(s) ?? Math.ceil(elapsed)) : 0,
      (s.history[i]?.ms ?? 0) / 1000,
    );
    total += span;
    const a = targetWatts(d, bias),
      b = targetWatts(d, bias, span);
    const band =
      seg.effort.kind === 'band' && seg.effort.midpointWatts === d.watts ? seg.effort : null;
    if (d.mode === 'erg')
      peak = Math.max(peak, a, b, band ? (band.maxWatts * d.scale * bias) / 10000 : 0);
    return { start, span, seg, d, bias, a, b, band };
  });
  const current = blocks[s.segmentIndex]!,
    cursor = current.start + elapsed;
  const focus = zoom === null ? null : blocks[zoom === 'follow' ? s.segmentIndex : zoom];
  const windowSize = focus ? Math.min(total, Math.max(30, focus.span * 2)) : total;
  const start = focus
    ? bound(focus.start + (focus.span - windowSize) / 2, 0, total - windowSize)
    : 0;
  const dx = (right - left) / Math.max(1, windowSize);
  const x = (t: number) => left + (t - start) * dx;
  if (layers.power) for (const p of trace) peak = Math.max(peak, p.power ?? 0);
  const tick = Math.max(25, Math.ceil(peak / (h < 200 ? 3 : 6) / 25) * 25);
  const max = tick * Math.ceil((peak * 1.05) / tick),
    dy = (bottom - top) / max;
  const y = (v: number) => bottom - v * dy;
  const color = (n: number) => zoneColor(zoneNumber(n, zones));
  const clipped = `url(#${id}-clip)`;
  const count = Math.max(2, Math.floor((right - left) / (phone ? 70 : 85)));
  const timeStep =
    [1, 2, 5, 10, 15, 30, 60, 120, 180, 300, 600, 900, 1800, 3600].find(
      (v) => v >= windowSize / count,
    ) ?? Math.ceil(windowSize / count);
  const times = Array.from({ length: count + 1 }, (_, i) => start + i * timeStep).filter(
    (t) => t < start + windowSize - timeStep * 0.7,
  );
  times.push(start + windowSize);
  const cursorX = bound(x(cursor), left, right);
  const point = selection ? blocks[selection.index] : null;
  const draft = selection?.draft;
  const editable = !!selection && selection.index >= s.segmentIndex && s.status !== 'completed';
  const markerX = bound(cursorX, left + 23, right - 24);
  const handle = (kind: 'watts' | 'duration' | 'endWatts', xx: number, yy: number) => {
    if (!draft || !point || !editable || xx < left - 1 || xx > right + 1) return null;
    const title =
      kind === 'duration'
        ? 'Change duration'
        : kind === 'watts'
          ? 'Change power'
          : 'Change end power';
    const change = (e: PointerEvent<HTMLButtonElement>) => {
      const g = drag.current;
      if (!g || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
      if (kind === 'duration')
        preview({
          ...g.start,
          duration: bound(Math.round((g.start.duration ?? 0) + (e.clientX - g.x) / g.dx), 1, 7200),
        });
      else
        preview({
          ...g.start,
          [kind]: bound(
            Math.round((g.start[kind] ?? 0) - (e.clientY - g.y) / g.dy / g.factor),
            1,
            3000,
          ),
        });
    };
    return (
      <button
        className="hb-handle"
        aria-label={title}
        title={title}
        style={{ left: bound(xx, 20, w - 21), top: bound(yy, 20, h - 21) }}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = {
            x: e.clientX,
            y: e.clientY,
            start: draft,
            dx,
            dy,
            factor: (point.bias * draft.scale) / 10000,
          };
        }}
        onPointerMove={change}
        onPointerCancel={() => {
          if (drag.current) preview(drag.current.start);
          drag.current = null;
        }}
        onPointerUp={() => {
          drag.current = null;
        }}
        onKeyDown={(e) => {
          if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
            e.preventDefault();
            preview({
              ...draft,
              [kind]: bound(
                (draft[kind] ?? 0) + (['ArrowUp', 'ArrowRight'].includes(e.key) ? 5 : -5),
                1,
                kind === 'duration' ? 7200 : 3000,
              ),
            });
          }
        }}
      >
        {kind === 'duration' ? '↔' : '↕'}
      </button>
    );
  };
  return (
    <div ref={plot} className="hb-plot">
      <svg
        className="trainer-profile-svg"
        width="100%"
        height="100%"
        aria-label="Workout power profile"
        role="group"
      >
        <defs>
          <clipPath id={id + '-clip'}>
            <rect
              x={left - 1}
              y={top - 2}
              width={Math.max(1, right - left + 2)}
              height={bottom - top + 4}
            />
          </clipPath>
          <pattern id={id + '-hatch'} width="8" height="8" patternUnits="userSpaceOnUse">
            <path d="M0 8L8 0" stroke="var(--muted)" strokeOpacity=".6" />
          </pattern>
        </defs>
        {Array.from({ length: max / tick + 1 }, (_, i) => (
          <g key={i}>
            <line x1={left} x2={right} y1={y(i * tick)} y2={y(i * tick)} stroke="var(--line)" />
            <text x={left - 5} y={y(i * tick) + 4} textAnchor="end">
              {i * tick}
              {i * tick === max && !phone ? ' W' : ''}
            </text>
          </g>
        ))}
        {secondary &&
          [0, 110, 220].map((n) => (
            <text key={n} x={right + 4} y={bottom - ((bottom - top) * n) / 220 + 4}>
              {n}
            </text>
          ))}
        {times.map((t, i) => (
          <g key={i}>
            <line
              x1={x(t)}
              x2={x(t)}
              y1={top}
              y2={bottom}
              stroke="var(--line)"
              strokeDasharray="3 4"
            />
            <text
              x={x(t)}
              y={bottom + 17}
              textAnchor={i === 0 ? 'start' : i === times.length - 1 ? 'end' : 'middle'}
            >
              {formatClock(t)}
            </text>
          </g>
        ))}
        <g clipPath={clipped}>
          {blocks.map(({ start: t, span, d, bias, a, b, seg, band }, i) => {
            const l = x(t),
              end = x(t + span),
              width = Math.max(0.6, end - l - 1),
              past = i < s.segmentIndex,
              live = i === s.segmentIndex,
              chosen = i === selection?.index;
            if (end < left || l > right) return null;
            const erg = d.mode === 'erg',
              ya = erg ? y(a) : y(max * 0.43),
              yb = erg ? y(b) : ya;
            const ramp = erg && a !== b;
            const grad = id + '-g' + i;
            const mid = brief(d, bias, seg);
            const p = `M${l} ${bottom} V${ya} L${x(t + (d.duration ?? span))} ${yb} H${l + width} V${bottom}Z`;
            const marks = [
              0,
              ...zones
                .map((v) => (v - a) / (b - a))
                .filter((k) => k > 0 && k < 1)
                .sort((a, b) => a - b),
              1,
            ];
            const text =
              label(seg) + ' · ' + mid + ' · ' + (d.duration ? formatClock(d.duration) : 'Open');
            return (
              <g
                key={seg.id}
                role="button"
                aria-label={text}
                aria-pressed={chosen}
                tabIndex={0}
                className="trainer-seg-group"
                data-current={live}
                data-past={past}
                opacity={past && !chosen ? 0.44 : 1}
                onClick={() => select(i)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    e.stopPropagation();
                    select(i);
                  }
                }}
              >
                <title>
                  {text}
                  {seg.settings ? ' · Modified' : ''}
                </title>
                <rect x={l} width={width} y={top} height={bottom - top} fill="transparent" />
                {ramp && (
                  <linearGradient id={grad}>
                    {marks.slice(1).flatMap((m, k) => {
                      const c = color(a + ((b - a) * (marks[k]! + m)) / 2);
                      return [
                        <stop key={k + 'a'} offset={marks[k]} stopColor={c} />,
                        <stop key={k + 'b'} offset={m} stopColor={c} />,
                      ];
                    })}
                  </linearGradient>
                )}
                <path
                  d={p}
                  fill={erg ? (ramp ? 'url(#' + grad + ')' : color(a)) : 'var(--muted)'}
                  fillOpacity={erg ? (live ? 1 : 0.8) : 0.34}
                  stroke={chosen ? 'var(--accent-ink)' : live ? 'var(--text)' : 'none'}
                  strokeWidth={2}
                  strokeDasharray={d.duration === null ? '4 3' : undefined}
                />
                {!erg && <path d={p} fill={'url(#' + id + '-hatch)'} />}
                {erg && band && (
                  <>
                    <rect
                      x={l}
                      width={width}
                      y={y((band.maxWatts * bias * d.scale) / 10000)}
                      height={((band.maxWatts - band.minWatts) * dy * bias * d.scale) / 10000}
                      fill={color(a)}
                      opacity=".65"
                    />
                    <line
                      x1={l}
                      x2={l + width}
                      y1={ya}
                      y2={ya}
                      stroke="var(--text)"
                      strokeWidth="2"
                    />
                  </>
                )}
                {seg.settings && width > 14 && (
                  <circle
                    cx={l + 7}
                    cy={bottom - 7}
                    r={3.5}
                    fill="var(--accent)"
                    stroke="var(--bg)"
                  />
                )}
                {!phone && width > mid.length * 7 + 6 && Math.min(ya, yb) > top + 15 && (
                  <text
                    x={l + width / 2}
                    y={Math.min(ya, yb) - 7}
                    textAnchor="middle"
                    className="hb-label"
                  >
                    {mid}
                  </text>
                )}
                {width > 40 && bottom - Math.max(ya, yb) > 22 && (
                  <text
                    className={erg ? 'hb-ink' : 'hb-label'}
                    x={l + width / 2}
                    y={bottom - 7}
                    textAnchor="middle"
                  >
                    {d.hold && i >= s.segmentIndex
                      ? '∞'
                      : (seg.repetitions ?? 1) > 1
                        ? seg.occurrence + '/' + seg.repetitions
                        : d.duration === null
                          ? 'Lap'
                          : d.mode === 'resistance'
                            ? 'Load'
                            : modes[d.mode]}
                  </text>
                )}
              </g>
            );
          })}
          <g pointerEvents="none">
            {ftp && layers.ftp && (
              <>
                <line
                  x1={left}
                  x2={right}
                  y1={y(ftp)}
                  y2={y(ftp)}
                  stroke="var(--text)"
                  strokeDasharray="6 4"
                  opacity=".7"
                />
                <text className="hb-label" x={right - 1} y={y(ftp) - 4} textAnchor="end">
                  FTP {ftp}
                </text>
              </>
            )}
            {(['power', 'heart', 'cadence'] as const).map((key) => {
              if (!layers[key]) return null;
              let path = '',
                prior = -2,
                priorX = -1;
              for (const p of trace) {
                const block = blocks[p.index],
                  v = p[key];
                if (!block || v === null) continue;
                const xx = x(block.start + p.offset);
                if (xx < left || xx > right) continue;
                path +=
                  (p.second - prior > 1 || xx < priorX ? 'M' : 'L') +
                  xx.toFixed(1) +
                  ' ' +
                  (key === 'power' ? y(v) : bottom - ((bottom - top) * v) / 220).toFixed(1);
                prior = p.second;
                priorX = xx;
              }
              return (
                <path
                  key={key}
                  d={path}
                  fill="none"
                  stroke={'var(--hb-' + key + ')'}
                  strokeWidth="1.8"
                  strokeLinejoin="round"
                />
              );
            })}
            {point && draft && editable && (
              <rect
                x={x(point.start)}
                y={top}
                width={Math.max(1, dx * (draft.duration ?? point.span))}
                height={bottom - top}
                fill="var(--accent-soft)"
                stroke="var(--accent-ink)"
                strokeWidth="2"
                strokeDasharray="5 4"
              />
            )}
            {point && draft && editable && draft.mode === 'erg' && (
              <line
                x1={x(point.start)}
                x2={x(point.start + (draft.duration ?? point.span))}
                y1={y(targetWatts(draft, point.bias))}
                y2={y(targetWatts(draft, point.bias, draft.duration ?? 0))}
                stroke="var(--text)"
                strokeWidth="2"
                strokeDasharray="4 3"
              />
            )}
          </g>
        </g>
        {x(cursor) >= left && x(cursor) <= right && (
          <g pointerEvents="none">
            <line
              x1={cursorX}
              x2={cursorX}
              y1={18}
              y2={bottom}
              stroke="var(--accent)"
              strokeWidth="2.5"
            />
            <rect x={markerX - 26} y={0} width={52} height={18} rx={4} fill="var(--accent)" />
            <text className="hb-ink" x={markerX} y="13" textAnchor="middle">
              {formatClock(cursor)}
            </text>
          </g>
        )}
      </svg>
      {draft && point && (
        <>
          {draft.mode === 'erg' &&
            handle(
              'watts',
              x(point.start + (draft.endWatts ? 0 : (draft.duration ?? point.span) / 2)),
              y(targetWatts(draft, point.bias)),
            )}
          {draft.mode === 'erg' &&
            draft.endWatts != null &&
            handle(
              'endWatts',
              x(point.start + (draft.duration ?? point.span)),
              y(targetWatts(draft, point.bias, draft.duration ?? 0)),
            )}
          {draft.duration !== null &&
            handle('duration', x(point.start + draft.duration), bottom - 24)}
        </>
      )}
    </div>
  );
}
