import { sportTypeLabel, type ProposalReview } from '@athlete-panel/contracts';
import { dateLabel, distance, duration, elevation, useWorkspace } from '@athlete-panel/ui';
import type { MetricTotal } from '../training/public/shared';

type Impact = NonNullable<ProposalReview['sportImpact']>;
function metric(m: MetricTotal, format: (value: number) => string) {
  return !m.knownCount || m.value === null
    ? 'unknown'
    : (m.missingCount ? 'at least ' : '') + format(m.value);
}
export function ProposalSportImpact({ impact }: { impact: Impact }) {
  const { data } = useWorkspace();
  const units = data.profile?.units;
  const { current: c } = impact.evidence;
  const dated = (v: string) => dateLabel(v, { day: 'numeric', month: 'short', year: 'numeric' });
  const climb = (v: number) => elevation(v, units);
  function dose(v: Impact['sports'][number]['now']) {
    if (!v.sessions) return 'no sessions';
    return [
      v.sessions + (v.sessions === 1 ? ' session' : ' sessions'),
      metric(v.durationSeconds, duration),
      v.distanceMeters.knownCount && metric(v.distanceMeters, (n) => distance(n, units)),
      v.elevationMeters.knownCount && metric(v.elevationMeters, climb) + ' climbing',
    ]
      .filter(Boolean)
      .join(' · ');
  }
  return (
    <section className="proposal-context proposal-weekly" aria-label="Sport impact">
      <h3>
        Planned by sport · {dateLabel(impact.from)} – {dated(impact.to)}
      </h3>
      {impact.sports.map((s) => (
        <p key={s.sport + String(s.sportSubgroup)}>
          <strong>{sportTypeLabel(s.sportSubgroup ?? s.sport)}</strong> · {dose(s.now)} →{' '}
          {dose(s.afterProposal)}
        </p>
      ))}
      <details>
        <summary>Recorded evidence by sport</summary>
        <div className="proposal-recordings">
          <p>
            {dated(c.from)} – {dated(c.to)} · {impact.evidence.calculationVersion}
          </p>
          {c.sports
            .filter((s) => s.actual.sessions)
            .map((s) => (
              <article key={s.sport + String(s.sportSubgroup) + s.sportResolution}>
                <strong>
                  {sportTypeLabel(s.sportSubgroup ?? s.sport)}
                  {s.sportResolution === 'unresolved' ? ' (unresolved)' : ''}
                </strong>
                <p>
                  {dose(s.actual)} · {metric(s.actual.elevationLossMeters, climb)} descent
                  {s.performedSets?.knownCount
                    ? ' · ' + metric(s.performedSets, String) + ' sets'
                    : ''}
                </p>
                <p>
                  {[
                    s.heartRateSessions !== undefined &&
                      'Heart rate on ' + s.heartRateSessions + ' of ' + s.actual.sessions,
                    s.estimatedTrimp?.knownCount &&
                      metric(s.estimatedTrimp, (n) => String(Math.round(n))) + ' TRIMP',
                    s.reports &&
                      (s.reports.feelings
                        ? s.reports.hard + ' hard of ' + s.reports.feelings + ' reports'
                        : 'No effort reports'),
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
                {s.recordings.map((r) => (
                  <a key={r.source + r.id} href={r.ownerPath} target="_blank" rel="noreferrer">
                    {dateLabel(r.date)} · {r.title ?? 'Session'}
                  </a>
                ))}
              </article>
            ))}
          {!c.sessions && <p>No sessions recorded.</p>}
        </div>
      </details>
    </section>
  );
}
