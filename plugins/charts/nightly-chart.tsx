'use client';

import { Area, CartesianGrid, ComposedChart, Line, ReferenceDot, XAxis, YAxis } from 'recharts';
import type { TooltipContentProps } from 'recharts';
import { ChartContainer, ChartTooltip } from '@athlete-panel/ui/components/chart';
import { dateLabel } from '@athlete-panel/ui';
import { recentNights, type NightRow } from './resting-heart-rate-hrv';

function NightTooltip({ active, payload }: Partial<TooltipContentProps<number, string>>) {
  const night = payload?.[0]?.payload as NightRow | undefined;
  if (!active || !night) return null;
  return (
    <div className="charts-tooltip">
      <strong>Night of {dateLabel(night.date)}</strong>
      <dl>
        {[
          ['Night', night.valueLabel],
          ['7-night average', night.averageLabel],
          ['Usual range', night.usualRangeLabel],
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

export default function NightlyChart({
  rows,
  unit,
  today,
}: {
  rows: NightRow[];
  unit: string;
  today: string;
}) {
  const pastRows = rows.filter((row) => row.date <= today);
  const recentDates = new Set(pastRows.slice(-recentNights).map((row) => row.date));
  const chartRows = rows.map((row) => ({
    ...row,
    recentValue: recentDates.has(row.date) ? row.value : null,
  }));
  const latestNight = pastRows.at(-1);
  return (
    <>
      <span className="charts-panel-name">{unit}</span>
      <ChartContainer config={{}} className="charts-plot charts-plot-nights">
        <ComposedChart data={chartRows} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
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
            domain={['auto', 'auto']}
            allowDecimals={false}
            tickLine={false}
            axisLine={false}
            tickCount={5}
          />
          <ChartTooltip
            cursor={{ stroke: 'var(--line)' }}
            filterNull={false}
            content={<NightTooltip />}
          />
          <Area
            dataKey="usualRange"
            stroke="none"
            fill="var(--chart-night)"
            fillOpacity={0.16}
            connectNulls={false}
            activeDot={false}
            animationDuration={180}
            animationEasing="ease"
          />
          <Line
            dataKey="average"
            type="monotone"
            stroke="var(--chart-night)"
            strokeWidth={2}
            dot={false}
            activeDot={false}
            connectNulls={false}
            animationDuration={180}
            animationEasing="ease"
          />
          <Line
            dataKey="recentValue"
            stroke="none"
            dot={{ r: 4.5, fill: 'var(--chart-night)', stroke: 'var(--surface)', strokeWidth: 2 }}
            activeDot={false}
            animationDuration={180}
            animationEasing="ease"
          />
          {latestNight && latestNight.value !== null && (
            <ReferenceDot
              x={latestNight.date}
              y={latestNight.value}
              r={8}
              fill="none"
              stroke="var(--accent)"
              strokeWidth={2}
              ifOverflow="extendDomain"
            />
          )}
        </ComposedChart>
      </ChartContainer>
    </>
  );
}
