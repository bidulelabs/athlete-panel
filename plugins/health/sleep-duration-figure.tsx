'use client';

import type { HealthRecord } from '@athlete-panel/contracts';
import { duration } from '@athlete-panel/ui';
import { lazy, Suspense } from 'react';
import { sleepAverageSeconds, sleepNights, sleepSentence } from './sleep-duration';

const SleepDurationChart = lazy(() => import('./sleep-duration-chart'));

export function SleepDurationFigure({
  dates,
  records,
  today,
}: {
  dates: string[];
  records: HealthRecord[];
  today: string;
}) {
  const nights = sleepNights(dates, records);
  const averageSeconds = sleepAverageSeconds(nights);
  if (averageSeconds === null)
    return <div className="chart-empty">No sleep duration recorded for this period.</div>;
  return (
    <>
      <p className="health-sleep-answer">{sleepSentence(nights, today)}</p>
      <ul className="health-sleep-legend" aria-label="Legend">
        <li>
          <span className="health-sleep-key health-sleep-key-night" aria-hidden="true" />
          Night
        </li>
        <li>
          <span className="health-sleep-key health-sleep-key-average" aria-hidden="true" />
          Average {duration(averageSeconds)}
        </li>
        <li>
          <span className="health-sleep-key health-sleep-key-not-recorded" aria-hidden="true" />
          Not recorded
        </li>
      </ul>
      <div role="group" aria-label="Hours slept per night">
        <Suspense fallback={<div className="health-sleep-plot" />}>
          <SleepDurationChart nights={nights} averageSeconds={averageSeconds} />
        </Suspense>
      </div>
    </>
  );
}
