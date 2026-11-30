'use client';

import {
  activityProviderLabel,
  type Activity,
  type AppleHeartRateZones,
} from '@athlete-panel/contracts';
import { Button, distance, duration, elevation, useWorkspace } from '@athlete-panel/ui';
import { useEffect, useId, useState, type ReactNode } from 'react';
import './activity-metrics.css';

type Units = 'metric' | 'imperial';

function averageRate(activity: Activity, units: Units) {
  const { distanceMeters, durationSeconds, sport } = activity;
  if (!distanceMeters || !durationSeconds) return null;
  const unit = units === 'imperial' ? 'mi' : 'km';
  const travel = distanceMeters / (units === 'imperial' ? 1609.344 : 1000);
  if (sport === 'running') {
    const seconds = Math.round(durationSeconds / travel);
    if (!Number.isFinite(seconds)) return null;
    const minutes = Math.floor(seconds / 60);
    const remainder = String(seconds % 60).padStart(2, '0');
    return { label: 'Average pace', value: `${minutes}:${remainder}/${unit}` };
  }
  if (sport === 'cycling') {
    const speed = (travel * 3600) / durationSeconds;
    if (!Number.isFinite(speed)) return null;
    return {
      label: 'Average speed',
      value: `${speed.toFixed(1)} ${unit === 'mi' ? 'mph' : 'km/h'}`,
    };
  }
  return null;
}

function startTime(timestamp: string, timeZone: string) {
  return new Date(timestamp).toLocaleString('en-GB', {
    timeZone,
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZoneName: 'short',
  });
}

