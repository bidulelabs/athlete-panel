import { useMemo, useState } from 'react';
import { ArrowLeftRight, Link2, X } from 'lucide-react';
import { Button } from '@athlete-panel/ui';
import {
  intervalPath,
  intervalEvidenceSchema,
  sameRecording,
  type RaceInterval,
  type IntervalStats,
  type RecordingTraces,
} from '@athlete-panel/contracts';
import { intervalStats } from './interval-stats';
import { clock, nearest, type Axis, type TraceUnits } from './trace-display';

export function openingInterval(trace: RecordingTraces) {
  const query = new URLSearchParams(location.search);
  if (!query.has('recording')) return {};
  const parsed = intervalEvidenceSchema.safeParse({
    stamp: {
      version: Number(query.get('version')),
      recordingRevision: Number(query.get('revision')),
      key: query.get('recording'),
    },
    interval: {
      axis: query.get('axis'),
      from: Number(query.get('from')?.trim() || NaN),
      to: Number(query.get('to')?.trim() || NaN),
    },
  });
  if (
    !parsed.success ||
    !sameRecording(trace.recording.intervalAccess?.stamp, parsed.data.stamp) ||
    !intervalStats(trace, parsed.data.interval, !!trace.recording.coverage?.recordedPauses, false)
  )
    return { stale: true };
  return { selection: parsed.data.interval };
}

// When editing an opened link, discard its old bounds so a refresh cannot restore them.
function clearLinkedInterval() {
  const url = new URL(location.href);
  if (!url.searchParams.has('recording')) return;
  for (const key of ['version', 'revision', 'recording', 'axis', 'from', 'to'])
    url.searchParams.delete(key);
  window.history.replaceState(window.history.state, '', url);
}

function label(axis: Axis, n: number, units: TraceUnits) {
  return axis === 'meters' ? units.distance(n) : clock(n);
}
function rangeText(r: RaceInterval, units: TraceUnits) {
  return label(r.axis, r.from, units) + ' – ' + label(r.axis, r.to, units);
}
function IntervalRow({
  stats,
  units,
  title,
}: {
  stats: IntervalStats;
  units: TraceUnits;
  title: string;
}) {
  const height = (n: number | null) =>
    n === null ? '—' : units.value('elevation', n) + ' ' + units.labels.elevation;
  const seconds = (n: number | null) => (n === null ? '—' : clock(n));
  const { sensors } = stats;
  const metric = (value: number | null | undefined, unit: string) =>
    value == null ? '—' : Math.round(value) + ' ' + unit;
  const stop = stats.recordedPauseSeconds ?? stats.detectedPauseSeconds;
  return (
    <section className="interval-row">
      <h4>{title}</h4>
      <dl>
        <div>
          <dt>Elapsed</dt>
          <dd>{clock(stats.elapsedSeconds)}</dd>
        </div>
        <div>
          <dt>Moving</dt>
          <dd>{seconds(stats.movingSeconds)}</dd>
        </div>
        <div>
          <dt>{stats.recordedPauseSeconds !== null ? 'Recorded stop' : 'Detected stop'}</dt>
          <dd>{seconds(stop)}</dd>
        </div>
        <div>
          <dt>Distance</dt>
          <dd>{stats.distanceMeters === null ? '—' : units.distance(stats.distanceMeters)}</dd>
        </div>
        <div>
          <dt>Ascent / descent</dt>
          <dd>
            {height(stats.ascentMeters)} / {height(stats.descentMeters)}
          </dd>
        </div>
        <div>
          <dt>Pace</dt>
          <dd>
            {stats.paceSecondsPerKm === null
              ? '—'
              : units.value('pace', stats.paceSecondsPerKm) + units.labels.pace}
          </dd>
        </div>
        <div>
          <dt>Mean HR</dt>
          <dd>{metric(sensors?.heartRateBpm.mean, 'bpm')}</dd>
        </div>
        <div>
          <dt>Cadence</dt>
          <dd>{metric(sensors?.cadenceCyclesPerMinute.mean, 'cyc/min')}</dd>
        </div>
      </dl>
      {!!stats.gaps && (
        <p>
          {stats.gaps} {stats.gaps === 1 ? 'gap' : 'gaps'} · {clock(stats.excludedSeconds)}{' '}
          excluded. Totals cover measured stretches only.
        </p>
      )}
      <p>
        Coverage · Elevation {clock(stats.elevationCoverageSeconds)} · Heart rate{' '}
        {clock(sensors?.heartRateBpm.coveredSeconds ?? 0)} · Cadence{' '}
        {clock(sensors?.cadenceCyclesPerMinute.coveredSeconds ?? 0)}
      </p>
    </section>
  );
}

