'use client';

import type { CSSProperties } from 'react';
import { dateLabel, startOfWeek, useWorkspace } from '@athlete-panel/ui';
import type { Period } from '@athlete-panel/contracts';
import { racePriorityLabels } from '@athlete-panel/contracts';
import { useMarkerLanes } from './marker-lanes';
import { addDays } from './dates';
import { daysFrom } from './phase-targets';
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
  selectedWeek,
  selectedRaceId,
  onRace,
  onPhase,
}: {
  races: readonly TimelineRace[];
  phases: readonly Period[];
  firstDay: string;
  lastDay: string;
  today: string;
  selectedWeek?: string;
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
  const length = daysFrom(firstDay, lastDay) + 1;
  const stride = 7 * Math.max(1, Math.ceil(length / 84));
  const ticks = Array.from(
    { length: Math.floor((length - 1) / stride) },
    (_, i) => (i + 1) * stride,
  );
  const {
    ref,
    lanes,
    marks: positions,
  } = useMarkerLanes(
    timeline.raceMarks.map((m) => m.left),
    timeline.raceMarks.findIndex((m) => m.id === selectedRaceId),
  );
  const marks = positions.map(({ index, row }) => ({ ...timeline.raceMarks[index]!, row }));
  const dense = lanes > 3;
  const containsToday = firstDay <= today && today <= lastDay;
  const selected =
    selectedWeek && selectedWeek <= lastDay && addDays(selectedWeek, 6) >= firstDay
      ? seasonTimeline({ races: [], phases: [], firstDay, lastDay, today, weekStart: selectedWeek })
          .currentWeek
      : null;
  const PhaseBand = onPhase ? 'button' : 'span';
  const RaceMark = onRace ? 'button' : 'i';
  const extraRows = Math.max(0, Math.min(3, lanes) - 1);
  return (
    <div
      className="season-timeline"
      role="group"
      aria-label={`Timeline from ${dateLabel(firstDay, dateWithYear)} to ${dateLabel(lastDay, dateWithYear)}`}
    >
      <div
        ref={ref}
        data-pins={!!marks.length || undefined}
        className="season-timeline-track"
        style={{ '--extra-rows': extraRows } as CSSProperties}
      >
        {ticks.map((index) => (
          <i
            key={index}
            aria-hidden="true"
            className="timeline-tick"
            style={{ left: `${(100 * index) / length}%` }}
          />
        ))}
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
        {selected && (
          <span
            className="selected-week"
            role="img"
            aria-label={`Selected week of ${dateLabel(selectedWeek!, shortDate)}`}
            style={{ left: `${selected.left}%`, width: `${selected.width}%` }}
          />
        )}
        {containsToday && (
          <em
            role="img"
            aria-label={`Today, week of ${dateLabel(currentWeek.weekStart, shortDate)}`}
            style={{ left: `${currentWeek.left}%`, width: `${currentWeek.width}%` }}
          />
        )}
        {marks
          .filter((m) => m.row < 3)
          .map((mark) => (
            <RaceMark
              key={mark.id}
              className="season-mark"
              type={onRace ? 'button' : undefined}
              role={onRace ? undefined : 'img'}
              tabIndex={onRace ? undefined : 0}
              onClick={onRace ? () => onRace(mark.id) : undefined}
              title={`${mark.title} · ${dateLabel(mark.date, dateWithYear)}`}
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
      {containsToday && (
        <p className="season-timeline-today" aria-hidden="true">
          <span
            data-edge={edgeOf(currentWeek.todayLeft)}
            style={{ '--today-left': `${currentWeek.todayLeft}%` } as CSSProperties}
          >
            Today
          </span>
        </p>
      )}
      <p className="season-timeline-dates">
        <span>{dateLabel(timeline.firstDay, dateWithYear)}</span>
        <span>{dateLabel(timeline.lastDay, dateWithYear)}</span>
      </p>
      <p className="season-timeline-legend">
        <span data-role="build">Base, build or peak</span>
        <span data-role="taper">Taper</span>
        <span data-role="recovery">Recovery</span>
        {selected && <span className="selected-key">Selected week</span>}
      </p>
      {(marks.length > 0 || timeline.phaseBands.length > 0) && (
        <TimelineIndex
          bands={timeline.phaseBands}
          marks={marks}
          dense={dense}
          onRace={onRace}
          onPhase={onPhase}
          selectedRaceId={selectedRaceId}
        />
      )}
    </div>
  );
}

function TimelineIndex({
  bands,
  marks,
  dense,
  onRace,
  onPhase,
  selectedRaceId,
}: {
  bands: ReturnType<typeof seasonTimeline>['phaseBands'];
  marks: TimelineRace[];
  dense: boolean;
  onRace?: (id: string) => void;
  onPhase?: (id: string) => void;
  selectedRaceId?: string;
}) {
  return (
    <details className="timeline-index">
      <summary>
        {marks.length} {marks.length === 1 ? 'race' : 'races'} · {bands.length}{' '}
        {bands.length === 1 ? 'phase' : 'phases'} · {dense ? 'Show all dates' : 'Show dates'}
      </summary>
      {marks.map((m) => {
        const name = `${m.priority ? racePriorityLabels[m.priority] + ' · ' : ''}${m.title} · ${dateLabel(m.date, dateWithYear)}`;
        return onRace ? (
          <button
            key={m.id}
            type="button"
            aria-current={m.id === selectedRaceId || undefined}
            onClick={() => onRace(m.id)}
          >
            {name}
          </button>
        ) : (
          <p key={m.id}>{name}</p>
        );
      })}
      {bands.map((m) => {
        const name = `${m.name} · ${dateLabel(m.startDate, dateWithYear)} – ${dateLabel(m.endDate, dateWithYear)}`;
        return onPhase ? (
          <button key={m.id} type="button" onClick={() => onPhase(m.id)}>
            {name}
          </button>
        ) : (
          <p key={m.id}>{name}</p>
        );
      })}
    </details>
  );
}
