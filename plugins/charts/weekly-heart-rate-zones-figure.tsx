'use client';

import type { ChartsSummary } from '@athlete-panel/contracts';
import { lazy, Suspense } from 'react';
import { HeartPulse } from 'lucide-react';
import { EmptyState } from '@athlete-panel/ui';
import { ChartFigure, weekLabel } from './chart-figure';
import { hasZoneData, zoneNumbers, zoneWeeks, zonesHeadline } from './weekly-heart-rate-zones';

const WeeklyHeartRateZonesChart = lazy(() => import('./weekly-heart-rate-zones-chart'));

export function WeeklyHeartRateZonesFigure({
  summary,
  today,
  loading,
}: {
  summary: ChartsSummary;
  today: string;
  loading: boolean;
}) {
  if (!hasZoneData(summary))
    return (
      <EmptyState icon={<HeartPulse size={25} />} title="No heart rate zones in this period">
        Garmin activities recorded with a heart rate monitor will appear here.
      </EmptyState>
    );
  const weeks = zoneWeeks(summary, today);
  return (
    <ChartFigure
      title="Time in heart rate zones"
      description={
        <>
          <span className="charts-answer">{zonesHeadline(summary)}</span>
          <span className="charts-note">
            Garmin's own zones for each activity, which can differ from the zones in Settings.
          </span>
        </>
      }
      legend={zoneNumbers.map((zone) => ({
        label: `Zone ${zone}`,
        keyClass: `charts-key-zone-${zone}`,
      }))}
      loading={loading}
      chart={
        <Suspense fallback={<div className="charts-plot" />}>
          <WeeklyHeartRateZonesChart weeks={weeks} />
        </Suspense>
      }
      headers={['Week', ...zoneNumbers.map((zone) => `Zone ${zone}`), 'Sessions']}
      rows={weeks.map((week) => ({
        key: week.startDate,
        cells: [weekLabel(week), ...week.zoneLabels, week.sessionsLabel],
      }))}
    />
  );
}
