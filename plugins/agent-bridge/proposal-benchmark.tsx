import type { BenchmarkResults, ProposalDetails, ProposalReview } from '@athlete-panel/contracts';
import { protocolLabel } from '../training/public/shared';

const signed = (n: number) => (n > 0 ? '+' : '') + n;
function Summary({ results: r, label }: { results: BenchmarkResults; label: string }) {
  const latest = r.attempts.find((a) => a.ref.attemptId === r.latestId);
  const change = r.change;
  return (
    <p>
      <strong>
        {label} · {latest ? latest.value + ' ' + latest.unit : 'No eligible result'}
      </strong>
      {change?.delta != null && (
        <>
          {' '}
          · {signed(change.delta)} {change.unit}
          {change.percent !== null ? ' (' + signed(change.percent) + '%)' : ''} from previous
        </>
      )}
    </p>
  );
}
function Evidence({ results, label }: { results: BenchmarkResults; label: string }) {
  if (!results.attempts.length) return null;
  return (
    <details>
      <summary>
        {label} · {results.attempts.length}
      </summary>
      {results.attempts.map((a) => (
        <p key={a.ref.attemptId}>
          <a target="_blank" rel="noreferrer" href={a.ownerPath}>
            {a.date} · {a.source} · {a.coverage}
          </a>{' '}
          · v{a.ref.protocolVersion} · {a.value ?? 'Unknown'} {a.unit}
          {a.exclusion && ' · Excluded · ' + a.exclusion}
        </p>
      ))}
    </details>
  );
}
export function ProposalBenchmark({
  changes,
  preview,
}: {
  changes: ProposalDetails['changes'];
  preview: NonNullable<ProposalReview['benchmark']>;
}) {
  const item = changes.find((c) => c.entity === 'benchmark');
  if (!item?.after || !('protocols' in item.after)) return null;
  const b = item.after;
  const old = item.before && 'protocols' in item.before ? item.before : undefined;
  const previous = old?.protocols.at(-1);
  const revised = previous && old!.protocols.length !== b.protocols.length;
  const dates = changes
    .flatMap((c) =>
      c.entity === 'workout' &&
      c.after &&
      'schedule' in c.after &&
      c.after.schedule.kind === 'independent'
        ? [c.after.schedule.date]
        : [],
    )
    .sort();
  const changed = b.links.find((l) => !old?.links.some((s) => s.attemptId === l.attemptId));
  const { before, after } = preview;
  const same = before && after && JSON.stringify(before) === JSON.stringify(after);
  return (
    <section className="proposal-context" aria-label="Benchmark evidence">
      <h3>{b.name} · Benchmark</h3>
      {revised && (
        <p>
          Current protocol · v{old!.protocols.length} · {protocolLabel(previous)}
        </p>
      )}
      <p>
        {revised ? 'New protocol' : 'Protocol'} · v{b.protocols.length} ·{' '}
        {protocolLabel(b.protocols.at(-1)!)}
      </p>
      {dates.length > 0 && <p>Schedule tests on {dates.join(', ')}</p>}
      {changed?.source.confirmedClimb && (
        <p>
          <strong>Confirm the same climb, start, finish and direction before applying.</strong>
        </p>
      )}
      {before && <Summary label={same ? 'Result unchanged' : 'Before'} results={before} />}
      {after && !same && <Summary label="After" results={after} />}
      {before && (
        <Evidence label={same ? 'Supporting attempts' : 'Before this change'} results={before} />
      )}
      {after && !same && <Evidence label="After this change" results={after} />}
      <p>Profile settings and FTP stay unchanged.</p>
    </section>
  );
}
