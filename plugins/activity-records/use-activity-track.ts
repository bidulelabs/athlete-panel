'use client';

import { useEffect, useState } from 'react';
import { useWorkspace } from '@athlete-panel/ui';
import type { ActivityTrack } from '@athlete-panel/contracts';

/**
 * The recording behind one activity, read once for the whole detail.
 *
 * The summary and the chart both answer for the same ride, so they read the same row: an
 * average speed in the heading that disagrees with the speed line under it is the kind of
 * thing an athlete notices and cannot unsee. Null while it loads, and null for good for an
 * activity that has no recording — which is every one imported before the store existed.
 */
export function useActivityTrack(activityId: string) {
  const { request } = useWorkspace();
  const [track, setTrack] = useState<ActivityTrack | null>(null);
  useEffect(() => {
    let stale = false;
    setTrack(null);
    void request('activity-records', 'activity-track', { id: activityId }).then(
      (result) => {
        if (!stale && result) setTrack(result);
      },
      () => {
        /* Keep the rest of the detail readable when the recording cannot be read. */
      },
    );
    return () => {
      stale = true;
    };
  }, [activityId, request]);
  return track;
}
