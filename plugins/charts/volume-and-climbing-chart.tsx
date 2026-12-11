'use client';

import {
  Bar,
  CartesianGrid,
  Cell,
  ComposedChart,
  DefaultZIndexes,
  ReferenceArea,
  ReferenceLine,
  XAxis,
  YAxis,
} from 'recharts';
import type { TooltipContentProps } from 'recharts';
import { ChartContainer, ChartTooltip } from '@athlete-panel/ui/components/chart';
import { dateLabel } from '@athlete-panel/ui';
import { weekLabel } from './chart-figure';
import type { VolumePhase, VolumeWeek } from './volume-and-climbing';

const yAxisWidth = 48;
const margin = { top: 8, right: 8, bottom: 0, left: 0 };

type Panel = {
  name: string;
  running: 'runningHours' | 'runningElevation';
  otherSports: 'otherSportsHours' | 'otherSportsElevation';
  recorded: 'recordedHours' | 'recordedElevation';
  planned: 'plannedHours' | null;
  descent: 'elevationLoss' | null;
  target: 'targetHours' | 'targetElevation';
  mark: 'hoursMark' | 'elevationMark';
  tooltipRows: (week: VolumeWeek) => [label: string, value: string][];
};

function panels(unit: string): Record<'hours' | 'elevation', Panel> {
  return {
    hours: {
      name: 'Hours',
      running: 'runningHours',
      otherSports: 'otherSportsHours',
      recorded: 'recordedHours',
      planned: 'plannedHours',
      descent: null,
      target: 'targetHours',
      mark: 'hoursMark',
      tooltipRows: (week) => [
        ['Running', week.runningLabel],
        ['Other sports', week.otherSportsLabel],
        ['Planned', week.plannedLabel],
        ...(week.targetHours ? [['Target', week.targetLabel] as [string, string]] : []),
      ],
    },
    elevation: {
      name: `Climbing (${unit})`,
      running: 'runningElevation',
      otherSports: 'otherSportsElevation',
      recorded: 'recordedElevation',
      planned: null,
      descent: 'elevationLoss',
      target: 'targetElevation',
      mark: 'elevationMark',
      tooltipRows: (week) => [
        ['Running', week.runningElevationLabel],
        ['All sports', week.recordedElevationLabel],
        ['Descent', week.elevationLossLabel],
        ...(week.targetElevation
          ? [['Target', week.targetElevationLabel] as [string, string]]
          : []),
        ['Running climb', week.runningClimb],
      ],
    },
  };
}

