import { useMemo, useState } from 'react';
import { Button } from '@athlete-panel/ui';
import {
  splitPageSize,
  type RaceInterval,
  type RecordingTraces,
  type RaceSplitsResult,
  type RecordedSplit,
  type SplitPreset,
  type SplitComparison,
} from '@athlete-panel/contracts';
import { calculateSplits } from './recorded-splits';
import { clock, type TraceUnits } from './trace-display';
import './split-panel.css';

const presets = {
  km: '1 km',
  '5km': '5 km',
  mile: '1 mile',
  halves: 'Halves',
  terrain: 'Terrain',
} as const;
const kinds = {
  distance: 'Split',
  half: 'Half',
  climb: 'Climb',
  descent: 'Descent',
  runnable: 'Runnable',
  unknown: 'No grade',
};
const signed = (seconds: number) =>
  seconds === 0 ? 'Even' : (seconds < 0 ? '−' : '+') + clock(Math.abs(seconds));
const ordinal = (id: string) => id.split('-')[1];

function slope(label: string, pair: SplitComparison | null, units: TraceUnits) {
  return (
    <p>
      {label} ·{' '}
      {pair ? (
        <>
          #{ordinal(pair.firstId)} to #{ordinal(pair.lastId)} ·{' '}
          {units.value('pace', pair.firstValue)} → {units.value('pace', pair.lastValue)}
          {units.labels.pace} moving · {pair.direction}
        </>
      ) : (
        'No comparable pair with moving time'
      )}
    </p>
  );
}

function Bands({ result, units }: { result: RaceSplitsResult; units: TraceUnits }) {
  return (
    <details className="split-bands">
      <summary>Gradient breakdown</summary>
      <div className="split-band">
        <span>Grade</span>
        <span />
        <span>Distance</span>
        <span>Elapsed</span>
      </div>
      {result.bands.map((b) => {
        const label =
          b.band === null
            ? 'Unavailable'
            : b.fromPercent === null
              ? 'Below −20%'
              : b.toPercent === null
                ? '≥ 20%'
                : b.fromPercent + ' to <' + b.toPercent + '%';
        return (
          <div key={label} className="split-band">
            <strong>{label}</strong>
            <i aria-hidden>
              <i style={{ width: (b.distanceMeters / result.measuredMeters) * 100 + '%' }} />
            </i>
            <span>{units.distance(b.distanceMeters)}</span>
            <span>{clock(b.elapsedSeconds)}</span>
          </div>
        );
      })}
      <p>
        Grade uses net elevation over roughly 50 m. Sustained slopes need 150 m and 6 m of change.
        Short interruptions can join two slopes. Gaps and missing distance count as unavailable
        time. Runnable describes the profile only. It cannot tell us how technical the ground was or
        whether you walked.
      </p>
    </details>
  );
}

function Row({
  row,
  units,
  selected,
  open,
}: {
  row: RecordedSplit;
  units: TraceUnits;
  selected: boolean;
  open: () => void;
}) {
  const { stats, kind, meanGradePercent: grade, verticalMetersPerMovingHour: vertical } = row;
  const label = kinds[kind] + ' ' + ordinal(row.id);
  const change = row.elapsedChangeSeconds;
  return (
    <button type="button" className="split-row" aria-pressed={selected} onClick={open}>
      <span>
        <strong>{label}</strong>
        <small>
          {row.partial ? 'Partial · ' : ''}
          {units.distance(row.toMeters - row.fromMeters)}
          {stats.gaps ? ' · Gap' : !row.complete ? ' · Incomplete' : ''}
        </small>
      </span>
      <span>
        <small className="split-mobile">Elapsed</small>
        {clock(stats.elapsedSeconds)}
        <small>Total {clock(row.cumulativeElapsedSeconds)}</small>
      </span>
      <span>
        <small className="split-mobile">Moving pace</small>
        {units.value('pace', row.movingPaceSecondsPerKm)}
        {row.movingPaceSecondsPerKm !== null && units.labels.pace}
        <small>
          {vertical !== null
            ? units.value('vertical', vertical) + ' ' + units.labels.vertical
            : stats.stoppedSeconds
              ? clock(stats.stoppedSeconds) + ' stopped'
              : ' '}
        </small>
      </span>
      <span>
        <small className="split-mobile">Elevation</small>
        {stats.ascentMeters === null ? (
          '—'
        ) : (
          <>
            ↑{units.value('elevation', stats.ascentMeters)} ↓
            {units.value('elevation', stats.descentMeters)} {units.labels.elevation}
          </>
        )}
        <small>
          {grade === null ? 'No grade' : (grade > 0 ? '+' : '') + grade.toFixed(1) + '%'}
        </small>
      </span>
      <span>
        <small className="split-mobile">Mean HR</small>
        {units.value('heartRate', stats.sensors?.heartRateBpm.mean ?? null)}
        <small>bpm</small>
      </span>
      <span>
        <small className="split-mobile">{kind === 'distance' ? 'Change' : 'End'}</small>
        {kind !== 'distance'
          ? units.distance(row.toMeters)
          : change === null
            ? '—'
            : signed(change)}
        <small>{row.previousId ? 'vs #' + ordinal(row.previousId) : ' '}</small>
      </span>
    </button>
  );
}

