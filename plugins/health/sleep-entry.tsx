'use client';

import { Button, ErrorMessage, localDate, Skeleton, useWorkspace } from '@athlete-panel/ui';
import { historyRange } from '@athlete-panel/ui/history-range';
import { sleepNightCount, sleepNights, sleepTodayText } from './sleep-duration';
import { useHealthHistory } from './use-history';

export function SleepEntry() {
  const { data } = useWorkspace();
  const today = localDate(new Date(), data.profile?.timezone);
  const { from, to, dates } = historyRange(today, sleepNightCount);
  const history = useHealthHistory(from, to);
  if (history.error)
    return (
      <>
        <ErrorMessage error="Sleep could not load." />
        <Button variant="outline" onClick={history.retry}>
          Try again
        </Button>
      </>
    );
  if (!history.records) return <Skeleton className="h-5 w-full" />;
  return <p>{sleepTodayText(sleepNights(dates, history.records), today)}</p>;
}
