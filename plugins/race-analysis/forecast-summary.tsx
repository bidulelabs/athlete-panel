'use client';

import { useCallback, useEffect, useState } from 'react';
import { CloudSun } from 'lucide-react';
import { Button } from '@athlete-panel/ui';
import {
  weatherProviderNames,
  type PluginRequest,
  type RaceWeatherOverview,
} from '@athlete-panel/contracts';
import { predictionWords, summaryWords } from './forecast-lines';

/**
 * The forecast a cycling race already has, on its Overview. It reads the summary through the
 * same saved plan the Pacing tab reads, so the two can never state a different forecast or a
 * different freshness. Nothing is requested from the provider here: Overview only reports
 * what the owner chose to read on Pacing.
 */
export function ForecastSummary({
  raceId,
  request,
  onOpenPacing,
}: {
  raceId: string;
  request: PluginRequest;
  onOpenPacing: () => void;
}) {
  const [value, setValue] = useState<RaceWeatherOverview | null>(null);
  const load = useCallback(async () => {
    try {
      setValue(await request('race-analysis', 'weather-overview', { raceId }));
    } catch {
      setValue(null);
    }
  }, [raceId, request]);
  useEffect(() => {
    setValue(null);
    void load();
  }, [load]);
  if (!value) return null;
  const { summary } = value;
  return (
    <section className="race-forecast-summary" aria-labelledby="race-forecast-summary-title">
      <h3 id="race-forecast-summary-title">
        <CloudSun size={16} aria-hidden="true" /> Forecast
      </h3>
      {summary ? (
        <>
          <p>{summaryWords(summary)}</p>
          <p className="race-hint" data-stale={(summary.stale && !summary.started) || undefined}>
            Read {new Date(summary.readAt).toISOString().slice(0, 16).replace('T', ' ')} UTC from{' '}
            {weatherProviderNames[summary.provider]}
            {/*
              Only a race still to come can act on a stale reading. Sending the owner to read
              a fresher one for a race already ridden would ask them to replace the reading
              the plan was actually solved with.
            */}
            {summary.stale && !summary.started
              ? ', and more than half a day old. Read it again on Pacing.'
              : '.'}
          </p>
          {predictionWords(summary) ? (
            <p className="race-hint" data-stale={summary.prediction ? undefined : true}>
              {predictionWords(summary)}
            </p>
          ) : null}
        </>
      ) : (
        <p className="race-hint">
          {value.reasons.join(' ') ||
            'No forecast is applied to this course yet. Read one on the Pacing tab.'}
        </p>
      )}
      <Button variant="outline" onClick={onOpenPacing}>
        Open Pacing
      </Button>
    </section>
  );
}
