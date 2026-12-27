'use client';

import type { ChartsSummary } from '@athlete-panel/contracts';
import { lazy, Suspense, useState } from 'react';
import { ChartColumn } from 'lucide-react';
import { dateLabel, EmptyState, useWorkspace } from '@athlete-panel/ui';
import { SportReview } from '../training/public/client';
import { useAddressValue } from '@athlete-panel/ui';
import { ChartFigure, weekLabel, type LegendItem } from './chart-figure';
import {
  elevationUnitLabel,
  hasSessionsOrTargets,
  volumeHeadline,
  volumePhases,
  volumeWeeks,
  type VolumeWeek,
} from './volume-and-climbing';

const VolumeAndClimbingChart = lazy(() => import('./volume-and-climbing-chart'));

function latestFinishedWeekIndex(weeks: VolumeWeek[], today: string) {
  const current = weeks.findIndex((week) => week.inProgress);
  if (current >= 0) return Math.max(current - 1, 0);
  const finished = weeks.filter((week) => week.endDate < today).length;
  return Math.max(finished - 1, 0);
}

function SelectedWeek({ week }: { week: VolumeWeek }) {
  const hasSessions = week.recordedSessionCount > 0;
  return (
    <dl className="charts-readout" aria-live="polite">
      <div className="charts-readout-title">
        <dt>Selected week</dt>
        <dd>{`Week of ${dateLabel(week.startDate, { day: 'numeric', month: 'long' })}${week.inProgress ? ' (in progress)' : ''}`}</dd>
      </div>
      <div>
        <dt>Recorded</dt>
        <dd>
          {week.recordedLabel}
          {hasSessions && (
            <small>{`running ${week.runningLabel}, other sports ${week.otherSportsLabel}`}</small>
          )}
        </dd>
      </div>
      <div>
        <dt>Planned</dt>
        <dd>{week.plannedLabel}</dd>
      </div>
      <div>
        <dt>Phase target</dt>
        <dd>{week.targetLabel}</dd>
      </div>
      {hasSessions && (
        <>
          <div>
            <dt>Climbing</dt>
            <dd>
              {week.recordedElevationLabel}
              <small>{`running ${week.runningElevationLabel}`}</small>
            </dd>
          </div>
          <div>
            <dt>Descent</dt>
            <dd>{week.elevationLossLabel}</dd>
          </div>
          <div>
            <dt>Running climb</dt>
            <dd>{week.runningClimb}</dd>
          </div>
        </>
      )}
    </dl>
  );
}

export function VolumeAndClimbingFigure({
  summary,
  today,
  loading,
}: {
  summary: ChartsSummary;
  today: string;
  loading: boolean;
}) {
  const { data } = useWorkspace();
  const [linkedWeek] = useAddressValue('week', '');
  const units = data.profile?.units ?? 'metric';
  const [selectedStartDate, setSelectedStartDate] = useState<string | null>(null);
  if (!hasSessionsOrTargets(summary))
    return (
      <EmptyState icon={<ChartColumn size={25} />} title="No training in this period">
        Planned and recorded sessions will appear here.
      </EmptyState>
    );
  const weeks = volumeWeeks(summary, today, units);
  const phases = volumePhases(data.periods, weeks, summary.volume!.buckets);
  const selectedIndex = weeks.findIndex((week) => week.startDate === selectedStartDate);
  const shownIndex = selectedIndex >= 0 ? selectedIndex : latestFinishedWeekIndex(weeks, today);
  const shown = weeks[shownIndex]!;
  const hasHoursTarget = weeks.some((week) => week.targetHours);
  const hasElevationTarget = weeks.some((week) => week.targetElevation);
  const legend: LegendItem[] = [
    { label: 'Running', keyClass: 'charts-key-running' },
    { label: 'Other sports', keyClass: 'charts-key-other-sports' },
    { label: 'Planned', keyClass: 'charts-key-planned' },
    ...(weeks.some((week) => week.elevationLoss !== null)
      ? [{ label: 'Descent', keyClass: 'charts-key-descent' }]
      : []),
    ...(hasHoursTarget || hasElevationTarget
      ? [{ label: 'Phase target', keyClass: 'charts-key-target' }]
      : []),
    ...(summary.races.length ? [{ label: 'Race', keyClass: 'charts-key-race' }] : []),
  ];
  return (
    <ChartFigure
      title="Volume and climbing"
      description={<span className="charts-answer">{volumeHeadline(weeks)}</span>}
      legend={legend}
      loading={loading}
      chart={
        <>
          <Suspense fallback={<div className="charts-plot-hours" />}>
            <VolumeAndClimbingChart
              weeks={weeks}
              phases={phases}
              unit={elevationUnitLabel(units)}
              selectedIndex={shownIndex}
              onSelect={(index) => setSelectedStartDate(weeks[index]!.startDate)}
            />
          </Suspense>
          {shown.startDate > today ? (
            <SelectedWeek week={shown} />
          ) : (
            <SportReview
              key={shown.startDate}
              weekStart={shown.startDate}
              bySport={shown.startDate === linkedWeek}
            >
              <SelectedWeek week={shown} />
            </SportReview>
          )}
        </>
      }
      headers={[
        'Week',
        'Recorded',
        'Running',
        'Other sports',
        'Planned',
        ...(hasHoursTarget ? ['Hours target'] : []),
        'Elevation gain',
        'Running elevation gain',
        'Elevation loss',
        ...(hasElevationTarget ? ['Elevation target'] : []),
        'Running climb',
        'Races',
      ]}
      rows={weeks.map((week) => ({
        key: week.startDate,
        cells: [
          weekLabel(week),
          week.recordedLabel,
          week.runningLabel,
          week.otherSportsLabel,
          week.plannedLabel,
          ...(hasHoursTarget ? [week.targetLabel] : []),
          week.recordedElevationLabel,
          week.runningElevationLabel,
          week.elevationLossLabel,
          ...(hasElevationTarget ? [week.targetElevationLabel] : []),
          week.runningClimb,
          week.races.join(', '),
        ],
      }))}
    />
  );
}
