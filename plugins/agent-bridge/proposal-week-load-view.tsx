import { useId, useState } from 'react';
import { Bike, ChartColumn, ChevronDown, Footprints, Timer } from 'lucide-react';
import { Button, dateLabel, distance, duration } from '@athlete-panel/ui';
import type { PlannedLoad } from '@athlete-panel/contracts';
import type { MetricTotal } from '../training/public/shared';

export type WeekLoad = PlannedLoad['weeks'][number];

const isSame = (a: MetricTotal, b: MetricTotal) =>
  a.value === b.value && a.knownCount === b.knownCount && a.missingCount === b.missingCount;
const hasSessions = (metric: MetricTotal) => metric.knownCount + metric.missingCount > 0;
const totalText = (metric: MetricTotal, format: (value: number) => string) =>
  metric.value === null ? 'unknown' : `${format(metric.value)}${metric.missingCount ? '+' : ''}`;

// Compare all affected days on one scale, even while filtering or collapsing weeks.
export function chartPeakSeconds(weeks: WeekLoad[]) {
  let peak = 1;
  for (const week of weeks)
    for (const day of week.dailyDurationSeconds ?? [])
      peak = Math.max(peak, day.now.value ?? 0, day.afterProposal.value ?? 0);
  return peak;
}

function ComparisonValues({
  now,
  afterProposal,
  format,
}: {
  now: MetricTotal;
  afterProposal: MetricTotal;
  format: (value: number) => string;
}) {
  if (isSame(now, afterProposal)) return totalText(now, format);
  return (
    <>
      <span>{totalText(now, format)}</span>
      <span aria-hidden="true" className="proposal-value-arrow">
        {' '}
        →{' '}
      </span>
      <span className="sr-only"> to </span>
      <strong>{totalText(afterProposal, format)}</strong>
    </>
  );
}

export function WeekDuration({ load }: { load: WeekLoad }) {
  return (
    <span className="proposal-week-duration">
      <Timer size={14} aria-hidden="true" />
      <span className="sr-only">Planned duration </span>
      <ComparisonValues
        now={load.now.durationSeconds}
        afterProposal={load.afterProposal.durationSeconds}
        format={duration}
      />
    </span>
  );
}

export function weekTimeChange(load: WeekLoad) {
  const now = load.now.durationSeconds;
  const after = load.afterProposal.durationSeconds;
  if (now.missingCount || after.missingCount || now.value === null || after.value === null)
    return null;
  const delta = after.value - now.value;
  if (!delta) return null;
  const amount = Math.abs(delta) < 60 ? 'Under 1 min' : duration(Math.abs(delta));
  return `${amount} ${delta > 0 ? 'more' : 'less'} training`;
}

