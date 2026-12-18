'use client';

import type { ChartsSummaryInput } from '@athlete-panel/contracts';
import { useMemo } from 'react';
import { addDays, localDate, startOfWeek, useWorkspace } from '@athlete-panel/ui';
import { useChartsSummary } from './use-charts-summary';

export function useRecentChartsSummary(template: ChartsSummaryInput['template'], weeks: number) {
  const { data, weekStartsOn } = useWorkspace();
  const today = localDate(new Date(), data.profile?.timezone);
  const weekStart = addDays(startOfWeek(today, weekStartsOn), -7 * (weeks - 1));
  const request = useMemo(() => ({ template, weekStart, weeks }), [template, weekStart, weeks]);
  return { today, ...useChartsSummary(request) };
}
