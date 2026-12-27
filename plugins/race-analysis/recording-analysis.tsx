'use client';
import { useEffect, useMemo, useState, useRef } from 'react';
import {
  Activity,
  ChevronLeft,
  ChevronRight,
  Pause,
  Play,
  SlidersHorizontal,
  TimerOff,
  Unplug,
} from 'lucide-react';
import {
  Button,
  Checkbox,
  Popover,
  PopoverTrigger,
  PopoverContent,
  useWorkspace,
} from '@athlete-panel/ui';
import type { RecordingTraces, TracePoint } from '@athlete-panel/contracts';
import {
  clock,
  displayUnits,
  metricNames,
  metrics,
  nearest,
  traceEvents,
  type Axis,
  type Metric,
  type TraceUnits,
} from './trace-display';
import { recordingFacts } from './overview-model';
import { IntervalPanel, useSelection, openingInterval } from './interval-selection';
import { SplitPanel } from './split-panel';
import { TraceMap } from './trace-map';
import { TraceCharts } from './trace-charts';
import './recording-analysis.css';

function Readings({
  points,
  units,
  index,
  select,
  visible,
}: {
  points: TracePoint[];
  units: TraceUnits;
  index: number;
  select: (i: number) => void;
  visible: Metric[];
}) {
  const first = Math.max(0, Math.min(index - 3, points.length - 7));
  return (
    <details className="trace-readings">
      <summary>
        Sample data <span>{points.length.toLocaleString('en-US')} points</span>
      </summary>
      <div>
        <table>
          <thead>
            <tr>
              <th>Point</th>
              <th>Elapsed</th>
              <th>Distance</th>
              {visible.map((m) => (
                <th key={m}>
                  {metricNames[m]} ({units.labels[m]})
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {points.slice(first, first + 7).map((p, i) => (
              <tr key={first + i} aria-current={first + i === index}>
                <td>
                  <button type="button" onClick={() => select(first + i)}>
                    {first + i + 1}
                  </button>
                </td>
                <td>{clock(p.seconds)}</td>
                <td>{units.distance(p.meters)}</td>
                {visible.map((m) => (
                  <td key={m}>{units.value(m, p[m])}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p>
        {points[index]!.position?.map((v) => v.toFixed(5)).join(', ') ||
          'No GPS fix at this point.'}
      </p>
    </details>
  );
}

function TraceHeader({
  trace,
  units,
  axis,
  setAxis,
  available,
  visible,
  show,
}: {
  trace: RecordingTraces;
  units: TraceUnits;
  axis: Axis;
  setAxis: (axis: Axis) => void;
  available: Metric[];
  visible: Metric[];
  show: (metrics: Metric[]) => void;
}) {
  const { points, recording, partialDistance } = trace;
  const total = points.at(-1)!;
  return (
    <header className="trace-header">
      <div className="trace-title">
        <Activity size={17} />
        <strong>Recorded</strong>
        <span>{recording.coverage?.format.toUpperCase()}</span>
        <span>
          {total.meters > 0 && units.distance(total.meters) + (partialDistance ? ' partial' : '')}
          {total.meters > 0 && ' · '}
          {clock(total.seconds)}
        </span>
      </div>
      <div className="trace-actions">
        <div className="trace-axis" role="group" aria-label="Chart axis">
          {(['meters', 'seconds'] as const).map((a) => (
            <button
              type="button"
              key={a}
              aria-pressed={axis === a}
              disabled={a === 'meters' && !total.meters}
              onClick={() => setAxis(a)}
            >
              {a === 'meters' ? 'Distance' : 'Elapsed time'}
            </button>
          ))}
        </div>
        <Popover>
          <PopoverTrigger asChild>
            <Button variant="outline">
              <SlidersHorizontal /> Charts
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end" className="trace-menu" aria-label="Choose charts">
            <strong>Visible charts</strong>
            {metrics.map((m) => (
              <label key={m}>
                <Checkbox
                  checked={visible.includes(m)}
                  disabled={!available.includes(m) || (visible.length === 1 && visible.includes(m))}
                  onCheckedChange={(v) =>
                    show(metrics.filter((k) => (k === m ? v === true : visible.includes(k))))
                  }
                />
                {metricNames[m]}
                {!available.includes(m) && <small>Unavailable</small>}
              </label>
            ))}
          </PopoverContent>
        </Popover>
      </div>
    </header>
  );
}

function TraceEvents({
  events,
  hasMap,
  axis,
  index,
  jump,
}: {
  events: ReturnType<typeof traceEvents>;
  hasMap: boolean;
  axis: Axis;
  index: number;
  jump: (index: number) => void;
}) {
  const [limit, setLimit] = useState(4);
  return (
    <div className="trace-events">
      {!hasMap && <span>No recorded GPS track</span>}
      {events.length > 0 && <span>Jump to</span>}
      {events.slice(0, limit).map((e, i) => (
        <Button
          variant="outline"
          size="sm"
          key={i}
          onClick={() => jump(e.index)}
          aria-pressed={index === e.index && axis === 'seconds'}
        >
          {e.label === 'Pause' ? <TimerOff /> : <Unplug />}
          {e.label} · {clock(e.start)} <small>({clock(e.end - e.start)})</small>
        </Button>
      ))}
      {events.length > 4 && (
        <Button variant="link" onClick={() => setLimit(limit >= events.length ? 4 : limit + 12)}>
          {limit >= events.length
            ? 'Show fewer'
            : 'Show ' + Math.min(12, events.length - limit) + ' more'}
        </Button>
      )}
      {!events.length && hasMap && (
        <span>Follow the route or drag across a chart to inspect a point.</span>
      )}
      <details>
        <summary>How to read this</summary>
        <p>
          Hover, tap or drag to select a point. Use the slider’s arrow keys for one sample at a
          time, including stops. Replay advances by sample order. Elapsed time includes pauses and
          gaps.
        </p>
        <p>
          Pauses come from the watch timer. A break in recording does not prove a stop. Blank
          readings stay blank. Distance uses device changes or adjacent GPS fixes. Pace, gradient
          and vertical speed use up to 30 uninterrupted seconds. Gradient needs at least 10 m.
          Cadence stays in recorded cycles per minute. Interval pace includes measured stationary
          time but omits gaps and timer stops. Without timer evidence, at least ten seconds of
          unchanged distance counts as a detected stop. Sensor averages are weighted by covered
          time.
        </p>
      </details>
    </div>
  );
}

function initialPoint(points: TracePoint[]) {
  // Start at the highest recorded elevation. Fall back to the middle for indoor streams.
  return points.reduce(
    (best, p, i) =>
      (p.elevation ?? -Infinity) > (points[best]!.elevation ?? -Infinity) ? i : best,
    Math.floor(points.length / 2),
  );
}

function Explorer({
  comparison,
  trace,
  units,
  trail,
}: {
  trace: RecordingTraces;
  units: TraceUnits;
  trail: boolean;
  comparison?: boolean;
}) {
  const profile = useRef<HTMLDivElement>(null);
  const { points, recording } = trace;
  const total = points.at(-1)!;
  const [opening] = useState(() => openingInterval(trace));
  const [index, setIndex] = useState(() =>
    opening.selection
      ? nearest(points, opening.selection.axis, opening.selection.from)
      : initialPoint(points),
  );
  const [axis, setAxis] = useState<Axis>(
    opening.selection?.axis ?? (total.meters ? 'meters' : 'seconds'),
  );
  const selection = useSelection(trace, opening, axis);
  const [playing, setPlaying] = useState(false);

  const events = useMemo(() => traceEvents(trace), [trace]);
  const available = useMemo(
    () => metrics.filter((k) => points.some((p) => p[k] !== null)),
    [points],
  );
  const [visible, show] = useState<Metric[]>(() => available.slice(0, comparison ? 1 : 4));
  const p = points[index]!;
  const hasMap = !comparison && !!recording.coverage?.series.position;
  const select = (at: number) => {
    setPlaying(false);
    setIndex(at);
  };
  const [start, setStart] = useState(0);
  useEffect(() => {
    if (!playing) return;
    const began = performance.now();
    const timer = window.setInterval(() => {
      const i =
        start + Math.floor((performance.now() - began) / Math.min(300, 30000 / points.length));
      setIndex(Math.min(i, points.length - 1));
      if (i >= points.length - 1) setPlaying(false);
    }, 50);
    return () => window.clearInterval(timer);
  }, [playing, points.length, start]);
  const jump = (i: number) => {
    setAxis('seconds');
    select(i);
  };
  const readout = (total.meters ? units.distance(p.meters) + ' · ' : '') + clock(p.seconds);
  return (
    <section className="trace-view race-analysis" aria-label="Recorded effort">
      <TraceHeader {...{ trace, units, axis, setAxis, available, visible, show }} />
      <div ref={profile} className="trace-instrument">
        <div className="trace-main" data-map={hasMap}>
          {hasMap && (
            <TraceMap
              range={selection.stats ? selection.range : undefined}
              {...{ points, units, index, select }}
            />
          )}
          <TraceCharts
            {...{ points, units, index, select, axis, visible, events }}
            extent={selection.extent}
            choose={selection.select}
          />
        </div>
        <div className="trace-player">
          <div>
            <Button
              size="icon"
              className="trace-play"
              aria-label={playing ? 'Pause replay' : 'Play recording'}
              onClick={() => {
                setStart(index === points.length - 1 ? 0 : index);
                setPlaying(!playing);
              }}
              disabled={points.length < 2}
            >
              {playing ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}
            </Button>
            <Button
              variant="ghost"
              size="icon"
              aria-label="Previous point"
              disabled={!index}
              onClick={() => select(index - 1)}
            >
              <ChevronLeft />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              aria-label="Next point"
              disabled={index === points.length - 1}
              onClick={() => select(index + 1)}
            >
              <ChevronRight />
            </Button>
          </div>
          <input
            aria-label="Recording point"
            aria-valuetext={readout + ', point ' + (index + 1)}
            type="range"
            min={0}
            max={points.length - 1}
            value={index}
            onChange={(e) => select(e.currentTarget.valueAsNumber)}
          />
          <div className="trace-time">
            <strong>{total.meters > 0 ? units.distance(p.meters) : 'Point ' + (index + 1)}</strong>
            <span>{clock(p.seconds)}</span>
          </div>
        </div>
      </div>
      <IntervalPanel {...{ trace, units, axis, index, selection }} stop={() => setPlaying(false)} />
      {!comparison && recording.splitAccess && (
        <SplitPanel
          {...{ trace, units, trail }}
          range={selection.range}
          inspect={({ from, to }) => {
            selection.select(from, to, 'meters');
            select(nearest(points, 'meters', from));
            profile.current?.scrollIntoView({ block: 'center' });
          }}
        />
      )}
      {!comparison && <TraceEvents {...{ events, hasMap, axis, index, jump }} />}
      {!comparison && <Readings {...{ points, units, visible, index, select }} />}
    </section>
  );
}

export function RecordingAnalysis({
  raceId,
  onMatch,
  comparison,
}: {
  raceId: string;
  onMatch: () => void;
  comparison?: boolean;
}) {
  const { request, data } = useWorkspace();
  const [trace, setTrace] = useState<RecordingTraces>();
  const [failed, setFailed] = useState(false);
  const [attempt, retry] = useState(0);
  const units = useMemo(
    () => displayUnits(data.profile?.units === 'imperial'),
    [data.profile?.units],
  );
  const link = data.raceLinks.find((l) => l.eventId === raceId);
  useEffect(() => {
    let active = true;
    void request('race-analysis', 'recording-traces', { raceId })
      .then((result) => {
        if (!active) return;
        if (result.recording.recordingRevision !== (link?.revision ?? null)) {
          setFailed(true);
          return;
        }
        setTrace(result);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [request, raceId, link?.revision, attempt]);
  if (failed)
    return (
      <div className="trace-empty" role="alert">
        Couldn’t load the recording.{' '}
        <Button
          variant="outline"
          onClick={() => {
            setFailed(false);
            retry(attempt + 1);
          }}
        >
          Retry
        </Button>
      </div>
    );
  if (
    !trace ||
    trace.recording.raceId !== raceId ||
    trace.recording.recordingRevision !== (link?.revision ?? null)
  )
    return (
      <p className="trace-empty" role="status">
        Loading recording…
      </p>
    );
  if (trace.points.length)
    return (
      <Explorer
        comparison={comparison}
        key={trace.recording.splitAccess?.stamp.key ?? raceId}
        trace={trace}
        units={units}
        trail={data.events.find((e) => e.id === raceId)?.raceType !== 'road'}
      />
    );
  const status = trace.recording.status;
  return (
    <section className="trace-empty">
      <Activity size={24} />
      {new URLSearchParams(location.search).has('recording') && (
        <p role="status">This interval belongs to an earlier recording.</p>
      )}
      <h2>
        {status === 'route-only'
          ? 'Route without timestamps'
          : status === 'summary-only'
            ? 'Activity summary'
            : 'No recording linked'}
      </h2>
      {status !== 'unlinked' && <SummaryFacts raceId={raceId} units={units} />}
      <p>
        Link a recorded activity or upload a timestamped FIT or GPX to explore your effort. Include
        watch sensors for heart rate and cadence.
      </p>
      <Button onClick={onMatch}>Find matching activities</Button>
    </section>
  );
}

// Legacy snapshots and provider summaries can be outside the calendar’s loaded range.
function SummaryFacts({ raceId, units }: { raceId: string; units: TraceUnits }) {
  const { request } = useWorkspace();
  const [summary, setSummary] = useState<ReturnType<typeof recordingFacts>>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    void request('race-analysis', 'race-history', { raceIds: [raceId], year: 'all' })
      .then(({ rows }) => {
        const row = rows[0];
        if (active && row?.id === raceId && row.hasActivity && row.provider && row.status !== 'dns')
          setSummary(recordingFacts(row, row.provider));
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [request, raceId]);
  if (failed) return <p role="status">Activity summary unavailable.</p>;
  if (!summary) return null;
  return (
    <p>
      {[
        summary.distanceMeters != null && units.distance(summary.distanceMeters),
        summary.durationSeconds != null && clock(summary.durationSeconds),
        summary.ascentMeters != null &&
          units.value('elevation', summary.ascentMeters) + ' ' + units.labels.elevation + ' ascent',
      ]
        .filter(Boolean)
        .join(' · ')}
    </p>
  );
}
