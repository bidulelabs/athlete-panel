'use client';

import type { CorosWorkoutSync } from '@athlete-panel/contracts';
import type { ExtensionSelection, PluginPageProps } from '@athlete-panel/ui';
import { Watch } from 'lucide-react';
import { useEffect, useState } from 'react';
import './watch-badge.css';

const STALE_MS = 30_000;
let cache: { data: unknown; at: number; promise: Promise<CorosWorkoutSync | null> } | null = null;

/** One request serves every calendar card; a workspace change or 30 s make it stale. */
function loadSync(data: unknown, request: PluginPageProps['request']) {
  if (!cache || cache.data !== data || Date.now() - cache.at > STALE_MS)
    cache = {
      data,
      at: Date.now(),
      promise: request('coros', 'workout-sync', {}).catch(() => null),
    };
  return cache.promise;
}

export function WatchSyncBadge({
  selection,
  data,
  request,
}: PluginPageProps & { selection?: ExtensionSelection }) {
  const [sync, setSync] = useState<CorosWorkoutSync | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    void loadSync(data, request).then((value) => live && setSync(value));
    return () => {
      live = false;
    };
  }, [data, request, tick]);
  const entry = selection?.kind === 'workout' ? sync?.workouts[selection.id] : undefined;
  const waiting = entry?.state === 'pending';
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => setTick((value) => value + 1), STALE_MS);
    return () => clearInterval(timer);
  }, [waiting]);
  if (!entry) return null;
  return (
    <span
      className="coros-watch-badge"
      data-state={entry.state}
      title={entry.message}
      role="img"
      aria-label={`COROS watch: ${entry.message}`}
    >
      <Watch size={12} aria-hidden />
    </span>
  );
}
