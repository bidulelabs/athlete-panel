'use client';

import { useCallback, useEffect, useId, useState } from 'react';
import { Button, Checkbox, ErrorMessage, distance } from '@athlete-panel/ui';
import type { CyclingPacing, PacingSection, RaceWeather } from '@athlete-panel/contracts';
import { forecastHost, forecastRequestUrl, readingFromPayload } from './forecast-source';
import {
  coverageWords,
  finishDifference,
  forecastAttribution,
  forecastFieldWords,
  forecastPrivacyNotice,
  forecastReadBlock,
  predictionWords,
  staleNow,
  staleWords,
  windWords,
} from './forecast-lines';
import { finishTime } from './presentation';

const forecastStorageKey = 'athlete-panel-race-forecast';

/** The choice is this browser's, kept in its own storage, never in the database. */
export function useForecastChoice() {
  const [enabled, setEnabledState] = useState(false);
  useEffect(() => {
    setEnabledState(localStorage.getItem(forecastStorageKey) === 'on');
  }, []);
  const setEnabled = useCallback((next: boolean) => {
    if (next) localStorage.setItem(forecastStorageKey, 'on');
    else localStorage.removeItem(forecastStorageKey);
    setEnabledState(next);
  }, []);
  return { enabled, setEnabled };
}

export function ForecastControl({
  value,
  busy,
  reading,
  draftPending,
  onRead,
}: {
  value: CyclingPacing;
  busy: boolean;
  /** The caller owns the in-flight state, so it can lock the entries for the same stretch. */
  reading: boolean;
  /** Unsaved pacing entries are on screen; reading now would replan around the saved ones. */
  draftPending: boolean;
  onRead: (point: { latitude: number; longitude: number }) => Promise<void>;
}) {
  const { enabled, setEnabled } = useForecastChoice();
  const noticeId = useId();
  const [error, setError] = useState<string | null>(null);
  const point = value.forecastPoint;
  const block = forecastReadBlock({ hasPoint: point !== null, draftPending });
  const read = async () => {
    if (!point) return;
    setError(null);
    try {
      await onRead(point);
    } catch (cause) {
      setError(
        cause instanceof Error
          ? `No forecast could be read from ${forecastHost}: ${cause.message}`
          : `No forecast could be read from ${forecastHost}.`,
      );
    }
  };
  return (
    <div className="pacing-forecast-control">
      <label className="checkbox-row">
        <Checkbox
          checked={enabled}
          aria-describedby={noticeId}
          onCheckedChange={(checked) => setEnabled(checked === true)}
        />
        Read the weather forecast for this course
      </label>
      <p id={noticeId} className="pacing-note">
        {forecastPrivacyNotice(point)} It reads {forecastFieldWords}. {forecastAttribution}.
      </p>
      {enabled ? (
        <div className="pacing-actions">
          <Button
            variant="outline"
            disabled={busy || reading || !!block}
            onClick={() => void read()}
          >
            {reading ? 'Reading…' : value.weather ? 'Read the forecast again' : 'Read the forecast'}
          </Button>
        </div>
      ) : null}
      {enabled && block ? (
        <p className={point ? 'pacing-note' : 'pacing-problem'}>{block}</p>
      ) : null}
      <ErrorMessage error={error} />
    </div>
  );
}

/** Fetches the forecast in the browser and hands the reading to the caller to store. */
export async function readForecast(point: { latitude: number; longitude: number }) {
  const response = await fetch(forecastRequestUrl(point), { cache: 'no-store' });
  if (!response.ok) throw new Error(`the host answered ${response.status}`);
  return readingFromPayload(await response.json(), point, new Date().toISOString());
}

function SectionWeatherRows({
  weather,
  sections,
  units,
}: {
  weather: RaceWeather;
  sections: PacingSection[];
  units: string;
}) {
  const byId = new Map(weather.sections.map((entry) => [entry.sectionId, entry]));
  return (
    <table className="pacing-forecast-table">
      <caption>The weather each section meets, at the hour the plan says you are on it.</caption>
      <thead>
        <tr>
          <th scope="col">Section</th>
          <th scope="col">Hour (UTC)</th>
          <th scope="col">Wind</th>
          <th scope="col">Temperature</th>
          <th scope="col">Rain</th>
        </tr>
      </thead>
      <tbody>
        {sections.map((section) => {
          const entry = byId.get(section.id);
          return (
            <tr key={section.id}>
              <th scope="row">
                {section.index + 1}
                <span className="pacing-section-kind">
                  {distance(section.fromMeters, units)}–{distance(section.toMeters, units)}
                </span>
              </th>
              <td>{entry ? entry.at.slice(11, 16) : 'Not forecast'}</td>
              <td>{entry ? windWords(entry) : '—'}</td>
              <td>{entry ? `${Math.round(entry.temperatureCelsius)} °C` : '—'}</td>
              <td>{entry ? `${Math.round(entry.rainProbabilityPercent)}%` : '—'}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export function ForecastPanel({
  weather,
  sections,
  units,
}: {
  weather: RaceWeather;
  sections: PacingSection[];
  units: string;
}) {
  const difference = finishDifference(weather);
  const prediction = predictionWords(weather);
  return (
    <section className="pacing-forecast" aria-labelledby="pacing-forecast-title">
      <h3 id="pacing-forecast-title">With the forecast</h3>
      <p className="pacing-note" data-stale={staleNow(weather) || undefined}>
        {staleWords(weather)} {coverageWords(weather, sections.length)}
      </p>
      {prediction ? (
        <p className="pacing-note" data-stale={weather.prediction ? undefined : true}>
          {prediction}
        </p>
      ) : null}
      <div className="pacing-summary">
        <div className="pacing-figure-cell">
          <span className="pacing-figure-label">Finish without weather</span>
          <strong className="pacing-figure-value">
            {finishTime(weather.secondsWithoutWeather)}
          </strong>
          <span className="pacing-figure-note">still air, 15 °C</span>
        </div>
        <div className="pacing-figure-cell">
          <span className="pacing-figure-label">Finish with the forecast</span>
          <strong className="pacing-figure-value">{finishTime(weather.secondsWithWeather)}</strong>
          <span className="pacing-figure-note">{difference.words}</span>
        </div>
        <div className="pacing-figure-cell">
          <span className="pacing-figure-label">Drink</span>
          <strong className="pacing-figure-value">{weather.fluidMillilitresPerHour} ml/h</strong>
          <span className="pacing-figure-note">a product assumption, not a measurement</span>
        </div>
      </div>
      <SectionWeatherRows weather={weather} sections={sections} units={units} />
      <h4>What the forecast assumes</h4>
      <ul className="pacing-explanations">
        {weather.explanations.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </section>
  );
}
