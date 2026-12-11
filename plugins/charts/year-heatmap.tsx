'use client';

import type { ChartsYearRecap } from '@athlete-panel/contracts';
import { dateLabel, duration } from '@athlete-panel/ui';
import { heatmapCells } from './year-recap-figures';

const weekdayLabels = ['Mon', '', 'Wed', '', 'Fri', '', ''];

export function YearHeatmap({
  year,
  lastDay,
  days,
}: {
  year: number;
  lastDay: string;
  days: ChartsYearRecap['days'];
}) {
  const { cells, months, columns } = heatmapCells(year, lastDay, days);
  return (
    <>
      <div
        className="year-recap-heatmap"
        tabIndex={0}
        role="region"
        aria-label="Hours per day, scrolls sideways"
      >
        <div
          className="year-recap-heatmap-grid"
          role="img"
          aria-label={`Hours per day from 1 January to ${dateLabel(lastDay, { day: 'numeric', month: 'long' })}`}
          style={{ gridTemplateColumns: `28px repeat(${columns}, minmax(11px, 1fr))` }}
        >
          {months.map(({ label, column }) => (
            <span className="year-recap-month" style={{ gridColumn: column + 2 }} key={label}>
              {label}
            </span>
          ))}
          {weekdayLabels.map((label, row) => (
            <span className="year-recap-weekday" style={{ gridRow: row + 2 }} key={row}>
              {label}
            </span>
          ))}
          {cells.map(({ date, column, row, level, durationSeconds }) => (
            <i
              className="year-recap-cell"
              data-level={level}
              style={{ gridColumn: column + 2, gridRow: row + 2 }}
              title={`${dateLabel(date, { weekday: 'short', day: 'numeric', month: 'short' })}: ${durationSeconds ? duration(durationSeconds) : 'no activity'}`}
              key={date}
            />
          ))}
        </div>
      </div>
      <div className="year-recap-legend" aria-hidden="true">
        <span>Less</span>
        {[0, 1, 2, 3, 4].map((level) => (
          <i className="year-recap-cell" data-level={level} key={level} />
        ))}
        <span>More</span>
      </div>
    </>
  );
}
