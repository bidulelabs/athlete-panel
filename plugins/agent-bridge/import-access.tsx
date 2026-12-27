'use client';
import type { HistoryScope } from '@athlete-panel/contracts';
import { raceImportLimits } from '@athlete-panel/contracts';
import { useWorkspace } from '@athlete-panel/ui';

export function ImportAccess({ history }: { history?: HistoryScope | null }) {
  const { publicDemo, envelope } = useWorkspace();
  const races = history?.raceHistory;
  if (
    publicDemo ||
    !races ||
    !envelope.plugins.some((p) => p.id === 'race-analysis' && p.enabled) ||
    !(races.managePastRaces || races.raceResults?.propose || history.raceMatching?.propose)
  )
    return null;
  return (
    <span>
      Race imports can group the approved actions for up to {raceImportLimits.rows} races. You
      select rows and confirm changes.
    </span>
  );
}
