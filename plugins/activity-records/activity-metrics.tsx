'use client';
import { Activity as Pulse, Watch } from 'lucide-react';
import { RecordNumbers, DetailPage, DetailRow, recordTime } from '../training/public/client';
import { Conditions } from './conditions-view';

import { activityProviderLabel, type Activity, type ActivityTrack } from '@athlete-panel/contracts';
import { ActivityDetailSlot, useWorkspace, distance, duration, elevation } from '@athlete-panel/ui';
import { zoneNumber } from '../training/public/shared';
import { CompareAction } from './comparison-view';
import { ActivityTrackSection } from './activity-track-view';
import { useActivityTrack } from './use-activity-track';
import { useEffect, useState, useId, type ReactNode } from 'react';
import './activity-metrics.css';

/** A measurement this activity does not carry. One mark, used everywhere one is missing. */
const absent = '—';

type Units = 'metric' | 'imperial';

function TrainerZones({ activity }: { activity: Activity }) {
  const { request, data } = useWorkspace();
  const bounds = data.profile?.heartRateZones.cycling;
  const [zones, setZones] = useState<number[]>([]);
  useEffect(() => {
    let stale = false;
    setZones([]);
    if (!bounds?.length) return;
    void request('activity-records', 'ride-cardio', { id: activity.id }).then(
      ({ heartSamples }) => {
        if (stale || !heartSamples.length) return;
        const seconds = Array.from({ length: bounds.length + 1 }, () => 0);
        for (const [, bpm] of heartSamples) {
          const zone = zoneNumber(bpm, bounds);
          if (zone) seconds[zone - 1] = (seconds[zone - 1] ?? 0) + 1;
        }
        setZones(seconds);
      },
      () => {
        /* Keep the aggregate facts available offline. */
      },
    );
    return () => {
      stale = true;
    };
  }, [activity.id, bounds, request]);
  return zones.length ? (
    <HeartRateZones
      zones={zones}
      source="Trainer · sampled seconds in cycling"
      upperBoundsBpm={bounds}
      elapsedSeconds={activity.durationSeconds ?? undefined}
    />
  ) : null;
}

/** The speed the device measured, which is the figure the chart draws its line from. */
function recordedSpeedMps(track: ActivityTrack | null) {
  return track?.series.find((series) => series.key === 'speed')?.average ?? null;
}

/**
 * How fast the activity went.
 *
 * A ride's stored duration is the time that elapsed, stops and all. Dividing a distance by it
 * reads slower than the ride was, and slower than the speed line on the chart below says —
 * two figures for one ride, on one screen. So where the recording measured speed, that
 * measurement answers for both, and the elapsed hours are left to say what they actually say.
 */
function averageRate(activity: Activity, units: Units, track: ActivityTrack | null) {
  const { distanceMeters, durationSeconds, sport } = activity;
  const unit = units === 'imperial' ? 'mi' : 'km';
  const imperial = units === 'imperial';
  if (sport === 'cycling') {
    const measured = recordedSpeedMps(track);
    const speed =
      measured !== null
        ? measured * (imperial ? 2.236936 : 3.6)
        : distanceMeters && durationSeconds
          ? (distanceMeters / (imperial ? 1609.344 : 1000) / durationSeconds) * 3600
          : null;
    if (speed === null || !Number.isFinite(speed)) return null;
    return {
      label: 'Average speed',
      value: `${speed.toFixed(1)} ${imperial ? 'mph' : 'km/h'}`,
    };
  }
  if (!distanceMeters || !durationSeconds) return null;
  const travel = distanceMeters / (imperial ? 1609.344 : 1000);
  if (sport === 'running') {
    const seconds = Math.round(durationSeconds / travel);
    if (!Number.isFinite(seconds)) return null;
    const minutes = Math.floor(seconds / 60);
    const remainder = String(seconds % 60).padStart(2, '0');
    return { label: 'Average pace', value: `${minutes}:${remainder}/${unit}` };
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

export function HeartRateZones({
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
                <span>{seconds === null ? absent : zoneDuration(seconds)}</span>
                {showShare && <span>{zonePercentage.format(fraction)}</span>}
              </dd>
            </div>
          );
        })}
      </dl>
    </section>
  );
}