function Metric({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

const heartRate = (bpm: number) => `${Math.round(bpm)} bpm`;
const zonePercentage = new Intl.NumberFormat('en-GB', {
  style: 'percent',
  maximumFractionDigits: 1,
});

function zoneDuration(seconds: number) {
  if (seconds > 0 && seconds < 1) return '<1s';
  const total = Math.round(seconds);
  const minutes = Math.floor(total / 60);
  const remainder = total % 60;
  if (!minutes) return `${remainder}s`;
  return remainder ? `${minutes}m ${remainder}s` : `${minutes}m`;
}

function zoneRange(bounds: number[], index: number) {
  const lower = bounds[index - 1];
  const upper = bounds[index];
  if (lower === undefined) return `≤ ${upper} bpm`;
  return upper === undefined ? `> ${lower} bpm` : `>${lower} to ${upper} bpm`;
}

function HeartRateZones({
  zones,
  source,
  upperBoundsBpm,
  elapsedSeconds,
}: {
  zones: (number | null)[];
  source: string;
  upperBoundsBpm?: number[];
  elapsedSeconds?: number;
}) {
  const heading = useId();
  const complete = zones.every((seconds) => seconds !== null);
  const recorded = zones.reduce<number>((total, seconds) => total + (seconds ?? 0), 0);
  const showShare = complete && recorded > 0 && Number.isFinite(recorded);
  const scale = showShare ? recorded : Math.max(1, ...zones.map((seconds) => seconds ?? 0));
  let caption = `${source} zones`;
  if (showShare)
    caption += elapsedSeconds ? ' · Share of covered time' : ' · Share of recorded zone time';
  if (!complete) caption += ' · Some zones unavailable';
  return (
    <section className="activity-zone-chart" aria-labelledby={heading}>
      <h3 id={heading}>Heart-rate zones</h3>
      <p>{caption}</p>
      {elapsedSeconds !== undefined && (
        <p>
          Covered {zoneDuration(recorded)} of {zoneDuration(elapsedSeconds)} elapsed (
          {zonePercentage.format(Math.min(1, recorded / elapsedSeconds))})
        </p>
      )}
      <dl
        className="activity-zone-rows"
        data-shares={showShare}
        data-bounds={upperBoundsBpm !== undefined}
      >
        {zones.map((seconds, index) => {
          const fraction = (seconds ?? 0) / scale;
          return (
            <div className="activity-zone-row" key={index}>
              <dt>
                Zone {index + 1}
                {upperBoundsBpm && <small>{zoneRange(upperBoundsBpm, index)}</small>}
              </dt>
              <dd>
                <span className="activity-zone-track" aria-hidden="true">
                  <span style={{ width: `${fraction * 100}%` }} />
                </span>
                <span>{seconds === null ? 'Unavailable' : zoneDuration(seconds)}</span>
                {showShare && <span>{zonePercentage.format(fraction)}</span>}
              </dd>
            </div>
          );
        })}
      </dl>
    </section>
  );
}

function AppleActivityZones({
  activity,
  sport,
}: {
  activity: Activity;
  sport: 'running' | 'cycling';
}) {
  const { request, data, envelope } = useWorkspace();
  const activityId = activity.id;
  const enabled = envelope.plugins.some((plugin) => plugin.id === 'apple-health' && plugin.enabled);
  const [retry, setRetry] = useState(0);
  const [lastLoad, setLastLoad] = useState<{
    key: string;
    result: AppleHeartRateZones | 'failed';
  }>();
  const key = `${activityId}:${activity.revision}:${data.profile?.heartRateZones[sport].join(',')}:${retry}`;
  useEffect(() => {
    if (!enabled) return;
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
  }, [activityId, enabled, key, request]);
  if (!enabled || lastLoad?.key !== key) return null;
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
  if (result.status === 'needs-zones')
    return (
      <div className="activity-zone-chart">
        <h3>Heart-rate zones</h3>
        <p>
          Set {result.sport} heart-rate zones in{' '}
          <a href="/settings">Settings → Profile &amp; zones</a>.
        </p>
      </div>
    );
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

export function ActivityMetrics({
  activity,
  units = 'metric',
  timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone,
}: {
  activity: Activity;
  units?: Units;
  timeZone?: string;
}) {
  const source = activityProviderLabel(activity.provider);
  const apple = activity.appleHealth;
  const rate = averageRate(activity, units);
  const zones = activity.heartRateZoneSeconds;
  const { sport } = activity;
  return (
    <div className="activity-detail-facts">
      <dl className="activity-detail-metrics">
        <Metric label="Duration">
          {activity.durationSeconds === null ? 'Unavailable' : duration(activity.durationSeconds)}
        </Metric>
        <Metric label="Distance">
          {activity.distanceMeters === null
            ? 'Unavailable'
            : distance(activity.distanceMeters, units)}
        </Metric>
        {rate && <Metric label={rate.label}>{rate.value}</Metric>}
        <Metric label="Elevation gain">
          {activity.elevationMeters === null
            ? 'Unavailable'
            : elevation(activity.elevationMeters, units)}
        </Metric>
        {activity.elevationLossMeters != null && (
          <Metric label="Elevation loss">{elevation(activity.elevationLossMeters, units)}</Metric>
        )}
        <Metric label="Average heart rate">
          {activity.averageHeartRateBpm === null
            ? 'Unavailable'
            : heartRate(activity.averageHeartRateBpm)}
        </Metric>
        {activity.maxHeartRateBpm != null && (
          <Metric label="Peak heart rate">{heartRate(activity.maxHeartRateBpm)}</Metric>
        )}
        {apple?.estimatedElevationMeters != null && (
          <Metric label="Route climbing estimate">
            {elevation(apple.estimatedElevationMeters, units)}
          </Metric>
        )}
      </dl>
      <dl className="activity-detail-metrics activity-detail-context">
        <Metric label="Local start time">
          <time dateTime={activity.startedAt}>{startTime(activity.startedAt, timeZone)}</time>
        </Metric>
        <Metric label="Source">{apple ? `${source} · ${apple.recordingSource}` : source}</Metric>
      </dl>
      {activity.provider === 'apple-health' && (sport === 'running' || sport === 'cycling') && (
        <AppleActivityZones activity={activity} sport={sport} />
      )}
      {activity.provider === 'garmin' && zones?.some((seconds) => seconds !== null) && (
        <HeartRateZones zones={zones} source={source} />
      )}
      <details className="activity-detail-more">
        <summary>More details</summary>
        <dl className="activity-detail-metrics activity-detail-context">
          <Metric label="Start time (UTC)">
            <time dateTime={activity.startedAt}>{startTime(activity.startedAt, 'UTC')}</time>
          </Metric>
          <Metric label="Date source">
            {activity.dateSource === 'provider' ? `${source} local date` : 'Inferred local date'}
          </Metric>
          {activity.trainingStressScore != null && (
            <Metric label="TSS">{activity.trainingStressScore}</Metric>
          )}
          {activity.intensityFactor != null && (
            <Metric label="Intensity factor">{activity.intensityFactor}</Metric>
          )}
          {activity.normalizedPowerWatts != null && (
            <Metric label="Normalized power">{activity.normalizedPowerWatts} W</Metric>
          )}
        </dl>
      </details>
    </div>
  );
}
