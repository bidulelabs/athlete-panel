'use client';

import type { CSSProperties } from 'react';
import { dateLabel, startOfWeek, useWorkspace } from '@athlete-panel/ui';
import type { Period } from '@athlete-panel/contracts';
import { racePriorityLabels } from '@athlete-panel/contracts';
import { seasonTimeline, type TimelineRace } from './season-timeline-positions';
import './season-timeline.css';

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
}: {
  races: readonly TimelineRace[];
  phases: readonly Period[];
  firstDay: string;
  lastDay: string;
  today: string;
  selectedRaceId?: string;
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
  return (
    <div
      className="season-timeline"
      role="group"
      aria-label={`Timeline from ${dateLabel(firstDay, dateWithYear)} to ${dateLabel(lastDay, dateWithYear)}`}
    >
      <div className="season-timeline-track">
        {timeline.phaseBands.map((band) => (
          <span
            key={band.id}
            role="img"
            aria-label={`${band.name}, ${dateLabel(band.startDate, shortDate)} to ${dateLabel(band.endDate, shortDate)}`}
            data-role={band.role}
            style={{ left: `${band.left}%`, width: `${band.width}%` }}
          >
            {band.width >= minimumLabelWidthPercent && band.name}
          </span>
        ))}
        <em
          role="img"
          aria-label={`Today, week of ${dateLabel(currentWeek.weekStart, shortDate)}`}
          style={{ left: `${currentWeek.left}%`, width: `${currentWeek.width}%` }}
        />
        {timeline.raceMarks.map((mark) => (
          <i
            key={mark.id}
            role="img"
            tabIndex={0}
            aria-label={`${mark.title}, ${dateLabel(mark.date, { weekday: 'short', ...shortDate })}${mark.priority ? `, ${racePriorityLabels[mark.priority]}` : ''}`}
            data-selected={mark.id === selectedRaceId || undefined}
            data-edge={edgeOf(mark.left)}
            data-date={dateLabel(mark.date, shortDate)}
            style={{ left: `${mark.left}%` }}
          >
            <b data-priority={mark.priority ?? 'none'}>{mark.priority}</b>
          </i>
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
