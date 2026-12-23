'use client';

import {
  Button,
  NativeSelect,
  ErrorMessage,
  HistoryNavigation,
  Skeleton,
  localDate,
} from '@athlete-panel/ui';
import { activityProviderLabel, type HealthProvider } from '@athlete-panel/contracts';
import { useState } from 'react';
import { ArrowUpRight, Moon } from 'lucide-react';
import {
  dateLabel,
  duration,
  EmptyState,
  MiniBars,
  PageHeader,
  useWorkspace,
  type PluginPageProps,
} from '@athlete-panel/ui';
import { sleepAverageSeconds, sleepNights } from './sleep-duration';
import { SleepDurationFigure } from './sleep-duration-figure';
import { historyRange, type HistoryPeriod } from '@athlete-panel/ui/history-range';
import { currentHealthProvider, healthProviders } from '../activity-records/public/shared';
import { importPage } from './import-page';
import { LastNightEntry } from './last-night-entry';
import { useHealthHistory } from './use-history';
import './history.css';

/** `optional`: only some watches measure it, so it stays out of the page until recorded. */
const METRICS: Record<
  string,
  { label: string; unit: string; format?: (n: number) => string; optional?: true }
> = {
  sleepDurationSeconds: { label: 'Sleep duration', unit: '', format: duration },
  sleepDeepSeconds: { label: 'Deep sleep', unit: '', format: duration },
  sleepLightSeconds: { label: 'Light sleep', unit: '', format: duration },
  sleepRemSeconds: { label: 'REM sleep', unit: '', format: duration },
  sleepAwakeSeconds: { label: 'Awake during sleep', unit: '', format: duration },
  sleepScore: { label: 'Sleep score', unit: '/ 100' },
  bodyBattery: { label: 'Body Battery', unit: '/ 100' },
  steps: { label: 'Daily steps', unit: 'steps' },
  stress: { label: 'Stress', unit: '/ 100' },
  recoveryPercent: { label: 'Recovery', unit: '%', optional: true },
  vo2max: { label: 'VO2max', unit: 'ml/kg/min', optional: true },
  thresholdHeartRateBpm: { label: 'Threshold heart rate', unit: 'bpm', optional: true },
  thresholdPaceSecondsPerKilometer: {
    label: 'Threshold pace',
    unit: '/km',
    format: pace,
    optional: true,
  },
  trainingLoadAcute: { label: 'Short-term training load', unit: '', optional: true },
  trainingLoadChronic: { label: 'Long-term training load', unit: '', optional: true },
  trainingLoadRatioPercent: { label: 'Training load ratio', unit: '%', optional: true },
};

function pace(seconds: number) {
  const rounded = Math.round(seconds);
  return `${Math.floor(rounded / 60)}:${String(rounded % 60).padStart(2, '0')} /km`;
}
export const contributions = { 'last-night': LastNightEntry };