export function ProposalDayChart({
  load,
  peak = chartPeakSeconds([load]),
}: {
  load: WeekLoad;
  peak?: number;
}) {
  const [expanded, setExpanded] = useState(false);
  const chartId = useId();
  const [picked, setPicked] = useState<string>();
  const [hovered, setHovered] = useState<string>();
  const days = load.dailyDurationSeconds;
  if (!days?.length) return null;
  const minutes = (metric: MetricTotal) =>
    totalText(metric, (n) => (n > 0 && n < 60 ? '<1' : String(Math.round(n / 60))));
  const active = days.find((day) => day.date === (hovered ?? picked));
  const label = (day: (typeof days)[number]) =>
    `${dateLabel(day.date, { weekday: 'short', day: 'numeric', month: 'short' })} · Current ${minutes(day.now)} → Proposed ${minutes(day.afterProposal)}${day.afterProposal.value === null ? '' : ' min'}`;
  return (
    <>
      <Button
        className="proposal-chart-toggle"
        variant="ghost"
        aria-expanded={expanded}
        aria-controls={chartId}
        onClick={() => setExpanded((value) => !value)}
      >
        <ChartColumn aria-hidden="true" size={16} /> Daily chart{' '}
        <ChevronDown size={14} aria-hidden="true" />
      </Button>
      <figure className="proposal-day-chart" id={chartId} aria-label="Planned minutes by day">
        <div className="proposal-bars" onMouseLeave={() => setHovered(undefined)}>
          {days.map((day) => (
            <Button
              type="button"
              variant="ghost"
              key={day.date}
              aria-label={label(day)}
              aria-pressed={picked === day.date}
              onMouseEnter={() => setHovered(day.date)}
              onFocus={() => setHovered(day.date)}
              onBlur={() => setHovered(undefined)}
              onClick={() => setPicked(picked === day.date ? undefined : day.date)}
            >
              <span className="proposal-bar-pair" aria-hidden="true">
                {[day.now, day.afterProposal].map((metric, index) => (
                  <span
                    key={index}
                    className={metric.value === null ? 'missing' : undefined}
                    style={{
                      height: metric.value === null ? undefined : `${(100 * metric.value) / peak}%`,
                    }}
                  >
                    {metric.missingCount > 0 && <b>{metric.value === null ? '?' : '+'}</b>}
                  </span>
                ))}
              </span>
              {dateLabel(day.date, { weekday: 'short' })}
            </Button>
          ))}
        </div>
        <figcaption>
          {active ? (
            label(active)
          ) : (
            <>
              Minutes <span>Current</span>
              <span>Proposed</span>
              {days.some((day) => day.now.value === null || day.afterProposal.value === null) &&
                '? Unknown'}
            </>
          )}
        </figcaption>
      </figure>
    </>
  );
}

function loadMetrics(load: WeekLoad, units: 'metric' | 'imperial') {
  const formatDistance = (meters: number) => distance(meters, units);
  return [
    {
      label: 'Duration',
      Icon: Timer,
      now: load.now.durationSeconds,
      afterProposal: load.afterProposal.durationSeconds,
      format: duration,
    },
    {
      label: 'Running',
      Icon: Footprints,
      now: load.now.distanceMeters.running,
      afterProposal: load.afterProposal.distanceMeters.running,
      format: formatDistance,
    },
    {
      label: 'Cycling',
      Icon: Bike,
      now: load.now.distanceMeters.cycling,
      afterProposal: load.afterProposal.distanceMeters.cycling,
      format: formatDistance,
    },
  ].filter(
    (metric, index) => index === 0 || hasSessions(metric.now) || hasSessions(metric.afterProposal),
  );
}

type LoadMetric = ReturnType<typeof loadMetrics>[number];

function CoverageNote({ metrics }: { metrics: LoadMetric[] }) {
  const partial = metrics.some((metric) =>
    [metric.now, metric.afterProposal].some(
      (total) => total.value !== null && total.missingCount > 0,
    ),
  );
  return partial ? (
    <p className="proposal-week-load-note">
      + means some planned sessions have no value, so the total is at least this.
    </p>
  ) : null;
}

export function ProposalWeekLoad({
  load,
  units,
}: {
  load: WeekLoad;
  units: 'metric' | 'imperial';
}) {
  const metrics = loadMetrics(load, units);
  const unchanged = metrics.every((metric) => isSame(metric.now, metric.afterProposal));
  return (
    <div className="proposal-week-load">
      <p className={unchanged ? 'proposal-week-load-title' : 'sr-only'}>
        {unchanged
          ? 'Planned load, unchanged by this proposal'
          : 'Planned load, now to after proposal'}
      </p>
      <dl>
        {metrics.map(({ Icon, ...metric }) => (
          <div key={metric.label}>
            <dt>
              <Icon size={16} aria-hidden="true" />
              {metric.label}
            </dt>
            <dd>
              <ComparisonValues {...metric} />
            </dd>
          </div>
        ))}
      </dl>
      <CoverageNote metrics={metrics} />
    </div>
  );
}
