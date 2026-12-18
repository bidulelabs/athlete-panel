'use client';

import {
  chartsMaxWeeks,
  type ChartsSummary,
  type ChartsSummaryInput,
} from '@athlete-panel/contracts';
import { useMemo, useState, type ComponentType } from 'react';
import { ArrowUpRight } from 'lucide-react';
import {
  addDays,
  Button,
  ErrorMessage,
  Field,
  Input,
  localDate,
  NativeSelect,
  PageHeader,
  startOfWeek,
  useAddressValue,
  useWorkspace,
  type PluginPageProps,
} from '@athlete-panel/ui';
import { OvernightHeartRateEntry } from './overnight-heart-rate-entry';
import { RestingHeartRateHrvFigure } from './resting-heart-rate-hrv-figure';
import { seasonStart } from './season';
import { TrainingLoadEntry } from './training-load-entry';
import { TrainingLoadFigure } from './training-load-figure';
import { useChartsSummary } from './use-charts-summary';
import { VolumeAndClimbingFigure } from './volume-and-climbing-figure';
import { WeeklyHeartRateZonesFigure } from './weekly-heart-rate-zones-figure';
import { YearRecapEntry } from './year-recap-entry';
import './charts.css';

export const contributions = {
  'year-recap': YearRecapEntry,
  'today-overnight-heart-rate': OvernightHeartRateEntry,
  'today-training-load': TrainingLoadEntry,
};

type SectionFigure = ComponentType<{ summary: ChartsSummary; today: string; loading: boolean }>;
const sections: { template: ChartsSummaryInput['template']; Figure: SectionFigure }[] = [
  { template: 'volume-and-climbing', Figure: VolumeAndClimbingFigure },
  { template: 'estimated-training-load', Figure: TrainingLoadFigure },
  { template: 'resting-heart-rate-hrv', Figure: RestingHeartRateHrvFigure },
  { template: 'weekly-heart-rate-zones', Figure: WeeklyHeartRateZonesFigure },
];
const periods = {
  '4': 'Last 4 weeks',
  '12': 'Last 12 weeks',
  '52': 'Last 52 weeks',
  season: 'This season',
  phases: 'Plan phases',
  custom: 'Custom dates',
} as const;
type Period = keyof typeof periods;

const weekCount = (from: string, to: string) =>
  Math.round((Date.parse(to) - Date.parse(from)) / (7 * 86400000)) + 1;

export default function ChartsPage({ data }: PluginPageProps) {
  const { weekStartsOn, envelope, navigate } = useWorkspace();
  const healthEnabled = envelope.plugins.some((plugin) => plugin.id === 'health' && plugin.enabled);
  const today = localDate(new Date(), data.profile?.timezone);
  const currentWeek = startOfWeek(today, weekStartsOn);
  const season = seasonStart(data, today);
  const phaseDates = useMemo(
    () =>
      data.periods.length
        ? {
            from: data.periods.map((period) => period.startDate).sort()[0]!,
            to: data.periods
              .map((period) => period.endDate)
              .sort()
              .at(-1)!,
          }
        : null,
    [data.periods],
  );
  const [chosenPeriod, setPeriod] = useAddressValue('period', '12');
  const period = (
    Object.hasOwn(periods, chosenPeriod) && (chosenPeriod !== 'phases' || phaseDates)
      ? chosenPeriod
      : '12'
  ) as Period;
  const [customFrom, setCustomFrom] = useState(addDays(currentWeek, -7 * 11));
  const [customTo, setCustomTo] = useState(today);
  const selection: Pick<ChartsSummaryInput, 'weekStart' | 'weeks'> | string = useMemo(() => {
    if (period === 'custom' && (!customFrom || !customTo || customTo < customFrom))
      return 'Choose an end date on or after the start date.';
    const from =
      period === 'custom'
        ? customFrom
        : period === 'season'
          ? season
          : period === 'phases' && phaseDates
            ? phaseDates.from
            : addDays(currentWeek, -7 * (Number(period) - 1));
    const to =
      period === 'custom' ? customTo : period === 'phases' && phaseDates ? phaseDates.to : today;
    const weekStart = startOfWeek(from, weekStartsOn);
    const weeks = weekCount(weekStart, startOfWeek(to, weekStartsOn));
    return weeks > chartsMaxWeeks
      ? `Choose a period of at most ${chartsMaxWeeks} weeks.`
      : { weekStart, weeks };
  }, [period, currentWeek, season, phaseDates, customFrom, customTo, weekStartsOn, today]);
  return (
    <>
      <PageHeader title="Charts" />
      <div className="charts-filters">
        <Field label="Period">
          <NativeSelect value={period} onChange={(event) => setPeriod(event.target.value)}>
            {Object.entries(periods)
              .filter(([value]) => value !== 'phases' || phaseDates)
              .map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
          </NativeSelect>
        </Field>
        {period === 'custom' && (
          <>
            <Field label="From">
              <Input
                type="date"
                value={customFrom}
                onChange={(event) => setCustomFrom(event.target.value)}
              />
            </Field>
            <Field label="To">
              <Input
                type="date"
                value={customTo}
                onChange={(event) => setCustomTo(event.target.value)}
              />
            </Field>
          </>
        )}
      </div>
      <ErrorMessage error={typeof selection === 'string' ? selection : undefined} />
      {typeof selection !== 'string' &&
        sections.map(({ template, Figure }) => (
          <ChartSection
            key={template}
            template={template}
            Figure={Figure}
            weekStart={selection.weekStart}
            weeks={selection.weeks}
            today={today}
          />
        ))}
      {healthEnabled && (
        <div className="charts-health-pointer">
          <p>Sleep duration, Body Battery, steps and stress are in Health.</p>
          <Button variant="outline" className="button" onClick={() => navigate('/health')}>
            Open Health <ArrowUpRight size={15} />
          </Button>
        </div>
      )}
    </>
  );
}

function ChartSection({
  template,
  Figure,
  weekStart,
  weeks,
  today,
}: {
  template: ChartsSummaryInput['template'];
  Figure: SectionFigure;
  weekStart: string;
  weeks: number;
  today: string;
}) {
  const request = useMemo(() => ({ template, weekStart, weeks }), [template, weekStart, weeks]);
  const chart = useChartsSummary(request);
  return (
    <section className="charts-section">
      <ErrorMessage error={chart.error} />
      {chart.error && (
        <Button variant="outline" onClick={chart.retry}>
          Try again
        </Button>
      )}
      {chart.summary && <Figure summary={chart.summary} today={today} loading={chart.loading} />}
    </section>
  );
}
