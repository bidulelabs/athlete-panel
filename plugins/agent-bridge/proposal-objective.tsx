import type { ObjectivePreview, PhaseObjective } from '@athlete-panel/contracts';
import { dateLabel } from '@athlete-panel/ui';
import { Target, Footprints } from 'lucide-react';
import {
  objectiveDeltaLabel,
  objectiveNumber,
  objectiveTarget,
  protocolLabel,
} from '../training/public/shared';
import './proposal-objective.css';

function baseline({ measure: m }: PhaseObjective) {
  return m.kind === 'qualitative'
    ? 'Qualitative check'
    : m.baseline === null
      ? 'Awaiting measurement'
      : objectiveNumber(m.baseline, m.unit) + ' baseline';
}
function description(o: PhaseObjective) {
  const { source: s, race: r } = o;
  return {
    Objective: o.title,
    Status: o.status,
    'First day': o.startDate,
    'Review from': o.reviewFrom,
    'Review date': o.reviewDate,
    Baseline: baseline(o),
    Target: objectiveTarget(o.measure),
    'Test protocol': o.method,
    'Why this objective': o.rationale || 'None',
    'Supporting evidence': s
      ? s.title +
        ' · ' +
        s.date +
        (s.kind === 'benchmark'
          ? ' · ' + protocolLabel(s.protocol) + ' · v' + s.ref.protocolVersion + ' · ' + s.coverage
          : s.feedback
            ? ' · Feedback'
            : ' · Workout')
      : 'None',
    Race: r ? r.title + ' · ' + r.date : 'None',
  };
}
export function ProposalObjective({ preview }: { preview: ObjectivePreview }) {
  const { objective: o, delta, ownerPath, eligibility, evidenceStatus } = preview.after;
  const previous = preview.before?.objective;
  const s = o.source;
  const before = previous && description(previous);
  const after = description(o);
  const fields = Object.keys(after) as (keyof typeof after)[];
  const changed = before ? fields.filter((k) => before[k] !== after[k]) : [];
  const sourceChanged = previous && JSON.stringify(previous.source) !== JSON.stringify(s);
  return (
    <section className="proposal-objective" aria-label="Training objectives">
      <h3>
        Training objectives <span>1 objective</span>
      </h3>
      <div className="objective-proposal-title">
        <Target size={16} /> Objective <strong>{o.title}</strong>
        <span>{o.status === 'retired' ? 'Retire' : previous ? 'Update' : 'Create'}</span>
      </div>
      <a href={ownerPath} target="_blank" rel="noreferrer">
        {preview.phaseName} · Review{' '}
        {dateLabel(o.reviewDate, { day: 'numeric', month: 'short', year: 'numeric' })}
      </a>
      <p className="proposal-objective-target">
        <strong>
          {baseline(o)} → {after.Target}
          {o.measure.kind === 'measurable' ? ' target' : ''}
        </strong>{' '}
        {objectiveDeltaLabel(delta)}
      </p>
      {changed.map((k) => (
        <div key={k} className="objective-change">
          <strong>{k}</strong>
          <p>Before · {before![k]}</p>
          <p>After · {after[k]}</p>
        </div>
      ))}
      {sourceChanged && (
        <p>The accepted source or its revision will change. Check the baseline and protocol.</p>
      )}
      {preview.before?.evidenceStatus === 'changed' && (
        <p>Evidence changed · {preview.before.eligibility}</p>
      )}
      {!previous && evidenceStatus === 'changed' && <p>{eligibility}</p>}
      {!changed.includes('Test protocol') && (
        <>
          <h4>Test protocol</h4>
          <p>{o.method}</p>
        </>
      )}
      {s?.kind === 'benchmark' && (
        <p>
          {protocolLabel(s.protocol)} · v{s.ref.protocolVersion} · {s.coverage}
        </p>
      )}
      {o.race && <p>Race · {after.Race}</p>}
      {s && (
        <a className="objective-link" href={s.ownerPath} target="_blank" rel="noreferrer">
          <Footprints size={16} />
          {s.title} · {dateLabel(s.date, { day: 'numeric', month: 'short', year: 'numeric' })}
          {s.kind === 'workout' && s.feedback ? ' · Feedback' : ''}
        </a>
      )}
      {o.rationale && !changed.includes('Why this objective') && (
        <details>
          <summary>Why this objective</summary>
          <p>{o.rationale}</p>
        </details>
      )}
      <details>
        <summary>Dates and exact records</summary>
        <p>
          Starts {o.startDate} · Review {o.reviewFrom} – {o.reviewDate}
        </p>
        <p>{eligibility} No calendar changes.</p>
        <pre>{JSON.stringify({ before: previous ?? null, after: o }, null, 2)}</pre>
      </details>
    </section>
  );
}
