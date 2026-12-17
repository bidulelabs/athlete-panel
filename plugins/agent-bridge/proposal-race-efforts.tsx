'use client';
import { dateLabel, distance, duration, elevation, useWorkspace } from '@athlete-panel/ui';
import type { RaceEffortOutcome } from '@athlete-panel/contracts';

type FinishEstimate = RaceEffortOutcome['estimateBefore'];

const finishText = (estimate: FinishEstimate) =>
  estimate
    ? `${duration(estimate.seconds)} (${duration(estimate.lowSeconds)} to ${duration(estimate.highSeconds)})`
    : 'No estimate';

function RaceEffortCard({ outcome }: { outcome: RaceEffortOutcome }) {
  const { data } = useWorkspace();
  const units = data.profile?.units ?? 'metric';
  const headingId = `proposal-race-efforts-${outcome.eventId}`;
  return (
    <article className="proposal-scenario" aria-labelledby={headingId}>
      <h4 id={headingId}>{outcome.raceTitle}</h4>
      <p className="proposal-scenario-assumption">
        {dateLabel(outcome.raceDate, { day: 'numeric', month: 'long', year: 'numeric' })}
      </p>
      <table className="proposal-scenario-table">
        <thead>
          <tr>
            <th scope="col">Past effort</th>
            <th scope="col">Date</th>
            <th scope="col">Distance</th>
            <th scope="col">Climb</th>
            <th scope="col">Moving time</th>
            <th scope="col">Terrain</th>
          </tr>
        </thead>
        <tbody>
          {outcome.efforts.map((effort, index) => (
            <tr key={`${index}-${effort.title}`}>
              <th scope="row">
                {effort.action === 'add' ? 'Add' : 'Remove'}: {effort.title}
                {effort.activityTitle !== null && (
                  <small>From {effort.activityTitle || 'the activity'}</small>
                )}
              </th>
              <td>
                {effort.date
                  ? dateLabel(effort.date, { day: 'numeric', month: 'short', year: 'numeric' })
                  : '—'}
              </td>
              <td>{distance(effort.distanceMeters, units)}</td>
              <td>
                {effort.ascentMeters === null ? 'Unknown' : elevation(effort.ascentMeters, units)}
              </td>
              <td>{duration(effort.movingSeconds)}</td>
              <td>{effort.terrain} of 5</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="proposal-scenario-assumption">
        Finish estimate now: {finishText(outcome.estimateBefore)}
      </p>
      <p className="proposal-scenario-assumption">
        Finish estimate after applying: {finishText(outcome.estimateAfter)}
      </p>
      {outcome.estimateReason && (
        <div className="proposal-scenario-notice" role="status">
          <strong>No estimate after applying</strong>
          <p>{outcome.estimateReason}</p>
        </div>
      )}
    </article>
  );
}

export function RaceEffortOutcomes({ outcomes }: { outcomes: RaceEffortOutcome[] }) {
  return (
    <section
      className="proposal-context"
      aria-label="Past efforts proposed for the finish estimate"
    >
      <h3>Past efforts for the finish estimate</h3>
      <p>
        Athlete Panel reads the route of each activity on your server and keeps a copy, as when you
        choose an Effort source on the Course tab. The assistant only chose the activities, their
        names, moving times and terrain. This change cannot be undone here: remove a past effort
        from the Course tab of the race.
      </p>
      {outcomes.map((outcome) => (
        <RaceEffortCard key={outcome.eventId} outcome={outcome} />
      ))}
    </section>
  );
}