function PacingSummary({ result, units }: { result: RaceSplitsResult; units: TraceUnits }) {
  const { halves: half, preset } = result;
  return (
    <div className="split-insight" aria-live="polite">
      {half ? (
        <>
          <strong>
            Second half {half.direction}
            {half.change !== 0 && ' by ' + clock(Math.abs(half.change))}
          </strong>{' '}
          · {clock(half.firstValue)} → {clock(half.lastValue)} elapsed over{' '}
          {units.distance(half.firstDistanceMeters)} each
        </>
      ) : (
        'Half comparison unavailable. Both recorded halves need continuous distance and timing.'
      )}
      {preset === 'terrain' && (
        <>
          {slope('Climbs', result.climbs, units)}
          {slope('Descents', result.descents, units)}
        </>
      )}
    </div>
  );
}
export function SplitPanel({
  trace,
  units,
  trail,
  range,
  inspect,
}: {
  trace: RecordingTraces;
  units: TraceUnits;
  trail: boolean;
  range?: RaceInterval;
  inspect: (interval: RaceInterval) => void;
}) {
  const [preset, setPreset] = useState<SplitPreset>(() =>
    trail && trace.recording.coverage?.series.elevation
      ? 'terrain'
      : units.unit === 'mi'
        ? 'mile'
        : 'km',
  );
  const [page, setPage] = useState(1);
  const result = useMemo(() => calculateSplits(trace, preset, true, page), [trace, preset, page]);

  if (!result.totalRows)
    return (
      <p className="trace-empty">
        Splits need recorded distance. No distance could be measured here.
      </p>
    );
  return (
    <section className="split-panel" aria-label="Recorded splits">
      <header>
        <h3>Recorded splits</h3>
        <div role="group" aria-label="Split length" className="trace-axis">
          {(Object.keys(presets) as SplitPreset[]).map((key) => (
            <button
              type="button"
              key={key}
              aria-pressed={preset === key}
              onClick={() => {
                setPage(1);
                setPreset(key);
              }}
            >
              {presets[key]}
            </button>
          ))}
        </div>
      </header>
      <p>
        {units.distance(result.measuredMeters)} measured
        {result.partialDistance ? ' · Partial distance' : ''} · {clock(result.elapsedSeconds)}{' '}
        elapsed including stops · {result.pauseBasis === 'timer' ? 'Watch timer' : 'Detected stops'}{' '}
        · {result.source} {result.format.toUpperCase()} · v{result.version}
      </p>
      <PacingSummary {...{ result, units }} />
      <div className="split-row split-labels" aria-hidden="true">
        <span>Section</span>
        <span>
          Elapsed<small>Cumulative</small>
        </span>
        <span>
          Moving pace<small>Vertical / stop</small>
        </span>
        <span>
          Gain / loss<small>Mean grade</small>
        </span>
        <span>Mean HR</span>
        <span>{preset === 'terrain' || preset === 'halves' ? 'End' : 'Change'}</span>
      </div>
      {result.rows.map((row) => (
        <Row
          key={row.id}
          row={row}
          units={units}
          selected={
            range?.axis === 'meters' &&
            range.from === row.interval.from &&
            range.to === row.interval.to
          }
          open={() => inspect(row.interval)}
        />
      ))}
      {result.totalRows > splitPageSize && (
        <div className="split-pages">
          <Button variant="ghost" disabled={page === 1} onClick={() => setPage(page - 1)}>
            Previous
          </Button>
          {page} / {Math.ceil(result.totalRows / splitPageSize)}
          <Button variant="ghost" disabled={!result.nextPage} onClick={() => setPage(page + 1)}>
            Next
          </Button>
        </div>
      )}
      <p>
        Select a section to highlight it on the profile.{' '}
        {preset === 'terrain'
          ? 'Vertical speed uses moving hours. Slopes compare the first and last match within a 4:3 length ratio.'
          : preset === 'halves'
            ? 'Halves use the measured track, even for an unfinished race.'
            : 'Change compares elapsed time with the previous full split of similar grade.'}{' '}
        {preset !== 'halves' &&
          'Comparable grades share a band and differ by at most 2 percentage points.'}
      </p>
      <Bands {...{ result, units }} />
    </section>
  );
}
