'use client';

import { Button, ErrorMessage, Skeleton } from '@athlete-panel/ui';
import { overnightHeartRateSentences, overnightWeeks } from './today-facts';
import { useRecentChartsSummary } from './use-recent-charts-summary';

export function OvernightHeartRateEntry() {
  const { today, summary, error, retry } = useRecentChartsSummary(
    'resting-heart-rate-hrv',
    overnightWeeks,
  );
  if (error)
    return (
      <>
        <ErrorMessage error="Overnight heart rate could not load." />
        <Button variant="outline" onClick={retry}>
          Try again
        </Button>
      </>
    );
  if (!summary) return <Skeleton className="h-5 w-full" />;
  const sentences = overnightHeartRateSentences(summary, today);
  if (!sentences.length) return <p>No overnight data in the last {overnightWeeks} weeks.</p>;
  return sentences.map(({ title, sentence }) => (
    <p key={title}>
      <strong>{title}.</strong> {sentence}
    </p>
  ));
}
