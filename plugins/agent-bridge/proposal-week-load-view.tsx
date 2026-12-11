import { distance, duration } from '@athlete-panel/ui';
import type { PlannedLoad } from '@athlete-panel/contracts';
import type { MetricTotal } from '../training/public/shared';

type WeekLoad = PlannedLoad['weeks'][number];

const isSame = (a: MetricTotal, b: MetricTotal) =>
  a.value === b.value && a.knownCount === b.knownCount && a.missingCount === b.missingCount;
const hasSessions = (metric: MetricTotal) => metric.knownCount + metric.missingCount > 0;
const totalText = (metric: MetricTotal, format: (value: number) => string) =>
  metric.value === null ? 'unknown' : `${format(metric.value)}${metric.missingCount ? '+' : ''}`;

export function ProposalWeekLoad({
  load,
  units,
}: {
  load: WeekLoad;
  units: 'metric' | 'imperial';
}) {
  const formatDistance = (meters: number) => distance(meters, units);
  const metrics = [
    {
      label: 'Duration',
      now: load.now.durationSeconds,
      afterProposal: load.afterProposal.durationSeconds,
      format: duration,
    },
    {
      label: 'Running',
      now: load.now.distanceMeters.running,
      afterProposal: load.afterProposal.distanceMeters.running,
      format: formatDistance,
    },
    {
      label: 'Cycling',
      now: load.now.distanceMeters.cycling,
      afterProposal: load.afterProposal.distanceMeters.cycling,
      format: formatDistance,
    },
  ].filter(
    (metric, index) => index === 0 || hasSessions(metric.now) || hasSessions(metric.afterProposal),
  );
  const unchanged = metrics.every((metric) => isSame(metric.now, metric.afterProposal));
  const hasPartialTotal = metrics.some((metric) =>
    [metric.now, metric.afterProposal].some(
      (total) => total.value !== null && total.missingCount > 0,
    ),
  );
  return (
    <div className="proposal-week-load">
      <p className="proposal-week-load-title">
        {unchanged
          ? 'Planned load, unchanged by this proposal'
          : 'Planned load, now to after proposal'}
      </p>
      <dl>
        {metrics.map((metric) => (
          <div key={metric.label}>
            <dt>{metric.label}</dt>
            <dd>
              {unchanged ? (
                totalText(metric.now, metric.format)
              ) : (
                <>
                  {totalText(metric.now, metric.format)}
                  <span aria-hidden="true"> → </span>
                  <span className="sr-only"> to </span>
                  <strong>{totalText(metric.afterProposal, metric.format)}</strong>
                </>
              )}
            </dd>
          </div>
        ))}
      </dl>
      {hasPartialTotal && (
        <p className="proposal-week-load-note">
          + means some planned sessions have no value, so the total is at least this.
        </p>
      )}
    </div>
  );
}
