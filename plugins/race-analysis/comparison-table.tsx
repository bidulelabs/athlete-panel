import { Flag, Watch } from 'lucide-react';
import type { ComparisonRow } from '@athlete-panel/contracts';
import { clock, type TraceUnits } from './trace-display';

export function formatted(
  row: Pick<ComparisonRow, 'unit' | 'metric'>,
  v: number | null,
  u: TraceUnits,
) {
  if (v === null) return '—';
  switch (row.unit) {
    case 's':
      return clock(v);
    case 's/km':
      return u.value('pace', v) + u.labels.pace;
    case 'm/h':
      return u.value('vertical', v) + ' ' + u.labels.vertical;
    case 'm':
      return /ascent|descent/i.test(row.metric)
        ? u.value('elevation', v) + ' ' + u.labels.elevation
        : u.distance(v);
    default:
      return Number(v.toFixed(1)) + ' ' + row.unit;
  }
}
const sign = (n: number) => (n < 0 ? '−' : n > 0 ? '+' : '');
export function deltaText(row: ComparisonRow, units: TraceUnits, word = false) {
  if (row.delta === null) return '—';
  const magnitude = formatted(row, Math.abs(row.delta), units);
  return word
    ? magnitude + (row.delta === 0 ? ' unchanged' : row.delta < 0 ? ' faster' : ' slower')
    : sign(row.delta) + magnitude;
}
export function Values({ row, u }: { row: ComparisonRow; u: TraceUnits }) {
  const lead = row.metric === 'official' && row.delta !== null;
  return (
    <>
      <td>{formatted(row, row.baseline, u)}</td>
      <td>{formatted(row, row.value, u)}</td>
      <td data-faster={(lead && row.delta! < 0) || undefined}>
        {lead ? sign(row.delta!) + deltaText(row, u, true) : deltaText(row, u)}
        {row.percent !== null && (
          <small>
            {sign(row.percent)}
            {Number(Math.abs(row.percent).toFixed(1))}%
          </small>
        )}
      </td>
    </>
  );
}
export function Measurements({
  rows,
  labels,
  u,
  main = false,
}: {
  rows: ComparisonRow[];
  labels: string[];
  u: TraceUnits;
  main?: boolean;
}) {
  return (
    <table className="rc-table" aria-label={main ? 'Time sources' : 'Measurements'}>
      <thead>
        <tr>
          <th scope="col">{main ? 'Time source' : 'Measurement'}</th>
          <th scope="col">
            {labels[0]} <span>· baseline</span>
          </th>
          <th scope="col">{labels[1]}</th>
          <th scope="col">
            Change <span>vs {labels[0]}</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.metric} data-lead={(main && row.metric === 'official') || undefined}>
            <th scope="row">
              {row.metric === 'official' ? <Flag /> : row.metric === 'watch' ? <Watch /> : null}
              {row.source}
              {!main && (
                <small>
                  {row.basis}
                  {row.exclusion && ' · ' + row.exclusion}
                </small>
              )}
            </th>
            <Values row={row} u={u} />
          </tr>
        ))}
      </tbody>
    </table>
  );
}
