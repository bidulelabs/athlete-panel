'use client';

import { useEffect, useState } from 'react';
import type { WorkspaceState } from '@athlete-panel/contracts';
import type { readWorkspaceRange } from './workspace-read';

type LoadedWorkspace = Awaited<ReturnType<typeof readWorkspaceRange>>;

export function useTodayState(
  readRange: (from: string, to: string, signal?: AbortSignal) => Promise<LoadedWorkspace>,
  today: string,
  enabled: boolean,
) {
  const [todayState, setTodayState] = useState<WorkspaceState | null>(null);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    readRange(today, today, controller.signal).then(
      ({ envelope }) => {
        if (!controller.signal.aborted) setTodayState(envelope.state);
      },
      () => {
        if (!controller.signal.aborted) setTodayState(null);
      },
    );
    return () => controller.abort();
  }, [readRange, today, enabled]);
  return todayState;
}
