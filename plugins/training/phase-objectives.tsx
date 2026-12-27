'use client';
import { useState, useEffect } from 'react';
import {
  Button,
  ErrorMessage,
  dateLabel,
  useAction,
  useConfirm,
  useWorkspace,
} from '@athlete-panel/ui';
import type { ObjectivePage, Period, PhaseObjectiveView } from '@athlete-panel/contracts';
import { ChevronDown, Footprints, Target, Edit3, Plus } from 'lucide-react';
import { objectiveNumber, objectiveTarget, objectiveDeltaLabel } from './objective-view';
import { useTrainingOutcome, OutcomeStatus, OutcomeReview } from './outcome-review';
import { ObjectiveEditor } from './objective-editor';
import { protocolLabel } from './benchmark-results';
import { mutate } from './editors';
import './objectives.css';

function Details({
  row,
  today,
  onRevise,
  retire,
}: {
  row: PhaseObjectiveView;
  today?: string;
  onRevise?: () => void;
  retire?: () => void;
}) {
  const { objective: o, delta, evidenceStatus, eligibility } = row;
  const { source, measure: m } = o;
  const { outcome, failed, reload } = useTrainingOutcome(row, today);
  return (
    <details className={outcome ? 'phase-objective has-outcome' : 'phase-objective'}>
      <summary>
        <Target size={16} />{' '}
        <span>
          Objective
          {outcome &&
            ' · Review ' +
              dateLabel(o.reviewDate, { day: 'numeric', month: 'short', year: 'numeric' })}
        </span>
        <strong>{o.title}</strong>
        {outcome ? (
          <OutcomeStatus status={outcome.status} />
        ) : (
          evidenceStatus === 'changed' && <span>Evidence changed</span>
        )}
        <ChevronDown size={16} />
      </summary>
      {failed && (
        <Button variant="outline" onClick={reload}>
          Retry loading outcome
        </Button>
      )}
      {outcome ? (
        <OutcomeReview result={outcome} reload={reload} />
      ) : (
        <>
          <dl className="objective-values">
            {m.kind === 'measurable' && (
              <div>
                <dt>Baseline</dt>
                <dd>
                  {m.baseline === null ? (
                    <small>Awaiting measurement</small>
                  ) : (
                    objectiveNumber(m.baseline, m.unit)
                  )}
                </dd>
              </div>
            )}
            <div>
              <dt>{m.kind === 'measurable' ? 'Target' : 'Qualitative check'}</dt>
              <dd>{m.kind === 'measurable' ? objectiveTarget(m) : <small>{m.check}</small>}</dd>
            </div>
            <div>
              <dt>Review date</dt>
              <dd>
                {dateLabel(o.reviewDate)} <small>{o.reviewDate.slice(0, 4)}</small>
              </dd>
            </div>
          </dl>
          {delta && (
            <p>
              <strong>{objectiveDeltaLabel(delta)}</strong>{' '}
              {m.kind === 'measurable' && m.direction === 'range'
                ? 'to reach the range'
                : 'from baseline'}
            </p>
          )}
          {evidenceStatus === 'changed' && (
            <p role="status">{eligibility} The accepted values are unchanged.</p>
          )}
          <h5>Test protocol</h5>
          <p>{o.method}</p>
          {source?.kind === 'benchmark' && (
            <p>
              {protocolLabel(source.protocol)} · v{source.ref.protocolVersion} · {source.coverage}
            </p>
          )}
          {source && (
            <a href={source.ownerPath}>
              <Footprints size={16} />
              {source.title} ·{' '}
              {dateLabel(source.date, { day: 'numeric', month: 'short', year: 'numeric' })}
              {source.kind === 'workout' && source.feedback ? ' · Feedback' : ''}
            </a>
          )}
        </>
      )}
      {o.race && (
        <p>
          Race · {o.race.title} · {o.race.date}
        </p>
      )}
      <div className="objective-actions">
        <details>
          <summary>Why this objective</summary>
          {o.rationale && <p>{o.rationale}</p>}
          <p>
            Starts {o.startDate} · Review{' '}
            {o.reviewFrom === o.reviewDate ? o.reviewDate : o.reviewFrom + ' – ' + o.reviewDate} ·
            Revision {o.revision}
          </p>
          <p>{eligibility}</p>
        </details>
        {retire && (
          <Button variant="ghost" onClick={retire}>
            Retire
          </Button>
        )}
        {onRevise && (
          <Button variant="outline" onClick={onRevise}>
            <Edit3 size={14} />
            Revise
          </Button>
        )}
      </div>
    </details>
  );
}
export function PhaseObjectives({ phase }: { phase: Period }) {
  const { request, read } = useWorkspace();
  const [page, setPage] = useState<ObjectivePage>();
  const [editing, edit] = useState<ObjectivePage>();
  const [failed, fail] = useState(false);
  const [retry, again] = useState(0);
  const action = useAction();
  const confirm = useConfirm();
  useEffect(() => {
    let active = true;
    request('training', 'objectives', { phaseId: phase.id }).then(
      (p) => {
        if (active) {
          setPage(p);
          fail(false);
        }
      },
      () => {
        if (active) fail(true);
      },
    );
    return () => {
      active = false;
    };
  }, [request, phase.id, read.receivedAt, retry]);
  const current = page?.objectives.find((r) => r.objective.status === 'active');
  const retired = page?.objectives.filter((r) => r.objective.status === 'retired') ?? [];
  async function retire() {
    if (
      !current ||
      !page ||
      !(await confirm(
        'Retire “' + current.objective.title + '”? The accepted values stay in this phase.',
        'Retire',
      ))
    )
      return;
    void action.run(() =>
      mutate(request, [
        {
          action: 'objective.retire',
          id: current.objective.id,
          expectedRevision: current.objective.revision,
          phaseId: phase.id,
          expectedPhaseRevision: page.phaseRevision,
          contextDigest: page.contextDigest,
        },
      ]),
    );
  }
  return (
    <>
      {failed ? (
        <Button variant="outline" onClick={() => again(retry + 1)}>
          Retry loading objectives
        </Button>
      ) : (
        page &&
        (current ? (
          <Details row={current} today={page.today} onRevise={() => edit(page)} retire={retire} />
        ) : (
          <Button variant="ghost" onClick={() => edit(page)}>
            <Plus size={15} />
            Add objective
          </Button>
        ))
      )}
      {retired.length > 0 && (
        <details className="retired-objectives">
          <summary>Retired objectives ({retired.length})</summary>
          {retired.map((r) => (
            <Details key={r.objective.id} row={r} />
          ))}
        </details>
      )}
      <ErrorMessage error={action.error} />
      {editing && (
        <ObjectiveEditor
          phase={phase}
          page={editing}
          onClose={() => {
            edit(undefined);
            again((n) => n + 1);
          }}
        />
      )}
    </>
  );
}
