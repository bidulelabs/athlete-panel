import { distance, useWorkspace } from '@athlete-panel/ui';
import {
  intervalLabel,
  intervalPath,
  type PacingEvidence,
  type ProposalDetails,
  type RacePlan,
} from '@athlete-panel/contracts';

export function Instructions({ title, steps }: { title: string; steps: RacePlan['pacing'] }) {
  const { data } = useWorkspace();
  const units = data.profile?.units ?? 'metric';
  const items = steps.map((s, i) => (
    <li key={i}>
      {s.name && s.name + ' · '}
      {distance(s.fromMeters, units)} – {distance(s.toMeters, units)} · {s.effort}
    </li>
  ));
  return (
    <div>
      <strong>{title}</strong>
      {items.length ? <ul>{items.slice(0, 3)}</ul> : <p>No pacing instructions</p>}
      {items.length > 3 && (
        <details>
          <summary>Show remaining {items.length - 3} sections</summary>
          <ul>{items.slice(3)}</ul>
        </details>
      )}
    </div>
  );
}

export function ProposalSplitEvidence({
  evidence,
  plan,
  raceLabel,
}: {
  evidence: PacingEvidence;
  plan: Extract<ProposalDetails['changes'][number], { entity: 'racePlan' }> | undefined;
  raceLabel: (id: string) => string;
}) {
  const { envelope } = useWorkspace();
  const enabled = envelope.plugins.some((p) => p.id === 'race-analysis' && p.enabled);
  return (
    <section className="proposal-recordings" aria-label="Pacing evidence">
      <article>
        <h3>Pacing for {raceLabel(evidence.targetRaceId)}</h3>
        <p>Source · {raceLabel(evidence.sourceRaceId)}</p>
        <ul>
          {evidence.sections.map((s, i) => {
            const entry = { ...s, stamp: evidence.stamp };
            return (
              <li key={i}>
                {enabled ? (
                  <a
                    href={intervalPath(evidence.sourceRaceId, entry)}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Inspect {intervalLabel(entry)}
                  </a>
                ) : (
                  intervalLabel(entry)
                )}
              </li>
            );
          })}
        </ul>
        {plan && (
          <>
            <Instructions title="Before" steps={plan.before?.pacing ?? []} />
            <Instructions title="Proposed" steps={plan.after?.pacing ?? []} />
            {!plan.before && plan.after?.briefing && (
              <div>
                <strong>New race briefing</strong>
                <p>{plan.after.briefing}</p>
              </div>
            )}
          </>
        )}
      </article>
    </section>
  );
}
