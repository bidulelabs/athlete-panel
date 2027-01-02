'use client';

import type { CyclingPowerSummaryInput, PluginRequest } from '@athlete-panel/contracts';
import { useEffect, useState } from 'react';
import type { PowerProfile } from '@athlete-panel/contracts';

/**
 * The profile for one period, read from this plugin's own operation. The host page owns the
 * period; a section that answered a stale one would put another stretch of history under the
 * dates printed beside it, so a late answer for a period no longer asked for is dropped.
 */
export function useCyclingPowerSummary(
  request: PluginRequest,
  selection: CyclingPowerSummaryInput | null,
) {
  const [lastLoad, setLastLoad] = useState<{
    requestKey: string;
    profile?: PowerProfile | null;
    error?: string;
  } | null>(null);
  const [retryCount, setRetryCount] = useState(0);
  const requestKey = selection && `${JSON.stringify(selection)}:${retryCount}`;
  useEffect(() => {
    if (requestKey === null) return;
    let cancelled = false;
    void (async () => {
      try {
        const summary = await request('cycling-power', 'summary', selection!);
        if (!cancelled) setLastLoad({ requestKey, profile: summary.profile });
      } catch {
        if (!cancelled)
          setLastLoad({ requestKey, error: 'Your power curve could not load for these dates.' });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [request, selection, requestKey]);
  const loadForSelection = lastLoad?.requestKey === requestKey ? lastLoad : null;
  return {
    profile: loadForSelection ? loadForSelection.profile : requestKey ? lastLoad?.profile : null,
    loading: !loadForSelection,
    error: loadForSelection?.error,
    retry: () => setRetryCount((count) => count + 1),
  };
}
