'use client';

import type { KeyboardEvent, ReactNode } from 'react';
import {
  addDays,
  dateLabel,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@athlete-panel/ui';

export type LegendItem = { label: string; keyClass: string };

export const weekLabel = (week: { startDate: string; inProgress: boolean }) =>
  `Week of ${dateLabel(week.startDate)}${week.inProgress ? ' (in progress)' : ''}`;

export function periodText(
  periods: ({ weekStart: string } | { startDate: string; endDate: string })[],
) {
  const first = periods[0]!,
    last = periods.at(-1)!;
  const from = 'startDate' in first ? first.startDate : first.weekStart;
  const to = 'endDate' in last ? last.endDate : addDays(last.weekStart, 6);
  return `from ${dateLabel(from)} to ${dateLabel(to, { day: 'numeric', month: 'short', year: 'numeric' })}`;
}

function endMouseHoverOnArrowKey(event: KeyboardEvent<HTMLElement>) {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  (event.target as Element)
    .closest('.recharts-wrapper')
    ?.dispatchEvent(
      new MouseEvent('mouseout', { bubbles: true, relatedTarget: event.currentTarget }),
    );
}

export function ChartFigure({
  title,
  description,
  legend,
  loading,
  chart,
  headers,
  rows,
}: {
  title: string;
  description: ReactNode;
  legend: LegendItem[];
  loading: boolean;
  chart: ReactNode;
  /**
   * The same numbers as the chart, as a table. Optional: a figure that answers at every
   * point it draws, rather than at a handful of buckets, reads its values on the drawing
   * itself and would list a hundred rows nobody asked for.
   */
  headers?: string[];
  rows?: { key: string; cells: ReactNode[] }[];
}) {
  return (
    <figure
      className="charts-figure"
      aria-busy={loading}
      data-loading={loading}
      onKeyDown={endMouseHoverOnArrowKey}
    >
      <figcaption>
        <h3>{title}</h3>
        <p>{description}</p>
      </figcaption>
      <ul className="charts-legend" aria-label="Legend">
        {legend.map((item) => (
          <li key={item.label}>
            <span className={`charts-key ${item.keyClass}`} aria-hidden="true" />
            {item.label}
          </li>
        ))}
      </ul>
      {chart}
      {headers && rows && (
        <details className="charts-values">
          <summary>View values</summary>
          <div className="charts-values-scroll">
            <Table>
              <TableHeader>
                <TableRow>
                  {headers.map((header) => (
                    <TableHead key={header}>{header}</TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row) => (
                  <TableRow key={row.key}>
                    {row.cells.map((cell, index) => (
                      <TableCell key={headers[index]}>{cell}</TableCell>
                    ))}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </details>
      )}
    </figure>
  );
}
