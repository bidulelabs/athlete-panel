'use client';

import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from 'recharts';
import type { TooltipContentProps } from 'recharts';
import { ChartContainer, ChartTooltip } from '@athlete-panel/ui/components/chart';
import { dateLabel } from '@athlete-panel/ui';
import { weekLabel } from './chart-figure';
import { zoneNumbers, type ZoneWeek } from './weekly-heart-rate-zones';

function WeekTooltip({ active, payload }: Partial<TooltipContentProps<number, string>>) {
  const week = payload?.[0]?.payload as ZoneWeek | undefined;
  if (!active || !week) return null;
  return (
    <div className="charts-tooltip">
      <strong>{weekLabel(week)}</strong>
      <dl>
        {zoneNumbers.map((zone) => (
          <div key={zone}>
            <dt>{`Zone ${zone}`}</dt>
            <dd>{week.zoneLabels[zone - 1]}</dd>
          </div>
        ))}
        <div>
          <dt>Sessions</dt>
          <dd>{week.sessionsLabel}</dd>
        </div>
      </dl>
    </div>
  );
}

export default function WeeklyHeartRateZonesChart({ weeks }: { weeks: ZoneWeek[] }) {
  const data = weeks.map((week) => ({
    ...week,
    ...Object.fromEntries(zoneNumbers.map((zone) => [`zone${zone}`, week.zoneHours[zone - 1]])),
  }));
  return (
    <>
      <span className="charts-panel-name">Hours</span>
      <ChartContainer config={{}} className="charts-plot">
        <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid vertical={false} stroke="var(--line)" />
          <XAxis
            dataKey="startDate"
            tickFormatter={(startDate: string) => dateLabel(startDate)}
            tickLine={false}
            axisLine={{ stroke: 'var(--line)' }}
            interval="preserveStartEnd"
            minTickGap={16}
          />
          <YAxis width={48} allowDecimals={false} tickLine={false} axisLine={false} tickCount={5} />
          <ChartTooltip cursor={false} filterNull={false} content={<WeekTooltip />} />
          {zoneNumbers.map((zone) => (
            <Bar
              key={zone}
              dataKey={`zone${zone}`}
              stackId="zones"
              fill={`var(--chart-zone-${zone})`}
              maxBarSize={24}
              radius={zone === 5 ? [4, 4, 0, 0] : 0}
              animationDuration={180}
              animationEasing="ease"
            />
          ))}
        </BarChart>
      </ChartContainer>
    </>
  );
}
