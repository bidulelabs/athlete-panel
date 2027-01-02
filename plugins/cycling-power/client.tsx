'use client';

import type { CyclingPowerSummaryInput } from '@athlete-panel/contracts';
import { useMemo } from 'react';
import {
  Button,
  ErrorMessage,
  useWorkspace,
  type ExtensionSelection,
  type PluginPageProps,
} from '@athlete-panel/ui';
import { recordingSourceHint } from '../activity-records/public/client';
import { PowerCurveFigure } from './power-curve-figure';
import { useCyclingPowerSummary } from './use-cycling-power-summary';
import './cycling-power.css';

/**
 * The period the host page chose, handed over as `<week start>:<weeks>`. The section carries
 * no lookback of its own: the dates it prints have to be the ones the page's own Period
 * control shows, or the two would describe different stretches of the same history.
 */
function periodOf(selection?: ExtensionSelection): CyclingPowerSummaryInput | null {
  const [weekStart, weeks] = (selection?.id ?? '').split(':');
  const count = Number(weeks);
  return /^\d{4}-\d{2}-\d{2}$/.test(weekStart ?? '') && Number.isInteger(count) && count > 0
    ? { weekStart: weekStart!, weeks: count }
    : null;
}

function CyclingPowerSection({
  request,
  selection,
}: PluginPageProps & { selection?: ExtensionSelection }) {
  const { envelope } = useWorkspace();
  const period = useMemo(() => periodOf(selection), [selection?.id]);
  const { profile, loading, error, retry } = useCyclingPowerSummary(request, period);
  return (
    <>
      <ErrorMessage error={error} />
      {error && (
        <Button variant="outline" onClick={retry}>
          Try again
        </Button>
      )}
      {/*
        `undefined` is "the server has not answered yet", `null` is "there is no curve". Only
        the second one has an empty state to show; rendering the first would flash "no power
        curve" at an athlete who has one.
      */}
      {!error && profile !== undefined && (
        <PowerCurveFigure
          profile={profile}
          loading={loading}
          recordingHint={recordingSourceHint(envelope.plugins)}
        />
      )}
    </>
  );
}

export const contributions = { section: CyclingPowerSection };
