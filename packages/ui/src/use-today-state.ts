'use client';

import { useEffect, useRef, useState } from 'react';
import type { WorkspaceState } from '@athlete-panel/contracts';
import type { readWorkspaceRange } from './workspace-read';

type LoadedWorkspace = Awaited<ReturnType<typeof readWorkspaceRange>>;
type StateOfDay = { day: string; state: WorkspaceState };

export function useTodayState(
  readRange: (from: string, to: string, signal?: AbortSignal) => Promise<LoadedWorkspace>,
  today: string,
  enabled: boolean,
  loadedWeeksState: WorkspaceState | undefined,
) {
  const [readState, setReadState] = useState<StateOfDay | null>(null);
  const lastLoadedWeeks = useRef<StateOfDay | null>(null);
  if (loadedWeeksState) lastLoadedWeeks.current = { day: today, state: loadedWeeksState };
  const known = [lastLoadedWeeks.current, readState].find((entry) => entry?.day === today)?.state;
  const hasState = known !== undefined;
  useEffect(() => {
    if (!enabled || hasState) return;
    const controller = new AbortController();
    readRange(today, today, controller.signal).then(
      ({ envelope }) => {
        if (!controller.signal.aborted) setReadState({ day: today, state: envelope.state });
      },
      () => {},
    );
    return () => controller.abort();
  }, [readRange, today, enabled, hasState]);
  return known;
}