function WeekTooltip({
  active,
  payload,
  rows,
}: Partial<TooltipContentProps<number, string>> & {
  rows: (week: VolumeWeek) => [string, string][];
}) {
  const week = payload?.[0]?.payload as VolumeWeek | undefined;
  if (!active || !week) return null;
  return (
    <div className="charts-tooltip">
      <strong>{weekLabel(week)}</strong>
      <dl>
        {[...rows(week), ...(week.races.length ? [['Race', week.races.join(', ')]] : [])].map(
          ([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ),
        )}
      </dl>
    </div>
  );
}

function TargetBand({ x, y, width, height }: Record<'x' | 'y' | 'width' | 'height', number>) {
  const shownHeight = Math.max(height, 3);
  return (
    <rect
      x={x}
      y={y - (shownHeight - height) / 2}
      width={width}
      height={shownHeight}
      rx={2}
      fill="var(--chart-target)"
    />
  );
}

function PlannedTick({ x, y, width }: Record<'x' | 'y' | 'width', number>) {
  const inset = Math.max(2, (width - 32) / 2);
  return (
    <line
      x1={x + inset}
      x2={x + width - inset}
      y1={y}
      y2={y}
      stroke="var(--text)"
      strokeWidth={2}
      strokeLinecap="round"
    />
  );
}

function DescentTick({
  x,
  y,
  width,
  partial,
}: Record<'x' | 'y' | 'width', number> & { partial: boolean }) {
  const inset = Math.max(2, (width - 32) / 2);
  const tick = { x1: x + inset, x2: x + width - inset, y1: y, y2: y };
  return (
    <g>
      <line {...tick} stroke="var(--surface)" strokeWidth={5} />
      <line
        {...tick}
        stroke="var(--chart-descent)"
        strokeWidth={3}
        strokeDasharray={partial ? '5 3' : undefined}
      />
    </g>
  );
}

function IncompleteMark({ x, y, width }: Record<'x' | 'y' | 'width', number>) {
  return (
    <circle
      cx={x + width / 2}
      cy={y}
      r={3.5}
      fill="var(--surface)"
      stroke="var(--muted)"
      strokeWidth={1.5}
    />
  );
}

function targetBands(weeks: VolumeWeek[], panel: Panel) {
  return weeks.map((week) => {
    const target = week[panel.target];
    return (
      target && (
        <ReferenceArea
          key={`target-${week.startDate}`}
          x1={week.startDate}
          x2={week.startDate}
          y1={target[0]}
          y2={target[1]}
          ifOverflow="extendDomain"
          shape={TargetBand}
        />
      )
    );
  });
}

function raceLines(weeks: VolumeWeek[], withRaceTitles: boolean) {
  return weeks
    .filter((week) => week.races.length > 0)
    .map((week) => (
      <ReferenceLine
        key={week.startDate}
        x={week.startDate}
        stroke="var(--chart-race)"
        strokeWidth={1.5}
        label={
          withRaceTitles
            ? {
                value: week.races.join(', '),
                position: 'insideTopRight',
                className: 'charts-race-label',
              }
            : undefined
        }
      />
    ));
}

function sportBars(weeks: VolumeWeek[], panel: Panel) {
  return [panel.running, panel.otherSports].map((key, stack) => (
    <Bar
      key={key}
      dataKey={key}
      stackId="sports"
      fill={stack === 0 ? 'var(--chart-running)' : 'var(--chart-other-sports)'}
      maxBarSize={24}
      radius={stack === 0 ? 0 : [4, 4, 0, 0]}
      animationDuration={180}
      animationEasing="ease"
    >
      {weeks.map((week) => (
        <Cell
          key={week.startDate}
          fill={
            week.inProgress
              ? 'transparent'
              : stack === 0
                ? 'var(--chart-running)'
                : 'var(--chart-other-sports)'
          }
          stroke={week.inProgress ? 'var(--accent)' : 'none'}
          strokeWidth={1.5}
        />
      ))}
    </Bar>
  ));
}

function plannedTicks(weeks: VolumeWeek[], panel: Panel) {
  const planned = panel.planned;
  if (!planned) return null;
  return weeks.map((week) => {
    const hours = week[planned];
    return (
      hours !== null && (
        <ReferenceArea
          key={`planned-${week.startDate}`}
          x1={week.startDate}
          x2={week.startDate}
          y1={hours}
          y2={hours}
          ifOverflow="extendDomain"
          shape={PlannedTick}
        />
      )
    );
  });
}

function descentTicks(weeks: VolumeWeek[], panel: Panel) {
  const descent = panel.descent;
  if (!descent) return null;
  return weeks.map((week) => {
    const loss = week[descent];
    return (
      loss !== null && (
        <ReferenceArea
          key={`descent-${week.startDate}`}
          x1={week.startDate}
          x2={week.startDate}
          y1={loss}
          y2={loss}
          ifOverflow="extendDomain"
          zIndex={DefaultZIndexes.line}
          shape={(tick: Record<'x' | 'y' | 'width', number>) => (
            <DescentTick {...tick} partial={week.elevationLossMark === 'partial'} />
          )}
        />
      )
    );
  });
}

function incompleteMarks(weeks: VolumeWeek[], panel: Panel) {
  return weeks.map((week) => {
    const mark = week[panel.mark];
    const height = mark === 'partial' ? (week[panel.recorded] ?? 0) : 0;
    return (
      mark && (
        <ReferenceArea
          key={`mark-${week.startDate}`}
          x1={week.startDate}
          x2={week.startDate}
          y1={height}
          y2={height}
          ifOverflow="extendDomain"
          shape={IncompleteMark}
        />
      )
    );
  });
}

function VolumePanel({
  weeks,
  panel,
  selectedIndex,
  onSelect,
  withDates,
  withRaceTitles,
  className,
}: {
  weeks: VolumeWeek[];
  panel: Panel;
  selectedIndex: number;
  onSelect: (index: number) => void;
  withDates: boolean;
  withRaceTitles: boolean;
  className: string;
}) {
  return (
    <>
      <span className="charts-panel-name">{panel.name}</span>
      <ChartContainer config={{}} className={className}>
        <ComposedChart
          data={weeks}
          margin={{ ...margin, bottom: withDates ? margin.bottom : 8 }}
          onClick={(_, event) => {
            const chartBox = event.currentTarget.getBoundingClientRect();
            const plotWidth = chartBox.width - margin.left - yAxisWidth - margin.right;
            const index = Math.floor(
              ((event.clientX - chartBox.left - margin.left - yAxisWidth) / plotWidth) *
                weeks.length,
            );
            if (index >= 0 && index < weeks.length) onSelect(index);
          }}
        >
          <CartesianGrid vertical={false} stroke="var(--line)" />
          <XAxis
            dataKey="startDate"
            hide={!withDates}
            tickFormatter={(startDate: string) => dateLabel(startDate)}
            tickLine={false}
            axisLine={{ stroke: 'var(--line)' }}
            interval="preserveStartEnd"
            minTickGap={16}
          />
          <YAxis
            width={yAxisWidth}
            allowDecimals={false}
            tickLine={false}
            axisLine={false}
            tickCount={5}
            interval={0}
          />
          <ChartTooltip
            cursor={false}
            filterNull={false}
            content={<WeekTooltip rows={panel.tooltipRows} />}
          />
          <ReferenceArea
            x1={weeks[selectedIndex]!.startDate}
            x2={weeks[selectedIndex]!.startDate}
            fill="var(--hover)"
            ifOverflow="visible"
          />
          {targetBands(weeks, panel)}
          {raceLines(weeks, withRaceTitles)}
          {sportBars(weeks, panel)}
          {plannedTicks(weeks, panel)}
          {descentTicks(weeks, panel)}
          {incompleteMarks(weeks, panel)}
        </ComposedChart>
      </ChartContainer>
    </>
  );
}

export default function VolumeAndClimbingChart({
  weeks,
  phases,
  unit,
  selectedIndex,
  onSelect,
}: {
  weeks: VolumeWeek[];
  phases: VolumePhase[];
  unit: string;
  selectedIndex: number;
  onSelect: (index: number) => void;
}) {
  const { hours, elevation } = panels(unit);
  return (
    <div className="charts-volume">
      <VolumePanel
        weeks={weeks}
        panel={hours}
        selectedIndex={selectedIndex}
        onSelect={onSelect}
        withDates={false}
        withRaceTitles
        className="charts-plot-hours"
      />
      <VolumePanel
        weeks={weeks}
        panel={elevation}
        selectedIndex={selectedIndex}
        onSelect={onSelect}
        withDates
        withRaceTitles={false}
        className="charts-plot-climbing"
      />
      {phases.length > 0 && (
        <ol
          className="charts-phases"
          aria-label="Plan phases"
          style={{
            gridTemplateColumns: `repeat(${weeks.length}, minmax(0, 1fr))`,
            paddingLeft: margin.left + yAxisWidth,
            paddingRight: margin.right,
          }}
        >
          {phases.map((phase) => (
            <li
              key={phase.name + phase.firstIndex}
              style={{ gridColumn: `${phase.firstIndex + 1} / ${phase.lastIndex + 2}` }}
            >
              <span>{phase.name}</span>
              {phase.targetText && <span className="charts-phase-target">{phase.targetText}</span>}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
