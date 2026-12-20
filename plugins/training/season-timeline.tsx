'use client';

import type { CSSProperties } from 'react';
import { dateLabel, startOfWeek, useWorkspace } from '@athlete-panel/ui';
import type { Period } from '@athlete-panel/contracts';
import { racePriorityLabels } from '@athlete-panel/contracts';
import { seasonTimeline, type TimelineRace } from './season-timeline-positions';
import './season-timeline.css';
import './season-workspace.css';

const dateWithYear: Intl.DateTimeFormatOptions = {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
};
const shortDate: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short' };
const minimumLabelWidthPercent = 9;
const edgePercent = 12;

const edgeOf = (left: number) =>
  left < edgePercent ? 'start' : left > 100 - edgePercent ? 'end' : undefined;

export function SeasonTimeline({
  races,
  phases,
  firstDay,
  lastDay,
  today,
  selectedRaceId,
  onRace,
  onPhase,
}: {
  races: readonly TimelineRace[];
  phases: readonly Period[];
  firstDay: string;
  lastDay: string;
  today: string;
  selectedRaceId?: string;
  onRace?: (id: string) => void;
  onPhase?: (id: string) => void;
}) {
  const { weekStartsOn } = useWorkspace();
  const timeline = seasonTimeline({
    races,
    phases,
    firstDay,
    lastDay,
    today,
    weekStart: startOfWeek(today, weekStartsOn),
  });
  const { currentWeek } = timeline;
  const counts = new Map<string, number>();
  const marks = timeline.raceMarks.map((mark) => {
    const row = counts.get(mark.date) ?? 0;
    counts.set(mark.date, row + 1);
    return { ...mark, row };
  });
  const PhaseBand = onPhase ? 'button' : 'span';
  const RaceMark = onRace ? 'button' : 'i';
  const extraRows = Math.max(1, ...counts.values()) - 1;
  return (
    <div
      className="season-timeline"
      role="group"
      aria-label={`Timeline from ${dateLabel(firstDay, dateWithYear)} to ${dateLabel(lastDay, dateWithYear)}`}
    >
      <div className="season-timeline-track" style={{ '--extra-rows': extraRows } as CSSProperties}>
        {timeline.phaseBands.map((band) => (
          <PhaseBand
            key={band.id}
            className="season-band"
            type={onPhase ? 'button' : undefined}
            role={onPhase ? undefined : 'img'}
            onClick={onPhase ? () => onPhase(band.id) : undefined}
            aria-label={`${band.name}, ${dateLabel(band.startDate, shortDate)} to ${dateLabel(band.endDate, shortDate)}`}
            data-role={band.role}
            style={{ left: `${band.left}%`, width: `${band.width}%` }}
          >
            {band.width >= minimumLabelWidthPercent && band.name}
          </PhaseBand>
        ))}
        <em
          role="img"
          aria-label={`Today, week of ${dateLabel(currentWeek.weekStart, shortDate)}`}
          style={{ left: `${currentWeek.left}%`, width: `${currentWeek.width}%` }}
        />
        {marks.map((mark) => (
          <RaceMark
            key={mark.id}
            className="season-mark"
            type={onRace ? 'button' : undefined}
            role={onRace ? undefined : 'img'}
            onClick={onRace ? () => onRace(mark.id) : undefined}
            tabIndex={0}
            aria-label={`${mark.title}, ${dateLabel(mark.date, { weekday: 'short', ...shortDate })}${mark.priority ? `, ${racePriorityLabels[mark.priority]}` : ''}`}
            data-selected={mark.id === selectedRaceId || undefined}
            data-edge={edgeOf(mark.left)}
            data-date={dateLabel(mark.date, shortDate)}
            data-stacked={mark.row > 0 || undefined}
            style={{ left: `${mark.left}%`, '--mark-row': mark.row } as CSSProperties}
          >
            <b data-priority={mark.priority ?? 'none'}>{mark.priority}</b>
          </RaceMark>
        ))}
      </div>
      <p className="season-timeline-today" aria-hidden="true">
        <span
          data-edge={edgeOf(currentWeek.todayLeft)}
          style={{ '--today-left': `${currentWeek.todayLeft}%` } as CSSProperties}
        >
          Today
        </span>
      </p>
      <p className="season-timeline-dates">
        <span>{dateLabel(timeline.firstDay, dateWithYear)}</span>
        <span>{dateLabel(timeline.lastDay, dateWithYear)}</span>
      </p>
      <p className="season-timeline-legend">
        <span data-role="build">Base, build or peak</span>
        <span data-role="taper">Taper</span>
        <span data-role="recovery">Recovery</span>
        <span>Phases come from your plan. The marks are your races.</span>
      </p>
    </div>
  );
}