export default function HealthPage({ data }: PluginPageProps) {
  const { navigate, envelope } = useWorkspace();
  const managePage = importPage(envelope);
  const chartsEnabled = envelope.plugins.some((plugin) => plugin.id === 'charts' && plugin.enabled);
  const today = localDate(new Date(), data.profile?.timezone);
  const [days, setDays] = useState<HistoryPeriod>(30);
  const [endDate, setEndDate] = useState<string | null>(null);
  const { from, to, dates } = historyRange(endDate ?? today, days);
  const history = useHealthHistory(from, to);
  const [metric, setMetric] = useState('sleepDurationSeconds');
  const [chosenWatch, setChosenWatch] = useState<HealthProvider | null>(null);
  const allRecords = history.records ?? [];
  const watches = healthProviders(allRecords);
  // One watch at a time: two watches measure differently, so their values never share a figure.
  const watch =
    chosenWatch && watches.includes(chosenWatch) ? chosenWatch : currentHealthProvider(allRecords);
  const records = watch ? allRecords.filter((record) => record.provider === watch) : allRecords;
  const sleepByNight = sleepNights(dates, records);
  const recordedSleepNights = sleepByNight.filter((night) => night.seconds !== null).length;
  const averageSleep = sleepAverageSeconds(sleepByNight);
  const latest = (id: string) =>
    records
      .filter((record) => record.metric === id && record.value != null)
      .sort((a, b) => b.localDate.localeCompare(a.localDate))[0];
  const format = (id: string, value: number | null | undefined) =>
    value == null
      ? '—'
      : METRICS[id]?.format
        ? METRICS[id]!.format!(value)
        : `${Math.round(value).toLocaleString('en-GB')} ${METRICS[id]?.unit ?? ''}`;
  const selected = METRICS[metric]!;
  const shownMetrics = Object.entries(METRICS).filter(
    ([id, { optional }]) => !optional || id === metric || latest(id),
  );
  return (
    <>
      <div className="health-page-header">
        <PageHeader
          title="Health & sleep"
          actions={
            managePage && (
              <Button variant="outline" className="button" onClick={() => navigate(managePage)}>
                Manage import <ArrowUpRight size={15} />
              </Button>
            )
          }
        />
      </div>
      <HistoryNavigation
        label="Health history dates"
        from={from}
        to={to}
        today={today}
        days={days}
        onDaysChange={setDays}
        onEndChange={(date) => setEndDate(date === today ? null : date)}
      />
      {history.loading ? (
        <div className="health-history-loading" role="status">
          <Skeleton className="h-24 w-full" />
          <p>Loading health history…</p>
        </div>
      ) : history.error ? (
        <div className="health-history-error">
          <ErrorMessage error={history.error} />
          <Button variant="outline" onClick={history.retry}>
            Try again
          </Button>
        </div>
      ) : !records.length ? (
        <EmptyState icon={<Moon size={26} />} title="No health records for these dates">
          Choose another period or check your watch import. Missing measurements stay unknown.
        </EmptyState>
      ) : (
        <>
          <div className="health-hero">
            <div>
              <div className="health-average-label">Average sleep</div>
              <div className="health-hero-value">{duration(averageSleep)}</div>
              <div className="health-hero-label">
                {recordedSleepNights} of {days} nights recorded
              </div>
            </div>
            {watches.length > 1 && (
              <div className="filter-row">
                <NativeSelect
                  aria-label="Watch"
                  value={watch!}
                  onChange={(event) => setChosenWatch(event.target.value as HealthProvider)}
                >
                  {watches.map((provider) => (
                    <option value={provider} key={provider}>
                      {activityProviderLabel(provider)}
                    </option>
                  ))}
                </NativeSelect>
              </div>
            )}
          </div>
          <section className="chart-section">
            <div className="chart-section-title">
              <h2>{selected.label}</h2>
              <div className="filter-row">
                <NativeSelect
                  aria-label="Health metric"
                  value={metric}
                  onChange={(event) => setMetric(event.target.value)}
                >
                  {shownMetrics.map(([id, metadata]) => (
                    <option value={id} key={id}>
                      {metadata.label}
                    </option>
                  ))}
                </NativeSelect>
              </div>
            </div>
            <div className={`health-history-chart health-history-chart-${days}`}>
              {metric === 'sleepDurationSeconds' ? (
                <SleepDurationFigure dates={dates} records={records} today={today} />
              ) : (
                <MiniBars
                  values={dates.map(
                    (date) =>
                      records.find(
                        (record) => record.metric === metric && record.localDate === date,
                      )?.value ?? null,
                  )}
                  labels={dates.map((date) => dateLabel(date))}
                  formatter={(value) =>
                    selected.format
                      ? selected.format(value)
                      : Math.round(value).toLocaleString('en-GB')
                  }
                  empty={`No ${selected.label.toLowerCase()} recorded for this period.`}
                />
              )}
            </div>
            <p className="form-footnote">
              {metric === 'sleepDurationSeconds'
                ? 'An open circle is a night with no measurement, not zero hours.'
                : 'Gaps are unavailable measurements, not zero.'}
            </p>
            <details className="health-history-values">
              <summary>Daily measurements</summary>
              <div role="region" aria-label="Daily measurements" tabIndex={0}>
                <dl>
                  {dates
                    .slice()
                    .reverse()
                    .map((date) => {
                      const value = records.find(
                        (record) => record.metric === metric && record.localDate === date,
                      )?.value;
                      return (
                        <div key={date}>
                          <dt>
                            {dateLabel(date, { day: 'numeric', month: 'short', year: 'numeric' })}
                          </dt>
                          <dd>{value == null ? 'Not recorded' : format(metric, value)}</dd>
                        </div>
                      );
                    })}
                </dl>
              </div>
            </details>
          </section>
          <div className="health-metrics">
            {shownMetrics
              .filter(([id]) => !id.startsWith('sleep') || id === 'sleepScore')
              .map(([id, metadata]) => {
                const record = latest(id);
                return (
                  <div className="health-metric" key={id}>
                    <span>{metadata.label}</span>
                    <strong>{format(id, record?.value)}</strong>
                    <small>
                      {record
                        ? `Latest · ${dateLabel(record.localDate)}`
                        : 'No measurement available'}
                    </small>
                  </div>
                );
              })}
          </div>
        </>
      )}
      {chartsEnabled && (
        <section className="health-recovery-pointer" aria-labelledby="health-recovery-pointer">
          <div>
            <h2 id="health-recovery-pointer">Resting heart rate and HRV</h2>
            <p>Compared with your usual range, on Charts.</p>
          </div>
          <Button variant="outline" className="button" onClick={() => navigate('/charts')}>
            Open Charts <ArrowUpRight size={15} />
          </Button>
        </section>
      )}
    </>
  );
}
