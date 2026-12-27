'use client';

import {
  multisportQuerySchema,
  chartsMaxWeeks,
  type ChartsSummary,
  type ChartsSummaryInput,
} from '@athlete-panel/contracts';
import { useEffect, useMemo, useRef, useState, type ComponentType } from 'react';
import { ArrowUp, ArrowUpRight } from 'lucide-react';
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
import { recordingSourceHint } from '../activity-records/public/client';
import { PowerCurveFigure } from './power-curve-figure';
import { RestingHeartRateHrvFigure } from './resting-heart-rate-hrv-figure';
import { seasonStart } from './season';
import { TrainingLoadFigure } from './training-load-figure';
import { useChartsSummary } from './use-charts-summary';
import { VolumeAndClimbingFigure } from './volume-and-climbing-figure';
import { WeeklyHeartRateZonesFigure } from './weekly-heart-rate-zones-figure';
import { YearRecapEntry } from './year-recap-entry';
import './charts.css';

export const contributions = { 'year-recap': YearRecapEntry };

type SectionFigure = ComponentType<{
  summary: ChartsSummary;
  today: string;
  loading: boolean;
  /**
   * What a figure with nothing to draw should tell the rider to go and do. Read here, where
   * the envelope says which plugins this instance has, rather than on the server, which has
   * no business naming another plugin to a page.
   */
  recordingHint: string;
}>;
const sections: {
  template: ChartsSummaryInput['template'];
  label: string;
  Figure: SectionFigure;
}[] = [
  { template: 'volume-and-climbing', label: 'Volume', Figure: VolumeAndClimbingFigure },
  { template: 'estimated-training-load', label: 'Load', Figure: TrainingLoadFigure },
  { template: 'resting-heart-rate-hrv', label: 'HR & HRV', Figure: RestingHeartRateHrvFigure },
  { template: 'weekly-heart-rate-zones', label: 'Zones', Figure: WeeklyHeartRateZonesFigure },
  { template: 'power-curve', label: 'Power', Figure: PowerCurveFigure },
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

function ChartShortcuts({ period }: { period: string }) {
  const navigation = useRef<HTMLElement>(null);
  const [current, setCurrent] = useState(0);
  useEffect(() => {
    const bar = navigation.current!;
    const charts = sections.map(({ template }) => document.getElementById(template)!);
    function update() {
      const edge = bar.getBoundingClientRect().bottom;
      const last =
        window.scrollY > 0 &&
        window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 1;
      // On tall screens several short sections can share the same final scroll position.
      // Keep the chosen section active while its heading is still below the sticky bar.
      if (last) {
        const focused = charts.findIndex((chart) => chart === document.activeElement);
        if (focused >= 0 && charts[focused]!.getBoundingClientRect().top >= edge - 1) {
          setCurrent(focused);
          return;
        }
      }
      const index =
        charts.filter((chart) => chart.getBoundingClientRect().top <= edge + 16).length - 1;
      setCurrent(last ? charts.length - 1 : Math.max(0, index));
    }
    const observer = new ResizeObserver(() => {
      for (const chart of charts)
        chart.style.setProperty('--shortcuts-height', bar.offsetHeight + 'px');
      update();
    });
    observer.observe(bar);
    charts.forEach((chart) => observer.observe(chart));
    window.addEventListener('scroll', update, { passive: true });
    return () => {
      observer.disconnect();
      window.removeEventListener('scroll', update);
    };
  }, []);
  function jump(id: string, index: number) {
    const target = document.getElementById(id);
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: 'start' });
    setCurrent(index);
  }
  return (
    <nav ref={navigation} className="chart-shortcuts" aria-label="Chart sections">
      {sections.map(({ template, label }, index) => (
        <button
          key={template}
          type="button"
          aria-controls={template}
          aria-current={index === current ? 'location' : undefined}
          onClick={() => jump(template, index)}
        >
          {label}
        </button>
      ))}
      <button
        type="button"
        aria-label="Back to chart period"
        onClick={() => jump('chart-period', 0)}
      >
        <span>{period}</span>
        <ArrowUp size={15} />
      </button>
    </nav>
  );
}

export default function ChartsPage({ data }: PluginPageProps) {
  const { weekStartsOn, envelope, navigate } = useWorkspace();
  const healthEnabled = envelope.plugins.some((plugin) => plugin.id === 'health' && plugin.enabled);
  const recordingHint = recordingSourceHint(envelope.plugins);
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
  const [week, setWeek] = useAddressValue('week', '');
  const selected =
    period === 'custom' && multisportQuerySchema.safeParse({ weekStart: week }).success
      ? week
      : null;
  const [customFrom, setCustomFrom] = useState(selected ?? addDays(currentWeek, -7 * 11));
  const [customTo, setCustomTo] = useState(selected ? addDays(selected, 6) : today);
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
      <div className="chart-period" id="chart-period" tabIndex={-1}>
        <PageHeader
          title="Charts"
          actions={
            <Field label="Period">
              <NativeSelect
                value={period}
                onChange={(event) => {
                  if (week) setWeek('');
                  setPeriod(event.target.value);
                }}
              >
                {Object.entries(periods)
                  .filter(([value]) => value !== 'phases' || phaseDates)
                  .map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
              </NativeSelect>
            </Field>
          }
        />
        {period === 'custom' && (
          <div className="charts-filters">
            <Field label="From">
              <Input
                type="date"
                value={customFrom}
                onChange={(event) => {
                  if (week) setWeek('');
                  setCustomFrom(event.target.value);
                }}
              />
            </Field>
            <Field label="To">
              <Input
                type="date"
                value={customTo}
                onChange={(event) => {
                  if (week) setWeek('');
                  setCustomTo(event.target.value);
                }}
              />
            </Field>
          </div>
        )}
      </div>
      <ErrorMessage error={typeof selection === 'string' ? selection : undefined} />
      {typeof selection !== 'string' && <ChartShortcuts period={periods[period]} />}
      {typeof selection !== 'string' &&
        sections.map(({ template, Figure }) => (
          <ChartSection
            key={template}
            template={template}
            Figure={Figure}
            weekStart={selection.weekStart}
            weeks={selection.weeks}
            today={today}
            recordingHint={recordingHint}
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
  recordingHint,
}: {
  template: ChartsSummaryInput['template'];
  Figure: SectionFigure;
  weekStart: string;
  weeks: number;
  today: string;
  recordingHint: string;
}) {
  const request = useMemo(() => ({ template, weekStart, weeks }), [template, weekStart, weeks]);
  const chart = useChartsSummary(request);
  return (
    <section id={template} tabIndex={-1} className="charts-section">
      <ErrorMessage error={chart.error} />
      {chart.error && (
        <Button variant="outline" onClick={chart.retry}>
          Try again
        </Button>
      )}
      {chart.summary && (
        <Figure
          summary={chart.summary}
          today={today}
          loading={chart.loading}
          recordingHint={recordingHint}
        />
      )}
    </section>
  );
}
