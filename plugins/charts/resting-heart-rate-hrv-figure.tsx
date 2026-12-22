'use client';

import {
  activityProviderLabel,
  chartsUsualRangeLookbackNights,
  type ChartsSummary,
} from '@athlete-panel/contracts';
import { lazy, Suspense } from 'react';
import { ArrowDown, ArrowUp, Check, HeartPulse } from 'lucide-react';
import { dateLabel, EmptyState } from '@athlete-panel/ui';
import { ChartFigure, periodText } from './chart-figure';
import {
  averageMinimumMeasuredNights,
  nightRows,
  nightState,
  recentNights,
  metricUnit,
  usualRangeStandardDeviations,
  usualRangeMinimumNights,
  type NightMetric,
} from './resting-heart-rate-hrv';

const NightlyChart = lazy(() => import('./nightly-chart'));

const sideIcon = { below: ArrowDown, inside: Check, above: ArrowUp } as const;

const nightMetrics: { metric: NightMetric; title: string; name: string }[] = [
  { metric: 'restingHeartRateBpm', title: 'Resting heart rate', name: 'resting heart rate' },
  { metric: 'hrvMilliseconds', title: 'Heart rate variability (HRV)', name: 'HRV' },
];

const sourceText = (source: ChartsSummary['nightSources'][NightMetric]) =>
  source?.leftOut.length
    ? ` Measured by ${activityProviderLabel(source.provider)}; nights from ${source.leftOut.map(activityProviderLabel).join(' and ')} are left out, because two watches measure differently.`
    : '';

export function RestingHeartRateHrvFigure({
  summary,
  today,
  loading,
}: {
  summary: ChartsSummary;
  today: string;
  loading: boolean;
}) {
  const figures = nightMetrics
    .map((item) => ({ ...item, rows: nightRows(summary, item.metric, today) }))
    .filter((item) => item.rows.some((row) => row.value !== null));
  if (!figures.length)
    return (
      <EmptyState icon={<HeartPulse size={25} />} title="No overnight data in this period">
        Resting heart rate and HRV from your watch will appear here.
      </EmptyState>
    );
  return figures.map(({ metric, title, name, rows }) => {
    const mayBeMinimumCount = rows.filter((row) => row.mayBeMinimum).length;
    const { side, averageText, sentence } = nightState(rows, metric, today);
    const SideIcon = side && sideIcon[side];
    return (
      <ChartFigure
        key={metric}
        title={title}
        description={
          <>
            {averageText && (
              <strong className="charts-big-number">
                {averageText}
                <span>{metricUnit[metric]}</span>
              </strong>
            )}
            <span className="charts-answer">
              {SideIcon && <SideIcon size={16} aria-hidden="true" />}
              {sentence}
            </span>
            <span className="charts-note">
              {`Nightly ${name} as dots for the last ${recentNights} nights and its 7-night average as a line (from ${averageMinimumMeasuredNights} nights), ${periodText(summary.weeks)}. The band is your usual range: the average of the previous ${chartsUsualRangeLookbackNights} nights plus or minus ${usualRangeStandardDeviations} standard deviation, shown once ${usualRangeMinimumNights} nights are recorded.${sourceText(summary.nightSources[metric])}${mayBeMinimumCount ? ` On ${mayBeMinimumCount} ${mayBeMinimumCount === 1 ? 'night' : 'nights'} the resting heart rate is a possible daily minimum: Garmin may have reported the lowest heart rate of the day instead of a resting value.` : ''}`}
            </span>
          </>
        }
        legend={[
          { label: 'Last 7 nights', keyClass: 'charts-key-night' },
          { label: '7-night average', keyClass: 'charts-key-average' },
          { label: 'Usual range', keyClass: 'charts-key-usual-range' },
        ]}
        loading={loading}
        chart={
          <Suspense fallback={<div className="charts-plot" />}>
            <NightlyChart rows={rows} unit={metricUnit[metric]} today={today} />
          </Suspense>
        }
        headers={['Night', title, '7-night average', 'Usual range']}
        rows={rows.map((row) => ({
          key: row.date,
          cells: [dateLabel(row.date), row.valueLabel, row.averageLabel, row.usualRangeLabel],
        }))}
      />
    );
  });
}
