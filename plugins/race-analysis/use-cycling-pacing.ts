'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { CyclingPacing } from '@athlete-panel/contracts';
import type { PluginPageProps } from '@athlete-panel/ui';

/**
 * The pacing plan for one race, loaded once for the whole race view.
 *
 * It used to be fetched inside the Pacing tab, which left every other tab of a cycling race
 * with no finish time: nutrition was scheduled over nothing and the cutoff margins had
 * nothing to compare against, while Pacing next door held a finish to the minute. Loading it
 * at the race means one number is shared rather than two produced.
 *
 * `enabled` is false for a trail or road race, where asking for a plan in watts would only
 * earn a `not_a_cycling_race` refusal. The hook still runs — it must, being a hook — and
 * simply fetches nothing.
 */
export function useCyclingPacing(
  raceId: string,
  request: PluginPageProps['request'],
  enabled: boolean,
) {
  const [value, setValue] = useState<CyclingPacing | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const sequence = useRef(0);
  const reset = useRef<(() => void) | null>(null);
  const reload = useCallback(
    async (options?: { keepDraft?: boolean }) => {
      if (!enabled) return null;
      const token = ++sequence.current;
      setLoading(true);
      setLoadError(null);
      try {
        const result = await request('race-analysis', 'pacing', { raceId });
        if (token !== sequence.current) return result;
        setValue(result);
        // A forecast refresh rewrites the stored reading and the course revision, not the
        // entries in front of the athlete. Resetting the draft there threw away a mass, a
        // CdA and a time to arrive by that had been typed and not yet saved, saying nothing.
        if (!options?.keepDraft) reset.current?.();
        return result;
      } catch (cause) {
        if (token === sequence.current)
          setLoadError(cause instanceof Error ? cause.message : 'Unable to load this pacing plan.');
        return null;
      } finally {
        if (token === sequence.current) setLoading(false);
      }
    },
    [raceId, request, enabled],
  );
  useEffect(() => {
    setValue(null);
    void reload();
    return () => {
      sequence.current++;
    };
  }, [reload]);
  const clearDraftOnReload = (clear: () => void) => {
    reset.current = clear;
  };
  return { value, loadError, loading, reload, clearDraftOnReload };
}
