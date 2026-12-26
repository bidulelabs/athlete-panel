'use client';

import { useId } from 'react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@athlete-panel/ui';
import type { ActivityTrack } from '@athlete-panel/contracts';
import { powerZoneNames, powerZoneRange, seriesLooks, spanLabel } from './track-presentation';

/**
 * What the ride held, over the diagram that says where it held it.
 *
 * A distribution answers "where did the time go"; it never answers "how hard was it". The
 * average belongs above the bars, not three screens up in the summary.
 */
function ZoneLead({ figures }: { figures: { label: string; value: string; unit?: string }[] }) {
  return (
    <dl className="track-zone-lead">
      {figures.map((figure) => (
        <div key={figure.label}>
          <dt>{figure.label}</dt>
          <dd>
            {figure.value}
            {figure.unit && <small>{figure.unit}</small>}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** A measured series as the zone panels read it: whole-recording figures, straight from the server. */
function seriesFigures(track: ActivityTrack, key: 'power' | 'cadence') {
  const series = track.series.find((candidate) => candidate.key === key);
  const show = (value: number | null) =>
    value === null ? '—' : seriesLooks[key].value(value, 'metric');
  return { average: show(series?.average ?? null), maximum: show(series?.maximum ?? null) };
}

const share = new Intl.NumberFormat('en-GB', { style: 'percent', maximumFractionDigits: 1 });

/** Time against a scale, drawn as a bar a reader can compare down a column. */
function Bar({ fraction, zone }: { fraction: number; zone?: number }) {
  return (
    <span className="track-zone-track" aria-hidden="true" data-zone={zone}>
      <span style={{ width: `${Math.min(100, Math.max(0, fraction * 100))}%` }} />
    </span>
  );
}

function PowerZones({
  zones,
  track,
}: {
  zones: NonNullable<ActivityTrack['powerZones']>;
  track: ActivityTrack;
}) {
  const heading = useId();
  const total = zones.secondsPerZone.reduce((sum, seconds) => sum + seconds, 0);
  const scale = Math.max(1, ...zones.secondsPerZone);
  const measured = seriesFigures(track, 'power');
  return (
    <section className="track-zone-panel" aria-labelledby={heading}>
      <h4 id={heading}>
        Power zones <small>W · FTP {zones.ftpWatts}</small>
      </h4>
      <ZoneLead
        figures={[
          { label: 'Average power', value: measured.average },
          { label: 'Max power', value: measured.maximum },
          { label: 'FTP', value: `${zones.ftpWatts} W` },
        ]}
      />
      <dl className="track-zone-rows">
        {zones.secondsPerZone.map((seconds, index) => (
          <div className="track-zone-row" key={index}>
            <dt>
              Z{index + 1} {powerZoneNames[index]}
              <small>{powerZoneRange(zones.upperBoundsWatts, index)}</small>
            </dt>
            <dd>
              <Bar fraction={seconds / scale} zone={index + 1} />
              <span>{seconds ? spanLabel(seconds) : '—'}</span>
              {total > 0 && <span>{share.format(seconds / total)}</span>}
            </dd>
          </div>
        ))}
      </dl>
      <p className="form-footnote">
        Covered {spanLabel(zones.coveredSeconds)} of the recording. A power meter reads nought while
        the rider coasts, so Z1 holds the freewheeling too.
      </p>
      <Histogram
        title="Zone distribution"
        caption={`${zones.binWatts} W bins`}
        bins={zones.histogram}
        unit="W"
      />
    </section>
  );
}

function CadenceZones({
  cadence,
  track,
}: {
  cadence: NonNullable<ActivityTrack['cadence']>;
  track: ActivityTrack;
}) {
  const heading = useId();
  const measured = seriesFigures(track, 'cadence');
  return (
    <section className="track-zone-panel" aria-labelledby={heading}>
      <h4 id={heading}>
        Time in cadence <small>rpm</small>
      </h4>
      <ZoneLead
        figures={[
          {
            label: 'Average cadence',
            value: cadence.averageRpm === null ? '—' : `${cadence.averageRpm} rpm`,
          },
          { label: 'Max cadence', value: measured.maximum },
          {
            label: 'Pedalling',
            value: spanLabel(cadence.coveredSeconds - cadence.coastingSeconds),
          },
          { label: 'Coasting', value: spanLabel(cadence.coastingSeconds) },
        ]}
      />
      <Histogram
        title="Cadence distribution"
        caption={`${cadence.binRpm} rpm bins`}
        bins={cadence.histogram}
        unit="rpm"
      />
      <p className="form-footnote">
        {cadence.averageRpm === null
          ? 'The crank never turned in this recording.'
          : `Average ${cadence.averageRpm} rpm while pedalling`}
        {cadence.coastingSeconds > 0 && (
          <> · coasting (0 rpm) shown separately, {spanLabel(cadence.coastingSeconds)}.</>
        )}
      </p>
    </section>
  );
}

function Histogram({
  title,
  caption,
  bins,
  unit,
}: {
  title: string;
  caption: string;
  bins: { from: number; to: number; seconds: number }[];
  unit: string;
}) {
  const heading = useId();
  if (!bins.length) return null;
  const scale = Math.max(1, ...bins.map((bin) => bin.seconds));
  return (
    <figure className="track-histogram" aria-labelledby={heading}>
      <figcaption id={heading}>
        {title} <small>{caption}</small>
      </figcaption>
      <ul>
        {bins.map((bin) => (
          <li key={bin.from}>
            <span
              className="track-histogram-bar"
              style={{ height: `${(bin.seconds / scale) * 100}%` }}
            />
            <span className="track-histogram-label">
              {bin.from}
              <span className="sr-only">
                {' '}
                to {bin.to} {unit}: {spanLabel(bin.seconds)}
              </span>
            </span>
          </li>
        ))}
      </ul>
    </figure>
  );
}

/**
 * Where the ride's effort sat, in the two measures a recording can answer for.
 *
 * A tab appears only when its stream was recorded, because an empty zone table says a ride was
 * easy when it only says the device was not measuring.
 */
export function TrackZones({ track }: { track: ActivityTrack }) {
  // A ride with watts but no FTP gets its tab all the same, with the reason in it: the tab
  // going missing would read as a ride with no power rather than a profile with no threshold.
  const recordedPower = track.series.some((series) => series.key === 'power');
  const tabs = [recordedPower ? 'power' : null, track.cadence ? 'cadence' : null].filter(
    (value) => value !== null,
  );
  if (!tabs.length)
    return (
      <section className="track-zone-empty">
        <h4>Zone analysis</h4>
        <p>Zone analysis needs recorded power or cadence. This recording carries neither.</p>
      </section>
    );
  return (
    <Tabs defaultValue={tabs[0]} className="track-zones">
      <TabsList aria-label="Zone analysis">
        {tabs.includes('power') && <TabsTrigger value="power">Power</TabsTrigger>}
        {tabs.includes('cadence') && <TabsTrigger value="cadence">Cadence</TabsTrigger>}
      </TabsList>
      {recordedPower && (
        <TabsContent value="power">
          {track.powerZones ? (
            <PowerZones zones={track.powerZones} track={track} />
          ) : (
            <section className="track-zone-empty">
              <h4>Power zones</h4>
              <p>{track.powerZonesUnavailable ?? 'Power zones are unavailable for this ride.'}</p>
            </section>
          )}
        </TabsContent>
      )}
      {track.cadence && (
        <TabsContent value="cadence">
          <CadenceZones cadence={track.cadence} track={track} />
        </TabsContent>
      )}
    </Tabs>
  );
}
