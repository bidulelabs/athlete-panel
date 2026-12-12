'use client';
import { Badge, dateLabel } from '@athlete-panel/ui';
import type { RaceScenarioOutcome } from '@athlete-panel/contracts';

type Cell = RaceScenarioOutcome['rows'][number]['plan'];

function CellText({ cell }: { cell: Cell }) {
  return (
    <>
      <span className={cell.late ? 'proposal-scenario-late' : undefined}>{cell.main}</span>
      {cell.notes?.map((note) => (
        <small key={note.text} className={note.late ? 'proposal-scenario-late' : undefined}>
          {note.text}
        </small>
      ))}
    </>
  );
}

function RaceScenarioCard({ outcome }: { outcome: RaceScenarioOutcome }) {
  const headingId = `proposal-scenario-${outcome.scenarioId}`;
  return (
    <article className="proposal-scenario" aria-labelledby={headingId}>
      <h4 id={headingId}>
        {outcome.name}
        {outcome.outdatedReasons.length > 0 && <Badge variant="outline">Outdated</Badge>}
      </h4>
      <p className="proposal-scenario-assumption">
        {outcome.raceTitle},{' '}
        {dateLabel(outcome.raceDate, { day: 'numeric', month: 'long', year: 'numeric' })}
      </p>
      <p className="proposal-scenario-assumption">{outcome.assumption}</p>
      {outcome.weatherSource && (
        <p className="proposal-scenario-assumption">{outcome.weatherSource}</p>
      )}
      <table className="proposal-scenario-table">
        <thead>
          <tr>
            <th scope="col">
              <span className="sr-only">Measure</span>
            </th>
            <th scope="col">
              Plan today
              <small>{outcome.planAssumption}</small>
            </th>
            <th scope="col">
              This draft
              <small>{outcome.assumption}</small>
            </th>
          </tr>
        </thead>
        <tbody>
          {outcome.rows.map((row, index) => (
            <tr key={`${index}-${row.label}`}>
              <th scope="row">{row.label}</th>
              <td>
                <CellText cell={row.plan} />
              </td>
              <td>
                <CellText cell={row.draft} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <h5>Why it changes</h5>
      {outcome.reasons.length === 0 ? (
        <p className="proposal-scenario-assumption">No change from the plan</p>
      ) : (
        <ul>
          {outcome.reasons.map((reason) => (
            <li key={reason}>{reason}</li>
          ))}
        </ul>
      )}
      {outcome.outdatedReasons.length > 0 && (
        <div className="proposal-scenario-notice" role="status">
          <strong>The plan changed after the assistant drafted this</strong>
          <p>
            {outcome.outdatedReasons.join(' ')} The numbers above use the plan as it is today. You
            can still apply the draft.
          </p>
        </div>
      )}
      {outcome.notices.map(({ kind, title, body }) => (
        <div
          key={kind}
          className={`proposal-scenario-notice${kind === 'missed-cutoffs' ? ' proposal-scenario-danger' : ''}`}
          role="status"
        >
          <strong>{title}</strong>
          <p>{body}</p>
        </div>
      ))}
    </article>
  );
}

export function RaceScenarioOutcomes({ outcomes }: { outcomes: RaceScenarioOutcome[] }) {
  return (
    <section className="proposal-context" aria-label="Race scenarios compared with the plan">
      <h3>Race scenarios compared with the plan</h3>
      <p>
        Athlete Panel worked out these times from your course estimate and your race plan. The
        assistant only chose the effort, weather and stops. Applying adds the scenarios without
        changing your race plan.
      </p>
      {outcomes.map((outcome) => (
        <RaceScenarioCard key={outcome.scenarioId} outcome={outcome} />
      ))}
    </section>
  );
}