export function ActivityMetrics({
  relationship,
  tools,
  activity,
  units = 'metric',
  timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone,
}: {
  activity: Activity;
  units?: Units;
  timeZone?: string;
  relationship?: ReactNode;
  tools?: ReactNode;
}) {
  const source = activityProviderLabel(activity.provider);
  const apple = activity.appleHealth;
  const track = useActivityTrack(activity.id);
  const rate = averageRate(activity, units, track);
  const zones = activity.heartRateZoneSeconds;
  const strength = activity.sportSubgroup === 'strength_training';
  const power = activity.sport === 'cycling' && activity.averagePowerWatts != null;
  const primaryRate = rate && activity.sport === 'running';
  const clock = activity.durationSeconds;
  const exact =
    clock != null && clock % 60 !== 0 && Number.isInteger(clock) && clock >= 60
      ? Math.floor(clock / 60) + ':' + String(clock % 60).padStart(2, '0')
      : duration(clock);
  const cadenceRpm = track?.cadence?.averageRpm ?? null;
  const [detail, show] = useState<'source' | 'metrics'>();
  const inferred = activity.dateSource === 'inferred';
  const appleRun = inferred && activity.sport === 'running' && !!primaryRate && clock != null;
  const title = power
    ? 'Power & measurements'
    : activity.averageHeartRateBpm != null || activity.maxHeartRateBpm != null
      ? 'Heart rate & elevation'
      : 'Measurements';
  const local = new Date(activity.startedAt).toLocaleTimeString('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    timeZoneName: 'short',
  });
  const measurements = (
    <div className="activity-detail-facts">
      <dl className="activity-detail-metrics secondary-metrics">
        {track?.movingSeconds != null && (
          <Metric label="Moving time">{duration(track.movingSeconds)}</Metric>
        )}

        {rate && <Metric label={rate.label}>{rate.value}</Metric>}
        {activity.elevationMeters != null && (
          <Metric label="Elevation gain">{elevation(activity.elevationMeters, units)}</Metric>
        )}
        {activity.elevationLossMeters != null && (
          <Metric label="Elevation loss">{elevation(activity.elevationLossMeters, units)}</Metric>
        )}
        {activity.averageHeartRateBpm != null && (
          <Metric label="Average heart rate">{heartRate(activity.averageHeartRateBpm)}</Metric>
        )}
        {activity.maxHeartRateBpm != null && (
          <Metric label="Peak heart rate">{heartRate(activity.maxHeartRateBpm)}</Metric>
        )}
        {activity.averagePowerWatts != null && (
          <Metric label="Average power">{activity.averagePowerWatts} W</Metric>
        )}
        {activity.normalizedPowerWatts != null && (
          <Metric label="Normalized power">{activity.normalizedPowerWatts} W</Metric>
        )}
        {activity.intensityFactor != null && (
          <Metric label="Intensity factor">{activity.intensityFactor}</Metric>
        )}
        {activity.trainingStressScore != null && (
          <Metric label="TSS">{activity.trainingStressScore}</Metric>
        )}
        {cadenceRpm !== null && (
          <Metric label="Average cadence">
            {cadenceRpm} rpm<small>pedalling</small>
          </Metric>
        )}
        {apple?.estimatedElevationMeters != null && (
          <Metric label="Route climbing estimate">
            {elevation(apple.estimatedElevationMeters, units)}
          </Metric>
        )}
      </dl>
      {activity.provider === 'trainer' && activity.averageHeartRateBpm != null && (
        <TrainerZones activity={activity} />
      )}
      <CompareAction key={activity.id} id={activity.id} />
      <ActivityTrackSection track={track} units={units} />
      <ActivityDetailSlot activity={activity} />
      {activity.provider === 'garmin' && zones?.some((seconds) => seconds !== null) && (
        <HeartRateZones zones={zones} source={source} />
      )}

      <dl className="activity-detail-metrics activity-detail-context">
        <Metric label="Duration">{clock == null ? 'Not recorded' : exact}</Metric>
        <Metric label="Distance">
          {activity.distanceMeters == null
            ? 'Not recorded'
            : distance(activity.distanceMeters, units)}
        </Metric>
        {activity.averageHeartRateBpm == null && (
          <Metric label="Average heart rate">Not recorded</Metric>
        )}
        {activity.elevationMeters == null && <Metric label="Elevation gain">Not recorded</Metric>}
      </dl>
      <p className="record-copy">
        {source}
        {apple && ' · ' + apple.recordingSource} · Imported measurements are read-only.
      </p>
    </div>
  );
  const provenance = (
    <div className="activity-detail-facts">
      <dl className="activity-detail-metrics activity-detail-context">
        <Metric label="Source">{apple ? source + ' · ' + apple.recordingSource : source}</Metric>
        <Metric label="Local start time">
          <time dateTime={activity.startedAt}>{startTime(activity.startedAt, timeZone)}</time>
        </Metric>
        <Metric label="Start time (UTC)">
          <time dateTime={activity.startedAt}>{startTime(activity.startedAt, 'UTC')}</time>
        </Metric>
        <Metric label="Date source">
          {inferred ? 'Inferred local date' : source + ' local date'}
        </Metric>
      </dl>
      <p className="record-copy">Imported measurements are read-only.</p>
    </div>
  );
  if (!relationship)
    return (
      <>
        {provenance}
        {measurements}
        <Conditions kind="activity" id={activity.id} />
      </>
    );
  return (
    <div className="recording-layout" data-match-first={appleRun}>
      <div className="recording-primary">
        {activity.trainerPartial && <p>Partial ride · Ended early in Trainer</p>}
        {appleRun ? (
          <div className="recording-pace">
            <small>Recorded time</small>
            <strong>{exact}</strong>
            <span>
              {distance(activity.distanceMeters, units)} · {rate.value}
            </span>
            <small>
              {local} · {new Date(activity.startedAt).toISOString().slice(11, 16)} UTC
            </small>
          </div>
        ) : (
          <RecordNumbers
            items={[
              clock != null && ['Recorded', recordTime(clock)],
              power && ['Avg power', activity.averagePowerWatts + ' W'],
              !strength &&
                activity.distanceMeters != null && [
                  'Distance',
                  distance(activity.distanceMeters, units),
                ],
              !power &&
                !strength &&
                activity.elevationMeters != null && [
                  'Ascent',
                  elevation(activity.elevationMeters, units),
                ],
              (strength ||
                (activity.elevationMeters == null &&
                  (!power || activity.distanceMeters == null))) &&
                activity.averageHeartRateBpm != null && [
                  'Avg HR',
                  heartRate(activity.averageHeartRateBpm),
                ],
              clock == null &&
                !power &&
                (strength || activity.distanceMeters == null) &&
                activity.averageHeartRateBpm == null && ['Recorded', 'Unavailable'],
            ]}
          />
        )}
        {!strength &&
          activity.distanceMeters == null &&
          activity.averageHeartRateBpm == null &&
          !power && (
            <p className="record-copy">Distance and heart rate unavailable. No pace calculated.</p>
          )}
        {!appleRun && (
          <p className="record-copy">
            {local} · {source}
            {rate && activity.sport === 'running' && ' · ' + rate.value}
          </p>
        )}
      </div>
      {appleRun && relationship}
      <div className="recording-rows">
        <DetailRow
          icon={Pulse}
          label={title}
          detail={zones?.some((v) => v != null) ? 'Includes heart-rate zones' : undefined}
          onClick={() => show('metrics')}
        />
        <DetailRow
          icon={Watch}
          label={source}
          detail={(apple?.recordingSource ? apple.recordingSource + ' · ' : '') + 'Read-only'}
          onClick={() => show('source')}
        />
      </div>
      {!appleRun && relationship}
      {tools}
      {detail && (
        <DetailPage
          title={detail === 'source' ? 'Source & time' : title}
          subtitle={activity.title}
          close={() => show(undefined)}
        >
          {detail === 'source' ? (
            <>
              {provenance}
              {inferred && (
                <p>
                  The local day is inferred from the start time in {timeZone}. Check it before
                  linking.
                </p>
              )}
              <DetailRow icon={Pulse} label={title} onClick={() => show('metrics')} />
            </>
          ) : (
            <>
              {measurements}
              <DetailRow icon={Watch} label="Source & time" onClick={() => show('source')} />
            </>
          )}
        </DetailPage>
      )}
    </div>
  );
}