export function useSelection(
  trace: RecordingTraces,
  initial: ReturnType<typeof openingInterval>,
  axis: Axis,
) {
  const [range, choose] = useState<RaceInterval | undefined>(initial.selection);
  const [pinned, pin] = useState<RaceInterval>();
  const [anchor, setAnchor] = useState<{ value: number; end: boolean; axis: Axis }>();
  const [error, warn] = useState(
    initial.stale ? 'This recording changed or the link is invalid. Select a new interval.' : '',
  );
  const statsFor = (r: RaceInterval) =>
    intervalStats(trace, r, !!trace.recording.coverage?.recordedPauses, true);
  const stats = useMemo(() => range && statsFor(range), [trace, range]);
  const baseline = useMemo(() => pinned && statsFor(pinned), [trace, pinned]);
  function reset() {
    clearLinkedInterval();
    choose(undefined);
    pin(undefined);
    warn('');
    setAnchor(undefined);
  }
  function select(from: number, to: number, onAxis: Axis = axis) {
    if (!(to > from)) {
      warn('Choose an end after the start.');
      return;
    }
    clearLinkedInterval();
    choose({ axis: onAxis, from, to });
    setAnchor(undefined);
    warn('');
  }
  function mark(value: number, end: boolean) {
    if (anchor && anchor.axis === axis && anchor.end !== end) {
      select(end ? anchor.value : value, end ? value : anchor.value);
    } else {
      clearLinkedInterval();
      choose(undefined);
      setAnchor({ axis, value, end });
      warn('');
    }
  }
  const project = (n: number) =>
    range?.axis === axis ? n : trace.points[nearest(trace.points, range!.axis, n)]![axis];
  const extent = range ? { from: project(range.from), to: project(range.to) } : undefined;
  return {
    range,
    stats,
    pinned,
    baseline,
    error,
    anchor,
    extent,
    reset,
    select,
    mark,
    compare() {
      pin(range);
      choose(undefined);
      setAnchor(undefined);
      warn('');
    },
  };
}

export function IntervalPanel({
  selection,
  trace,
  axis,
  index,
  units,
  stop,
}: {
  selection: ReturnType<typeof useSelection>;
  trace: RecordingTraces;
  axis: Axis;
  index: number;
  units: TraceUnits;
  stop: () => void;
}) {
  const { range, stats, pinned, baseline, error, anchor, mark, reset, compare } = selection;
  const stamp = trace.recording.intervalAccess?.stamp;
  const value = trace.points[index]![axis];
  return (
    <section className="trace-section" aria-label="Interval analysis">
      <div className="trace-bounds">
        <strong>Interval</strong>
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            stop();
            mark(value, false);
          }}
        >
          Set start
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            stop();
            mark(value, true);
          }}
        >
          Set end
        </Button>
        {stats && !pinned && (
          <Button size="sm" variant="outline" onClick={compare}>
            <ArrowLeftRight />
            Compare
          </Button>
        )}
        {!range && !anchor && !error && (
          <span>
            {pinned
              ? 'Choose a second section.'
              : 'Drag on a chart or set both ends with the cursor.'}
          </span>
        )}
        {anchor && (
          <span role="status">
            {anchor.end ? 'End' : 'Start'} at {label(anchor.axis, anchor.value, units)}.{' '}
            {anchor.axis === axis
              ? 'Move the cursor and set the other end.'
              : 'Set both ends on the same axis.'}
          </span>
        )}
        {range && stamp && stats && (
          <a href={intervalPath(trace.recording.raceId, { stamp, interval: range })}>
            <Link2 size={14} />
            Interval link
          </a>
        )}
        {(range || anchor || error || pinned) && (
          <Button size="sm" variant="ghost" onClick={reset}>
            <X />
            Clear
          </Button>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
      {range && !stats && (
        <p role="alert">
          This boundary falls inside a gap or pause. Choose another point or use elapsed time.
        </p>
      )}
      {pinned && baseline && (
        <IntervalRow stats={baseline} title={'A · ' + rangeText(pinned, units)} units={units} />
      )}
      {range && stats && (
        <IntervalRow
          stats={stats}
          title={(pinned ? 'B · ' : '') + rangeText(range, units)}
          units={units}
        />
      )}
      {baseline && stats && (
        <p>
          Section B took {clock(Math.abs(stats.elapsedSeconds - baseline.elapsedSeconds))}{' '}
          {stats.elapsedSeconds >= baseline.elapsedSeconds ? 'longer' : 'less'} than A.
          {stats.stoppedSeconds !== null && baseline.stoppedSeconds !== null
            ? ' Stop time changed by ' +
              (stats.stoppedSeconds >= baseline.stoppedSeconds ? '+' : '−') +
              clock(Math.abs(stats.stoppedSeconds - baseline.stoppedSeconds)) +
              '.'
            : ' Gaps or missing measurements prevent a complete stop comparison.'}
        </p>
      )}
      {(stats || baseline) && (
        <p>
          Sensor averages need 30 seconds across at least three measured spans. A dash means
          insufficient data.
        </p>
      )}
    </section>
  );
}
