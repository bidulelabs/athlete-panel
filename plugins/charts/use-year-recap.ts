'use client';

import {
  chartsYearRecapSchema,
  type ChartsYearRecap,
  type ChartsYearRecapInput,
} from '@athlete-panel/contracts';
import { useEffect, useState } from 'react';

export function useYearRecap({ year, lastDay }: ChartsYearRecapInput) {
  const [attempt, setAttempt] = useState(0);
  const [lastLoad, setLastLoad] = useState<{
    requestKey: string;
    recap?: ChartsYearRecap;
    error?: string;
  } | null>(null);
  const requestKey = `${year}:${lastDay}:${attempt}`;
  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch('/api/plugins/charts/year-recap', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ year, lastDay }),
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]),
          cache: 'no-store',
        });
        if (!response.ok) throw new Error(`Charts answered ${response.status}`);
        const recap = chartsYearRecapSchema.parse(await response.json());
        if (!controller.signal.aborted) setLastLoad({ requestKey, recap });
      } catch {
        if (!controller.signal.aborted)
          setLastLoad({ requestKey, error: 'Your year could not load.' });
      }
    })();
    return () => controller.abort();
  }, [year, lastDay, requestKey]);
  const load = lastLoad?.requestKey === requestKey ? lastLoad : null;
  return {
    recap: load?.recap,
    error: load?.error,
    retry: () => setAttempt((count) => count + 1),
  };
}
