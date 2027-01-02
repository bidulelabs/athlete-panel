'use client';

/**
 * The figure frame the Charts page draws every section in: its caption, legend, chart and the
 * same numbers in a table. A plugin contributing a `charts-section` draws in the same frame,
 * so a contributed section and a built-in one read as one page rather than two.
 */
export { ChartFigure, periodText, weekLabel, type LegendItem } from '../chart-figure';
