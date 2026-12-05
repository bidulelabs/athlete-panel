import { useEffect, useState } from 'react';
import { sportGroup, workspaceEnvelopeSchema, type Activity } from '@athlete-panel/contracts';
import { addDays, localDate } from '@athlete-panel/ui';

const readWindowDays = 121;
const readWindowCount = 3;
const listedActivityLimit = 50;
const referenceSports = ['running', 'hiking'];

export function hasRunningOrHikingRoute(activity: Activity) {
  return (
    activity.appleHealth?.routeAvailable === true &&
    referenceSports.includes(sportGroup(activity.sport)?.typeKey ?? activity.sport)
  );
}

async function readActivities(from: string, to: string) {
  const response = await fetch(`/api/workspace?from=${from}&to=${to}`, {
    cache: 'no-store',
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error('The activities could not be loaded.');
  return workspaceEnvelopeSchema.parse(await response.json()).state.activities;
}

export function useRouteActivities(enabled: boolean, timeZone: string | undefined) {
  const [activities, setActivities] = useState<Activity[]>([]);
  useEffect(() => {
    if (!enabled) return;
    const today = localDate(new Date(), timeZone);
    const windows = Array.from({ length: readWindowCount }, (_, index) => {
      const to = addDays(today, -index * (readWindowDays + 1));
      return [addDays(to, -readWindowDays), to] as const;
    });
    let current = true;
    void Promise.all(windows.map(([from, to]) => readActivities(from, to)))
      .then((windowActivities) => {
        if (!current) return;
        const byId = new Map(windowActivities.flat().map((activity) => [activity.id, activity]));
        setActivities(
          [...byId.values()]
            .filter(hasRunningOrHikingRoute)
            .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
            .slice(0, listedActivityLimit),
        );
      })
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [enabled, timeZone]);
  return activities;
}
