'use client';

import { Button, ErrorMessage, Skeleton, useWorkspace } from '@athlete-panel/ui';
import { trainingLoadFact, trainingLoadWeeks } from './today-facts';
import { useRecentChartsSummary } from './use-recent-charts-summary';

export function TrainingLoadEntry() {
  const { data, envelope, navigate } = useWorkspace();
  const { today, summary, error, retry } = useRecentChartsSummary(
    'estimated-training-load',
    trainingLoadWeeks,
  );
  if (error)
    return (
      <>
        <ErrorMessage error="Training load could not load." />
        <Button variant="outline" onClick={retry}>
          Try again
        </Button>
      </>
    );
  if (!summary) return <Skeleton className="h-5 w-full" />;
  const fact = trainingLoadFact(summary, data.profile ?? {}, today);
  if (fact.kind !== 'heart-rates-missing') return <p>{fact.sentence}</p>;
  const hasSettings = envelope.plugins.some((plugin) => plugin.id === 'athlete' && plugin.enabled);
  return hasSettings ? (
    <>
      <p>Set your resting and maximum heart rate in Settings.</p>
      <Button variant="outline" onClick={() => navigate('/settings?tab=profile')}>
        Open Settings
      </Button>
    </>
  ) : (
    <p>Training load requires your resting and maximum heart rate.</p>
  );
}
