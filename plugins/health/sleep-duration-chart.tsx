'use client';

import {
  Bar,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  ReferenceLine,
  XAxis,
  YAxis,
} from 'recharts';
import type { TooltipContentProps } from 'recharts';
import { ChartContainer, ChartTooltip } from '@athlete-panel/ui/components/chart';
import { dateLabel } from '@athlete-panel/ui';
import type { SleepNight } from './sleep-duration';

const hoursBetweenTicks = 2;
const minimumTopHours = 10;
const notRecordedMarkLift = 7;

function SleepTooltip({ active, payload }: Partial<TooltipContentProps<number, string>>) {
  const night = payload?.[0]?.payload as SleepNight | undefined;
  if (!active || !night) return null;
  return (
    <div className="health-sleep-tooltip">
      <strong>{dateLabel(night.date)}</strong>
      <span>{night.label}</span>
    </div>
  );
}

function NotRecordedMark({ cx, cy }: { cx?: number; cy?: number }) {
  if (cx === undefined || cy === undefined) return null;
  return (
    <circle
      cx={cx}
      cy={cy - notRecordedMarkLift}
      r={3}
      fill="var(--surface)"
      stroke="var(--muted)"
      strokeWidth={1.5}
    />
  );
}

export default function SleepDurationChart({
  nights,
  averageSeconds,
}: {
  nights: SleepNight[];
  averageSeconds: number;
}) {
  const longestHours = Math.max(...nights.map((night) => night.hours ?? 0));
  const topHours = Math.max(
    minimumTopHours,
    Math.ceil(longestHours / hoursBetweenTicks) * hoursBetweenTicks,
  );
  const ticks = Array.from(
    { length: topHours / hoursBetweenTicks + 1 },
    (_, index) => index * hoursBetweenTicks,
  );
  const lastNight = nights.at(-1)!;
  return (
    <>
      <span className="health-sleep-axis-name">Hours slept</span>
      <ChartContainer config={{}} className="health-sleep-plot">
        <ComposedChart data={nights} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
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
            domain={[0, topHours]}
            ticks={ticks}
            allowDecimals={false}
            tickLine={false}
            axisLine={false}
            interval={0}
          />
          <ChartTooltip
            cursor={{ fill: 'var(--hover)' }}
            filterNull={false}
            content={<SleepTooltip />}
          />
          <Bar
            dataKey="hours"
            fill="var(--health-sleep)"
            maxBarSize={24}
            radius={[4, 4, 0, 0]}
            animationDuration={180}
            animationEasing="ease"
          >
            {nights.map((night) => (
              <Cell
                key={night.date}
                fill="var(--health-sleep)"
                stroke={night === lastNight ? 'var(--accent)' : 'none'}
                strokeWidth={2}
              />
            ))}
          </Bar>
          <Line
            dataKey="missingMark"
            stroke="none"
            dot={<NotRecordedMark />}
            activeDot={false}
            isAnimationActive={false}
          />
          <ReferenceLine y={averageSeconds / 3600} stroke="var(--text)" strokeWidth={1.5} />
        </ComposedChart>
      </ChartContainer>
    </>
  );
}
