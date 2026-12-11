'use client';

import { useEffect, useState } from 'react';
import type { Activity } from '@athlete-panel/contracts';
import { useWorkspace } from '@athlete-panel/ui';

type WorkspaceRead = ReturnType<typeof useWorkspace>['read'];

type ActivitiesRead = { from: string; to: string; read: WorkspaceRead } & (
  { activities: Activity[]; error?: never } | { activities?: never; error: string }
);

export function useActivitiesInRange(from: string, to: string) {
  const { read, readRange } = useWorkspace();
  const [result, setResult] = useState<ActivitiesRead | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    readRange(from, to, controller.signal).then(
      ({ envelope }) => {
        if (!controller.signal.aborted)
          setResult({ from, to, read, activities: envelope.state.activities });
      },
      () => {
        if (!controller.signal.aborted)
          setResult({
            from,
            to,
            read,
            error: 'Unable to load activities for these dates. Try again.',
          });
      },
    );
    return () => controller.abort();
  }, [readRange, from, to, read, attempt]);
  const current = result?.from === from && result.to === to ? result : null;
  return {
    activities: current?.activities,
    error: current?.error,
    loading: !current,
    refreshing: current !== null && current.read !== read,
    retry: () => {
      setResult(null);
      setAttempt((value) => value + 1);
    },
  };
}
