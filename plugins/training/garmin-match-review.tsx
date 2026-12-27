'use client';

import { useId, useState, type ReactNode } from 'react';
import { Columns2, Link2, LockKeyhole } from 'lucide-react';
import { sportSelectionLabel } from '@athlete-panel/contracts';
import { Button, Modal, SportIcon, dateLabel, distance, elevation } from '@athlete-panel/ui';
import { formatDateInTimeZone } from './dates';
import { completionDuration, WorkoutStatusBadge } from './completion-state';
import {
  chooseGarminMatch,
  type GarminMatch,
  type GarminMatchChoice,
  type GarminCandidate,
  type GarminMeasurements,
} from './garmin-matches';
import './garmin-match-review.css';

type Display = { units: 'metric' | 'imperial'; timeZone: string };
type Props = Display & {
  row: GarminMatch;
  onChoice: (choice: GarminMatchChoice | null) => void;
  /** A host may show its approved correction here and supply the resulting sport on the next read. */
  sportControl?: ReactNode;
};

const exclusions = {
  linked: 'Already linked to another workout',
  claimed: 'Selected for another workout in this draft',
  sport: 'Does not match the workout sport',
};

function day(date: string) {
  return dateLabel(date, { weekday: 'short', day: 'numeric', month: 'short' });
}

function start(activity: GarminCandidate, timeZone: string) {
  const instant = new Date(activity.startedAt);
  const localDay = formatDateInTimeZone(instant, timeZone);
  const clock = instant.toLocaleTimeString('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
  });
  if (localDay !== activity.localDate)
    return `Garmin ${day(activity.localDate)} · ${day(localDay)} ${clock} (${timeZone})`;
  return `${day(activity.localDate)} · ${clock}`;
}

function measurements(value: GarminMeasurements, units: Display['units']) {
  return [
    value.durationSeconds == null ? 'Duration unknown' : completionDuration(value.durationSeconds),
    value.distanceMeters == null ? 'Distance unknown' : distance(value.distanceMeters, units),
    value.elevationMeters == null
      ? 'Ascent unknown'
      : elevation(value.elevationMeters, units) + ' ascent',
  ];
}

function delta(value: number | null, format: (value: number) => string) {
  if (value === null) return null;
  if (value === 0) return 'Same as log';
  return `${value > 0 ? '+' : '−'}${format(Math.abs(value))} vs log`;
}

type CompareProps = Display & {
  row: GarminMatch;
  onSelect: (recording: GarminCandidate) => void;
  onClose: () => void;
};

