import type { OutcomeSummary } from '@athlete-panel/contracts';
import { objectiveDeltaLabel, objectiveNumber } from '../training/public/shared';

export function ProposalOutcome({ result: r }: { result?: OutcomeSummary }) {
  if (!r) return null;
  const n = (v: number | null) => (v === null || !r.unit ? 'Unknown' : objectiveNumber(v, r.unit));
  return (
    <section className="proposal-context proposal-weekly" aria-label="Objective outcome">
      <h3>
        {r.title} · {r.status}
      </h3>
      {r.unit && (
        <p>
          Baseline {n(r.baseline)} · Target {r.target} · Follow-up {n(r.followUp?.value ?? null)}{' '}
          {r.actualChange && <>· Change {objectiveDeltaLabel(r.actualChange)}</>}
        </p>
      )}
      <p>
        {r.rule} {r.eligible} eligible · {r.excluded} excluded
      </p>
      {r.limitations.map((t) => (
        <p key={t}>{t}</p>
      ))}
      <div className="proposal-weekly-links">
        <a href={r.ownerPath} target="_blank" rel="noreferrer">
          Objective
        </a>
        {r.baselinePath && (
          <a href={r.baselinePath} target="_blank" rel="noreferrer">
            Baseline
          </a>
        )}
        {r.followUp && (
          <a href={r.followUp.ownerPath} target="_blank" rel="noreferrer">
            Follow-up · {r.followUp.date}
          </a>
        )}
        {r.comparisonPath && (
          <a href={r.comparisonPath} target="_blank" rel="noreferrer">
            Compare recordings
          </a>
        )}
      </div>
    </section>
  );
}
