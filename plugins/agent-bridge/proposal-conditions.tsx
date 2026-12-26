import type { ProposalDetails, ProposalReview } from '@athlete-panel/contracts';
import { observationText } from '../activity-records/public/shared';
export function ProposalConditions({
  changes,
  page,
}: {
  changes: ProposalDetails['changes'];
  page?: ProposalReview['conditions'];
}) {
  const item = changes.find((c) => c.entity === 'condition');
  if (!item) return null;
  const record = item.after ?? item.before;
  return (
    <section className="proposal-context" aria-label="Condition report evidence">
      <h3>
        Athlete report · {record?.date} · {record?.target.kind}
      </h3>
      {page && (
        <>
          <a href={page.ownerPath} target="_blank" rel="noreferrer">
            Review the source effort
          </a>
          {page.device && (
            <p>
              Device · {page.device.min}–{page.device.max} °C · {page.device.samples} readings ·{' '}
              {page.device.gapCount} gaps
            </p>
          )}
          {page.observations
            .filter((o) => o.source !== 'report')
            .map((o) => (
              <p key={o.id}>
                Estimated air · {o.source} · {observationText(o.values)}
              </p>
            ))}
          {page.warnings.map((w) => (
            <p key={w}>{w}</p>
          ))}
        </>
      )}
      <p>Before · {item.before ? observationText(item.before.values) : 'No report'}</p>
      <p>After · {item.after ? observationText(item.after.values) : 'Remove report'}</p>
      <p>Device readings, air estimates and feedback stay unchanged.</p>
    </section>
  );
}
