'use client';

import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceDot,
  ReferenceLine,
  XAxis,
  YAxis,
} from 'recharts';
import type { TooltipContentProps } from 'recharts';
import { chartsLongLoadAverageDays } from '@athlete-panel/contracts';
import { ChartContainer, ChartTooltip } from '@athlete-panel/ui/components/chart';
import { dateLabel } from '@athlete-panel/ui';
import { useIsMobile } from '@athlete-panel/ui/hooks/use-mobile';
import {
  shortAverageDays,
  withAverageGap,
  type LoadAverageGap,
  type LoadDay,
} from './training-load';

const labelCrowdingShare = 0.08;

function LoadTooltip({ active, payload }: Partial<TooltipContentProps<number, string>>) {
  const day = payload?.[0]?.payload as LoadDay | undefined;
  if (!active || !day) return null;
  return (
    <div className="charts-tooltip">
      <strong>{dateLabel(day.date)}</strong>
      <dl>
        {[
          ['Load', day.loadLabel],
          [`${shortAverageDays}-day average`, day.shortAverageLabel],
          [`${chartsLongLoadAverageDays}-day average`, day.longAverageLabel],
        ].map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function todayAverageDots(rows: LoadAverageGap[], today: string, narrow: boolean) {
  const latest = rows.filter((row) => row.date <= today).at(-1);
  if (!latest || latest.shortAverage === null || latest.longAverage === null) return null;
  const highest = Math.max(
    ...rows.map((row) => Math.max(row.shortAverage ?? 0, row.longAverage ?? 0)),
  );
  const crowded = Math.abs(latest.shortAverage - latest.longAverage) < highest * labelCrowdingShare;
  const shortIsHigher = latest.shortAverage >= latest.longAverage;
  return [
    {
      average: latest.shortAverage,
      name: `${shortAverageDays} days`,
      color: 'var(--chart-load-short)',
      isHigher: shortIsHigher,
    },
    {
      average: latest.longAverage,
      name: `${chartsLongLoadAverageDays} days`,
      color: 'var(--chart-load-long)',
      isHigher: !shortIsHigher,
    },
  ].map(({ average, name, color, isHigher }) => (
    <ReferenceDot
      key={name}
      x={latest.date}
      y={average}
      r={4}
      fill={color}
      stroke="var(--surface)"
      strokeWidth={2}
      ifOverflow="extendDomain"
      label={{
        value: narrow ? `${Math.round(average)}` : `${name} · ${Math.round(average)}`,
        position: 'right',
        offset: 10,
        dy: crowded ? (isHigher ? -8 : 8) : 0,
        className: 'charts-end-label',
      }}
    />
  ));
}

export default function TrainingLoadChart({
  days,
  races,
  today,
}: {
  days: LoadDay[];
  races: { date: string; title: string }[];
  today: string;
}) {
  const narrow = useIsMobile();
  const rows = withAverageGap(days);
  const dates = new Set(days.map((day) => day.date));
  return (
    <>
      <span className="charts-panel-name">Average load per day</span>
      <ChartContainer config={{}} className="charts-plot">
        <ComposedChart
          data={rows}
          margin={{ top: 8, right: narrow ? 44 : 104, bottom: 0, left: 0 }}
        >
          <CartesianGrid vertical={false} stroke="var(--line)" />
          <XAxis
            dataKey="date"
            tickFormatter={(date: string) => dateLabel(date)}
            tickLine={false}
            axisLine={{ stroke: 'var(--line)' }}
            interval="preserveStartEnd"
            minTickGap={24}
          />
          <YAxis
            width={40}
            allowDecimals={false}
            tickLine={false}
            axisLine={false}
            tickCount={5}
            interval={0}
          />
          <ChartTooltip
            cursor={{ stroke: 'var(--muted)', strokeWidth: 1 }}
            filterNull={false}
            content={<LoadTooltip />}
          />
          {races
            .filter((race) => dates.has(race.date))
            .map((race) => (
              <ReferenceLine
                key={race.date + race.title}
                x={race.date}
                stroke="var(--chart-race)"
                strokeWidth={1.5}
                label={
                  narrow
                    ? undefined
                    : {
                        value: race.title,
                        position: 'insideTopRight',
                        className: 'charts-race-label',
                      }
                }
              />
            ))}
          <Area
            dataKey="gainOverLongAverage"
            type="monotone"
            stroke="none"
            fill="var(--chart-load-gain)"
            activeDot={false}
            animationDuration={180}
            animationEasing="ease"
          />
          <Area
            dataKey="shortfallUnderLongAverage"
            type="monotone"
            stroke="none"
            fill="var(--chart-load-shortfall)"
            activeDot={false}
            animationDuration={180}
            animationEasing="ease"
          />
          <Line
            dataKey="longAverage"
            type="monotone"
            stroke="var(--chart-load-long)"
            strokeWidth={2}
            dot={false}
            activeDot={false}
            connectNulls={false}
            animationDuration={180}
            animationEasing="ease"
          />
          <Line
            dataKey="shortAverage"
            type="monotone"
            stroke="var(--chart-load-short)"
            strokeWidth={2}
            dot={false}
            activeDot={false}
            connectNulls={false}
            animationDuration={180}
            animationEasing="ease"
          />
          {todayAverageDots(rows, today, narrow)}
        </ComposedChart>
      </ChartContainer>
    </>
  );
}