function Compare({ row, units, timeZone, onSelect, onClose }: CompareProps) {
  const field = (title: string, render: (c: GarminCandidate) => ReactNode) => (
    <tr>
      <th scope="row">{title}</th>
      {row.candidates.map((c) => (
        <td key={c.id}>{render(c)}</td>
      ))}
    </tr>
  );
  return (
    <Modal open wide focusHeading title="Compare Garmin activities" onClose={onClose}>
      <div className="dialog-body garmin-compare">
        <h3>
          {row.title} · {day(row.plannedDate)}
        </h3>
        <p>
          {sportSelectionLabel(row.planned)}
          {sportSelectionLabel(row.planned) !== sportSelectionLabel(row.finalSport) &&
            ' → ' + sportSelectionLabel(row.finalSport)}
          {' · '}
          {measurements(row.planned, units).join(' · ')}
        </p>
        {row.manual && (
          <p>
            Manual log · {day(row.date)} · {measurements(row.manual, units).join(' · ')}
          </p>
        )}
        <div
          role="region"
          aria-label="Garmin activity comparison"
          tabIndex={0}
          className="garmin-compare-scroll"
        >
          <table>
            <thead>
              <tr>
                <th scope="col">Garmin</th>
                {row.candidates.map((c) => (
                  <th key={c.id} scope="col">
                    {c.title || 'Garmin activity'}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {field('Local start', (c) => start(c, timeZone))}
              {field('Sport', sportSelectionLabel)}
              {field('Duration', (c) => (
                <>
                  {measurements(c, units)[0]}
                  <small>{delta(c.durationDifferenceSeconds, completionDuration)}</small>
                </>
              ))}
              {field('Distance', (c) => (
                <>
                  {measurements(c, units)[1]}
                  <small>{delta(c.distanceDifferenceMeters, (m) => distance(m, units))}</small>
                </>
              ))}
              {field('Ascent', (c) =>
                c.elevationMeters == null ? 'Unknown' : elevation(c.elevationMeters, units),
              )}
              {field('Match', (c) =>
                c.exclusion ? (
                  exclusions[c.exclusion]
                ) : (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    aria-label={`Choose ${c.title} · ${start(c, timeZone)}`}
                    onClick={() => onSelect(c)}
                  >
                    {row.selected?.id === c.id ? 'Selected' : 'Choose'}
                  </Button>
                ),
              )}
            </tbody>
          </table>
        </div>
        <p className="garmin-read-only">
          <LockKeyhole size={14} aria-hidden="true" />
          Garmin measurements are read-only.
        </p>
        <div className="dialog-actions">
          <Button type="button" variant="outline" onClick={onClose}>
            Back to review
          </Button>
        </div>
      </div>
    </Modal>
  );
}

function rationale(row: GarminMatch) {
  if (row.status === 'stale')
    return 'This choice is no longer available. Review the recordings again or skip the match.';
  if (!row.candidates.length) return 'No Garmin activities found for this sport on this day.';
  const count = row.candidates.filter((c) => !c.exclusion).length;
  if (!count)
    return row.candidates.some((c) => c.exclusion === 'sport')
      ? 'Check the workout sport before choosing a recording.'
      : 'These recordings are already in use. No link is included.';
  const countLabel = count === 1 ? 'One match' : `${count} matches`;
  return `${countLabel} for ${sportSelectionLabel(row.finalSport)} on ${day(row.date)}.`;
}

function CandidateList({
  row,
  name,
  units,
  timeZone,
  choose,
}: Display & {
  row: GarminMatch;
  name: string;
  choose: (candidate: GarminCandidate) => void;
}) {
  if (!row.candidates.length) return null;
  return (
    <fieldset>
      <legend className="sr-only">Choose an activity for {row.title}</legend>
      {row.candidates.map((c) => (
        <label key={c.id}>
          <input
            type="radio"
            name={name}
            value={c.id}
            checked={row.selected?.id === c.id}
            disabled={!!c.exclusion}
            onChange={() => choose(c)}
          />
          <span>
            <strong>{c.title || 'Garmin activity'}</strong>
            <small>
              {start(c, timeZone)} · {sportSelectionLabel(c)}
            </small>
            {c.exclusion && <small className="garmin-exclusion">{exclusions[c.exclusion]}</small>}
          </span>
          <span className="garmin-measures">
            {measurements(c, units).map((m) => (
              <span key={m}>{m}</span>
            ))}
          </span>
        </label>
      ))}
    </fieldset>
  );
}

function Replacement({ row, units }: Pick<Props, 'row' | 'units'>) {
  const { selected, manual } = row;
  if (!selected) return null;
  const next = measurements(selected, units);
  return (
    <div className="garmin-replacement" role="status">
      <strong>
        <Link2 size={15} aria-hidden="true" />
        {manual ? 'Garmin replaces the manual measurements' : 'Planned → Completed'}
      </strong>
      {manual && (
        <>
          <p>
            {measurements(manual, units).map((value, i) => (
              <span key={value}>
                {value} → {next[i]}
              </span>
            ))}
          </p>
          <p>Status, reason, RPE, notes and feedback stay with the workout.</p>
        </>
      )}
      <p>
        {manual
          ? 'The week already includes this recording. Linking removes the extra manual entry.'
          : 'This recording already counts towards the week’s actual time.'}
      </p>
    </div>
  );
}

export function GarminMatchReview({ row, onChoice, units, timeZone, sportControl }: Props) {
  const name = useId();
  const [comparing, setComparing] = useState(false);
  const skipped = row.status === 'skipped';
  const log = row.manual;
  function choose(c: GarminCandidate) {
    onChoice(chooseGarminMatch(row, c));
    setComparing(false);
  }
  return (
    <section className="garmin-match" aria-labelledby={name}>
      <div className="garmin-match-heading">
        <div>
          <div className="garmin-match-date">
            <SportIcon sport={row.planned.sport} size={16} />
            {sportSelectionLabel(row.planned)} · {day(row.plannedDate)}
            <WorkoutStatusBadge status={log?.status ?? 'planned'} />
          </div>
          <h3 id={name}>{row.title}</h3>
        </div>
        {row.status !== 'excluded' && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => onChoice(skipped ? null : chooseGarminMatch(row, null))}
          >
            {skipped ? 'Revisit' : 'Skip match'}
          </Button>
        )}
      </div>
      <dl>
        <dt>Planned</dt>
        <dd>{measurements(row.planned, units).join(' · ')}</dd>
        {log && (
          <>
            <dt>Manual log</dt>
            <dd>
              {row.date !== row.plannedDate && day(row.date) + ' · '}
              {measurements(log, units).join(' · ')}
            </dd>
          </>
        )}
      </dl>
      {log && (log.reason || log.rpe != null) && (
        <p>
          {[log.reason, log.rpe != null ? `RPE ${log.rpe}/10` : ''].filter(Boolean).join(' · ')}
        </p>
      )}
      {skipped ? (
        <p role="status">Match left out. No activity will be linked.</p>
      ) : (
        <>
          <div className="garmin-match-heading">
            <h4>{row.candidates.length === 1 ? 'Garmin activity' : 'Garmin activities'}</h4>
            {row.candidates.length > 0 && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                aria-haspopup="dialog"
                onClick={() => setComparing(true)}
              >
                <Columns2 size={15} aria-hidden="true" />
                Compare
              </Button>
            )}
          </div>
          <p role="status">{rationale(row)}</p>
          {sportControl}
          <CandidateList row={row} name={name} units={units} timeZone={timeZone} choose={choose} />
          <Replacement row={row} units={units} />
          {comparing && (
            <Compare
              row={row}
              units={units}
              timeZone={timeZone}
              onSelect={choose}
              onClose={() => setComparing(false)}
            />
          )}
        </>
      )}
    </section>
  );
}
