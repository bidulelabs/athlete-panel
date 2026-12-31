'use client';

import type { AppleHeartRateZones } from '@athlete-panel/contracts';
import { Button, useWorkspace, type ActivityDetailProps } from '@athlete-panel/ui';
import { useEffect, useState } from 'react';
import { HeartRateZones } from '../activity-records/public/client';

import { HeartReviewPanel } from './heart-review-panel';

export function AppleActivityZones(props: ActivityDetailProps) {
  const { activity, request, data } = props;
  const [version, setVersion] = useState(0);
  if (
    activity.provider !== 'apple-health' ||
    !['running', 'cycling', 'walking', 'hiking'].includes(activity.sport)
  )
    return null;
  return (
    <>
      <HeartReviewPanel
        key={activity.id + ':' + activity.revision}
        activityId={activity.id}
        request={request}
        zone={data.profile?.timezone}
        onChange={() => setVersion((v) => v + 1)}
      />
      <ActivityZones key={version} {...props} />
    </>
  );
}

function ActivityZones({ activity, data, request }: ActivityDetailProps) {
  const { envelope } = useWorkspace();
  const { id: activityId, sport } = activity;
  const supported =
    activity.provider === 'apple-health' && (sport === 'running' || sport === 'cycling');
  const [retry, setRetry] = useState(0);
  const [lastLoad, setLastLoad] = useState<{
    key: string;
    result: AppleHeartRateZones | 'failed';
  }>();
  const thresholds = supported ? data.profile?.heartRateZones[sport].join(',') : undefined;
  const key = `${activityId}:${activity.revision}:${thresholds}:${retry}`;
  useEffect(() => {
    if (!supported) return;
    let current = true;
    void request('apple-health', 'heart-rate-zones', { activityId }).then(
      (result) => {
        if (current) setLastLoad({ key, result });
      },
      () => {
        if (current) setLastLoad({ key, result: 'failed' });
      },
    );
    return () => {
      current = false;
    };
  }, [activityId, supported, key, request]);
  if (!supported || lastLoad?.key !== key) return null;
  const { result } = lastLoad;
  if (result === 'failed')
    return (
      <div className="activity-zone-chart" role="status">
        <p>Heart-rate zones couldn’t load.</p>
        <Button
          variant="link"
          className="text-button"
          onClick={() => setRetry((count) => count + 1)}
        >
          Retry
        </Button>
      </div>
    );
  if (result.status === 'needs-zones') {
    const hasSettings = envelope.plugins.some(
      (plugin) => plugin.id === 'athlete' && plugin.enabled,
    );
    return (
      <div className="activity-zone-chart">
        <h3>Heart-rate zones</h3>
        {hasSettings ? (
          <p>
            Set {result.sport} heart-rate zones in{' '}
            <a href="/settings?tab=profile">Settings → Profile &amp; zones</a>.
          </p>
        ) : (
          <p>Heart-rate zones for {result.sport} haven’t been set.</p>
        )}
      </div>
    );
  }
  if (result.status === 'unavailable') return null;
  return (
    <HeartRateZones
      zones={result.secondsByZone}
      source={`Athlete Panel ${result.sport}`}
      upperBoundsBpm={result.upperBoundsBpm}
      elapsedSeconds={result.elapsedSeconds}
    />
  );
}
