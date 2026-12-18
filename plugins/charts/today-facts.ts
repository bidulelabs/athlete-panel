import { chartsLongLoadAverageDays, type ChartsSummary } from '@athlete-panel/contracts';
import { nightMetrics, nightRows, nightState } from './resting-heart-rate-hrv';
import { dailyLoads, loadSentence } from './training-load';

export const overnightWeeks = 12;
export const trainingLoadWeeks = 1;

export function overnightHeartRateSentences(summary: ChartsSummary, today: string) {
  return nightMetrics
    .map(({ metric, title }) => ({ metric, title, rows: nightRows(summary, metric, today) }))
    .filter(({ rows }) => rows.some((row) => row.value !== null))
    .map(({ metric, title, rows }) => ({
      title,
      sentence: nightState(rows, metric, today).sentence,
    }));
}

export function trainingLoadFact(
  summary: ChartsSummary,
  heartRates: { restingHeartRateBpm?: number | null; maxHeartRateBpm?: number | null },
  today: string,
) {
  const { restingHeartRateBpm, maxHeartRateBpm } = heartRates;
  if (!restingHeartRateBpm || !maxHeartRateBpm) return { kind: 'heart-rates-missing' } as const;
  if (!summary.trainingLoadSessions.length)
    return {
      kind: 'no-training',
      sentence: `No training recorded in the last ${chartsLongLoadAverageDays} days.`,
    } as const;
  const days = dailyLoads(summary, { restingHeartRateBpm, maxHeartRateBpm }, today);
  return { kind: 'sentence', sentence: loadSentence(days, today)! } as const;
}
