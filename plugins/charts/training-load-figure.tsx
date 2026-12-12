'use client';

import { chartsLongLoadAverageDays, type ChartsSummary } from '@athlete-panel/contracts';
import { lazy, Suspense } from 'react';
import { Activity } from 'lucide-react';
import { Button, dateLabel, EmptyState, useWorkspace } from '@athlete-panel/ui';
import { ChartFigure, periodText } from './chart-figure';
import {
  dailyLoads,
  loadSentence,
  longAverageMinimumDays,
  shortAverageDays,
  shortAverageMinimumDays,
} from './training-load';

const TrainingLoadChart = lazy(() => import('./training-load-chart'));

export function TrainingLoadFigure({
  summary,
  today,
  loading,
}: {
  summary: ChartsSummary;
  today: string;
  loading: boolean;
}) {
  const { data, envelope, navigate } = useWorkspace();
  const restingHeartRateBpm = data.profile?.restingHeartRateBpm;
  const maxHeartRateBpm = data.profile?.maxHeartRateBpm;
  if (!restingHeartRateBpm || !maxHeartRateBpm) {
    const hasSettings = envelope.plugins.some(
      (plugin) => plugin.id === 'athlete' && plugin.enabled,
    );
    return (
      <EmptyState
        icon={<Activity size={25} />}
        title={
          hasSettings
            ? 'Set your resting and maximum heart rate in Settings'
            : 'Training load requires your resting and maximum heart rate'
        }
        action={
          hasSettings && (
            <Button
              variant="outline"
              className="button"
              onClick={() => navigate('/settings?tab=profile')}
            >
              Open Settings
            </Button>
          )
        }
      >
        The estimate weighs each session by its average heart rate between those two values.
      </EmptyState>
    );
  }
  const days = dailyLoads(summary, { restingHeartRateBpm, maxHeartRateBpm }, today);
  const pastDays = days.filter((day) => day.date <= today);
  if (!summary.trainingLoadSessions.length)
    return (
      <EmptyState icon={<Activity size={25} />} title="No training in this period">
        Recorded sessions with heart rate will appear here.
      </EmptyState>
    );
  const daysWithoutHeartRate = pastDays.filter((day) => day.hasSessionWithoutHeartRate).length;
  const daysWithoutDuration = pastDays.filter((day) => day.hasSessionWithoutDuration).length;
  const missingInputs = [
    daysWithoutHeartRate &&
      `${daysWithoutHeartRate} ${daysWithoutHeartRate === 1 ? 'day has' : 'days have'} a session without heart rate`,
    daysWithoutDuration &&
      `${daysWithoutDuration} ${daysWithoutDuration === 1 ? 'day has' : 'days have'} a session without duration`,
  ].filter(Boolean);
  const sentence = loadSentence(days, today);
  const leftOut = daysWithoutHeartRate + daysWithoutDuration === 1 ? 'it is' : 'they are';
  return (
    <ChartFigure
      title="Estimated training load"
      description={
        <>
          {sentence && <span className="charts-answer">{sentence}</span>}
          <span className="charts-note">
            {`An estimate, not a measurement: the ${shortAverageDays}-day average (from ${shortAverageMinimumDays} days) and ${chartsLongLoadAverageDays}-day average (from ${longAverageMinimumDays} days) of each day's load (Banister TRIMP), ${periodText(summary.weeks)}. Each session counts its minutes, weighted by where its average heart rate sits between your resting ${restingHeartRateBpm} and maximum ${maxHeartRateBpm} bpm.${missingInputs.length ? ` ${missingInputs.join(' and ')}; ${leftOut} left out of the averages.` : ''}`}
          </span>
        </>
      }
      legend={[
        { label: `${shortAverageDays}-day average`, keyClass: 'charts-key-short-average' },
        {
          label: `${chartsLongLoadAverageDays}-day average`,
          keyClass: 'charts-key-long-average',
        },
        ...(summary.races.length ? [{ label: 'Race', keyClass: 'charts-key-race' }] : []),
      ]}
      loading={loading}
      chart={
        <Suspense fallback={<div className="charts-plot" />}>
          <TrainingLoadChart days={days} races={summary.races} today={today} />
        </Suspense>
      }
      headers={[
        'Day',
        'Load',
        `${shortAverageDays}-day average`,
        `${chartsLongLoadAverageDays}-day average`,
      ]}
      rows={days.map((day) => ({
        key: day.date,
        cells: [dateLabel(day.date), day.loadLabel, day.shortAverageLabel, day.longAverageLabel],
      }))}
    />
  );
}
