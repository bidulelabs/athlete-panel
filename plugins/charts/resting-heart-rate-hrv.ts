import { chartsUsualRangeLookbackNights, type ChartsSummary } from '@athlete-panel/contracts';
import { dateLabel } from '@athlete-panel/ui';
import { addDays } from '../training/public/shared';

export type NightMetric = 'restingHeartRateBpm' | 'hrvMilliseconds';
export type NightRow = {
  date: string;
  value: number | null;
  mayBeMinimum: boolean;
  average: number | null;
  usualRange: [number, number] | null;
  valueLabel: string;
  averageLabel: string;
  usualRangeLabel: string;
};

export const metricUnit = { restingHeartRateBpm: 'bpm', hrvMilliseconds: 'ms' } as const;
export const nightMetrics: { metric: NightMetric; title: string; name: string }[] = [
  { metric: 'restingHeartRateBpm', title: 'Resting heart rate', name: 'resting heart rate' },
  { metric: 'hrvMilliseconds', title: 'Heart rate variability (HRV)', name: 'HRV' },
];
export const averageNights = 7;
export const recentNights = 7;
export const averageMinimumMeasuredNights = 4;
export const usualRangeMinimumNights = 30;
export const usualRangeStandardDeviations = 0.75;

export const mean = (values: number[]) =>
  values.reduce((sum, value) => sum + value, 0) / values.length;

export function nightRows(summary: ChartsSummary, metric: NightMetric, today: string): NightRow[] {
  const unit = metricUnit[metric];
  const measured = summary.nights.filter((night) => night[metric] !== null);
  const valuesBetween = (from: string, to: string) =>
    measured
      .filter((night) => night.date >= from && night.date <= to)
      .map((night) => night[metric]!);
  const firstDay = summary.weeks[0]!.weekStart;
  return Array.from({ length: summary.weeks.length * 7 }, (_, index) => {
    const date = addDays(firstDay, index);
    if (date > today)
      return {
        date,
        value: null,
        mayBeMinimum: false,
        average: null,
        usualRange: null,
        valueLabel: 'Upcoming',
        averageLabel: 'Upcoming',
        usualRangeLabel: 'Upcoming',
      };
    const night = measured.find((item) => item.date === date);
    const value = night?.[metric] ?? null;
    const mayBeMinimum = metric === 'restingHeartRateBpm' && !!night?.restingHeartRateMayBeMinimum;
    const lastNights = valuesBetween(addDays(date, 1 - averageNights), date);
    const baseline = valuesBetween(
      addDays(date, -chartsUsualRangeLookbackNights),
      addDays(date, -1),
    );
    const baselineMean = mean(baseline);
    const spread =
      usualRangeStandardDeviations *
      Math.sqrt(mean(baseline.map((item) => (item - baselineMean) ** 2)));
    const average = lastNights.length >= averageMinimumMeasuredNights ? mean(lastNights) : null;
    const usualRange: [number, number] | null =
      baseline.length >= usualRangeMinimumNights
        ? [baselineMean - spread, baselineMean + spread]
        : null;
    return {
      date,
      value,
      mayBeMinimum,
      average,
      usualRange,
      valueLabel:
        value === null
          ? 'No measure'
          : `${Math.round(value)} ${unit}${mayBeMinimum ? ' (possible daily minimum)' : ''}`,
      averageLabel:
        average === null
          ? 'Not enough nights'
          : `${Math.round(average)} ${unit}${lastNights.length < averageNights ? ` (${lastNights.length} of ${averageNights} nights)` : ''}`,
      usualRangeLabel: usualRange
        ? `${Math.round(usualRange[0])} to ${Math.round(usualRange[1])} ${unit}`
        : 'Not enough nights',
    };
  });
}

export const recentNightRows = (rows: NightRow[], today: string) =>
  rows.filter((row) => row.date <= today).slice(-recentNights);

export const latestRecentNight = (rows: NightRow[], today: string) =>
  recentNightRows(rows, today)
    .filter((row): row is NightRow & { value: number } => row.value !== null)
    .at(-1);

export type NightSide = 'below' | 'inside' | 'above';

const sideOfUsualRange = (row: NightRow): NightSide | null => {
  if (row.average === null || row.usualRange === null) return null;
  const average = Math.round(row.average);
  if (average < Math.round(row.usualRange[0])) return 'below';
  return average > Math.round(row.usualRange[1]) ? 'above' : 'inside';
};

export function nightState(rows: NightRow[], metric: NightMetric, today: string) {
  const unit = metricUnit[metric];
  const pastRows = rows.filter((row) => row.date <= today);
  const latest = pastRows.at(-1)!;
  const opening = latest.date === today ? 'Last 7 nights' : `7 nights to ${dateLabel(latest.date)}`;
  const side = sideOfUsualRange(latest);
  if (latest.average === null)
    return {
      side,
      averageText: null,
      sentence: `${opening}: not enough measured nights for an average.`,
    };
  const averageText = `${Math.round(latest.average)}`;
  const average = `${opening} average ${averageText} ${unit}`;
  if (latest.usualRange === null || side === null)
    return {
      side,
      averageText,
      sentence: `${average}; there are not enough nights yet for a usual range.`,
    };
  const range = `your usual range of ${latest.usualRangeLabel}`;
  if (side === 'inside') return { side, averageText, sentence: `${average}, inside ${range}.` };
  let nightsOnThisSide = 0;
  while (
    nightsOnThisSide < pastRows.length &&
    sideOfUsualRange(pastRows[pastRows.length - 1 - nightsOnThisSide]!) === side
  )
    nightsOnThisSide += 1;
  return {
    side,
    averageText,
    sentence: `${average}, ${side} ${range}${nightsOnThisSide > 1 ? ` for ${nightsOnThisSide} nights` : ''}.`,
  };
}
