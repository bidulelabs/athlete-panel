'use client';

import type { ChartsYearRecap } from '@athlete-panel/contracts';
import { dateLabel, duration } from '@athlete-panel/ui';
import { useState, useLayoutEffect, useRef } from 'react';
import { heatmapCells } from './year-recap-figures';

const weekdayLabels = ['Mon', '', 'Wed', '', 'Fri', '', ''];

function moveDay(key: string, index: number, last: number) {
  const moves: Record<string, number> = {
    ArrowLeft: index - 7,
    ArrowRight: index + 7,
    ArrowDown: index + 1,
    ArrowUp: index - 1,
    Home: 0,
    End: last,
  };
  return moves[key];
}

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
  const viewport = useRef<HTMLDivElement>(null);
  const readout = useRef<HTMLParagraphElement>(null);
  function revealReadout() {
    readout.current?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
  }
  const [picked, setPicked] = useState<string>();
  const active = cells.reduce((last, day, i) => (day.level > 0 ? i : last), -1);
  const pickedIndex = cells.findIndex((day) => day.date === picked);
  const index = pickedIndex >= 0 ? pickedIndex : active >= 0 ? active : cells.length - 1;
  const selected = cells[index];
  useLayoutEffect(() => {
    const container = viewport.current;
    const cell = container?.querySelector<HTMLElement>('button[aria-pressed="true"]');
    if (!container || !cell) return;
    const x = cell.getBoundingClientRect().left - container.getBoundingClientRect().left;
    if (!picked || x < 32 || x + cell.offsetWidth > container.clientWidth)
      container.scrollLeft += x - container.clientWidth / 2;
  }, [selected?.date, picked]);
  if (!selected) return null;
  const label = (cell: typeof selected) =>
    `${dateLabel(cell.date, { weekday: 'short', day: 'numeric', month: 'short' })}: ${cell.durationSeconds ? duration(cell.durationSeconds) : cell.level ? 'duration unknown' : 'no activity'}`;
  return (
    <>
      <div
        className="year-recap-heatmap"
        ref={viewport}
        role="region"
        aria-label="Hours per day, scrolls sideways"
      >
        <div
          className="year-recap-heatmap-grid"
          role="group"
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
          {cells.map((cell, i) => (
            <button
              type="button"
              aria-label={label(cell)}
              aria-pressed={i === index}
              tabIndex={i === index ? 0 : -1}
              onFocus={(event) => {
                // A pointer focuses before click. Scrolling here would move
                // the button out from under a finger before the tap lands.
                if (event.currentTarget.matches(':focus-visible')) revealReadout();
              }}
              onClick={() => {
                setPicked(cell.date);
                revealReadout();
              }}
              onKeyDown={(event) => {
                const target = moveDay(event.key, i, cells.length - 1);
                if (target === undefined) return;
                event.preventDefault();
                const day = cells[target];
                if (!day) return;
                setPicked(day.date);
                viewport.current
                  ?.querySelectorAll('button')
                  [target]?.focus({ preventScroll: true });
              }}
              className="year-recap-cell"
              data-level={cell.level}
              style={{ gridColumn: cell.column + 2, gridRow: cell.row + 2 }}
              title={label(cell)}
              key={cell.date}
            />
          ))}
        </div>
      </div>
      <p ref={readout} aria-live="polite" className="year-recap-readout">
        {label(selected)}
      </p>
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
