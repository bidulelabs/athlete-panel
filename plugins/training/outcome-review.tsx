'use client';
import { useEffect, useState } from 'react';
import { ArrowUpRight, CheckCircle2, CircleDashed, TrendingUp, Target } from 'lucide-react';
import { Button, dateLabel, useWorkspace } from '@athlete-panel/ui';
import {
  type ObjectiveReport,
  type TrainingOutcome,
  type PhaseObjectiveView,
} from '@athlete-panel/contracts';
import { objectiveDeltaLabel, objectiveNumber } from './objective-view';
import { describeLimiters } from './reported-feedback';
import { WorkoutEditor } from './editors';
import { Repeat, day } from './benchmark-history';
import { protocolLabel } from './benchmark-results';
import { OutcomeReport } from './outcome-report';
import './outcome-review.css';

export function useTrainingOutcome(row: PhaseObjectiveView, today?: string) {
  const { request, envelope, publicDemo } = useWorkspace();
  const [value, setValue] = useState<TrainingOutcome>();
  const [failed, fail] = useState(false);
  const [retry, again] = useState(0);
  const memory = !publicDemo && envelope.plugins.some((p) => p.id === 'agent-bridge' && p.enabled);
  useEffect(() => {
    let active = true;
    const o = row.objective;
    setValue(undefined);
    fail(false);
    if (!today || today < o.reviewFrom || o.status !== 'active') return;
    request('training', 'training-outcome', {
      version: 1,
      phaseId: o.phaseId,
      objectiveId: o.id,
      objectiveRevision: o.revision,
    })
      .then(async (result) => {
        if (!active) return;
        fail(false);
        setValue(result);
        if (memory) {
          const priorDecisions = await request(
            'agent-bridge',
            'outcome-decisions',
            result.evidence,
          );
          if (active) setValue({ ...result, priorDecisions });
        }
      })
      .catch(() => {
        if (active) fail(true);
      });
    return () => {
      active = false;
    };
  }, [row, today, request, retry, memory]);
  return {
    outcome:
      value?.row.objective.id === row.objective.id &&
      value.row.objective.revision === row.objective.revision
        ? value
        : undefined,
    failed,
    reload: () => again((n) => n + 1),
  };
}

export function OutcomeStatus({ status }: { status: TrainingOutcome['status'] }) {
  const Icon =
    status === 'met'
      ? CheckCircle2
      : status === 'progressing'
        ? TrendingUp
        : status === 'not met'
          ? Target
          : CircleDashed;
  return (
    <span className="outcome-status" data-status={status}>
      <Icon size={15} />
      {status[0]!.toUpperCase() + status.slice(1)}
    </span>
  );
}

function Measures({ result: r }: { result: TrainingOutcome }) {
  const { source, reviewDate, measure: m } = r.row.objective;
  const f = r.followUp;
  if (m.kind === 'qualitative')
    return (
      <div>
        <strong>Qualitative check</strong>
        <p>{m.check}</p>
        {f && <p>Assessment · {dateLabel(f.date)}</p>}
      </div>
    );
  const unit = m.unit;
  const max = Math.max(m.upper ?? m.target, m.baseline ?? 0, f?.value ?? 0, 1);
  function bar(label: string, date: string, n: number | null, display?: string) {
    return (
      <div className="outcome-measure">
        <span>{label}</span>
        <span>{date}</span>
        <i aria-hidden="true">{n !== null && <b style={{ width: (100 * n) / max + '%' }} />}</i>
        <strong>{display ?? (n === null ? 'Unknown' : objectiveNumber(n, unit))}</strong>
      </div>
    );
  }
  return (
    <div>
      <strong>
        {m.direction === 'range'
          ? 'Target range'
          : (m.direction === 'lower' ? 'Lower' : 'Higher') + ' is better'}
      </strong>
      {bar('Baseline', source ? day(source.date) : 'Reported', m.baseline)}
      {bar('Target', day(reviewDate), m.target, r.target)}
      {bar(
        'Follow-up',
        f ? day(f.date) : r.attempts.some((a) => a.exclusion === 'Skipped') ? 'Skipped' : '—',
        f?.value ?? null,
      )}
    </div>
  );
}

function Evidence({
  result: r,
  correct,
}: {
  result: TrainingOutcome;
  correct?: (v?: ObjectiveReport) => void;
}) {
  const { source: s, method } = r.row.objective;
  return (
    <details className="outcome-evidence">
      <summary>
        Evidence &amp; exclusions{' '}
        <span>
          {r.eligible} eligible · {r.excluded} excluded
        </span>
      </summary>
      <div className="outcome-pair">
        <div>
          <strong>Test protocol</strong>
          <p>{method}</p>
          {s?.kind === 'benchmark' && (
            <p>
              {protocolLabel(s.protocol)} · v{s.ref.protocolVersion} · {s.coverage}
            </p>
          )}
        </div>
        <div>
          <strong>Follow-up rule</strong>
          <p>{r.rule}</p>
        </div>
      </div>
      <div className="outcome-count">
        <strong>Attempts</strong> · {r.eligible} of {r.attempts.length} follow-ups eligible
      </div>
      {s && (
        <div className="outcome-entry">
          <span>{day(s.date)}</span>
          <a href={s.ownerPath}>
            {s.title} <ArrowUpRight size={14} />
          </a>
          <span>Accepted baseline</span>
          <strong>
            {r.baseline !== null && r.unit ? objectiveNumber(r.baseline, r.unit) : '—'}
          </strong>
        </div>
      )}
      {r.attempts.map((a) => {
        const report = a.report;
        const label = a.exclusion
          ? 'Excluded'
          : a === r.attempts.find((v) => !v.exclusion)
            ? 'Follow-up'
            : 'Eligible';
        return (
          <div key={a.ref?.attemptId ?? report?.id} className="outcome-entry">
            <span>{day(a.date)}</span>
            {a.ownerPath === r.ownerPath ? (
              <span>Athlete report</span>
            ) : (
              <a href={a.ownerPath}>
                {a.title} <ArrowUpRight size={14} />
              </a>
            )}
            <span>{label}</span>
            <span>
              {a.exclusion ?? (
                <>
                  <strong>
                    {a.value !== null && r.unit ? objectiveNumber(a.value, r.unit) : a.assessment}
                  </strong>{' '}
                  · {a.coverage}
                </>
              )}
            </span>
            {report && correct && (
              <Button
                variant="link"
                aria-label={'Correct test on ' + a.date}
                onClick={() => correct(report)}
              >
                Correct
              </Button>
            )}
          </div>
        );
      })}
      {r.comparisonPath && (
        <a href={r.comparisonPath}>
          Compare recorded attempts <ArrowUpRight size={14} />
        </a>
      )}
      {r.attendance && (
        <p>
          Workouts · {r.attendance.from} to {r.attendance.to} · {r.attendance.partial} partial ·{' '}
          {r.attendance.skipped} skipped · {r.attendance.missing} missing
        </p>
      )}
      {correct && r.attempts.length > 0 && (
        <Button variant="outline" onClick={() => correct()}>
          Record follow-up
        </Button>
      )}
      <p>Only comparable tests measure change. Attendance and feedback give context.</p>
    </details>
  );
}
export function OutcomeReview({
  result: r,
  reload,
}: {
  result: TrainingOutcome;
  reload: () => void;
}) {
  const { data } = useWorkspace();
  const [edit, setEdit] = useState<{ outcome: TrainingOutcome; previous?: ObjectiveReport }>();
  const [retest, setRetest] = useState<TrainingOutcome>();
  const { source, phaseRevision, measure } = r.row.objective;
  const benchmark =
    source?.kind === 'benchmark'
      ? data.benchmarks.find((b) => b.id === source.ref.benchmarkId)
      : null;
  const { remaining, attendance, experience } = r;
  const stale = phaseRevision !== r.phaseRevision || r.row.evidenceStatus === 'changed';
  const label =
    measure.kind === 'measurable' && measure.baseline === null
      ? 'Baseline missing'
      : remaining?.value
        ? objectiveNumber(remaining.value, remaining.unit) +
          (measure.kind === 'measurable' && measure.direction === 'range'
            ? ' outside range'
            : (measure.kind === 'measurable' && measure.direction === 'lower'
                ? ' above'
                : ' below') + ' target')
        : r.status === 'met'
          ? 'Target met'
          : measure.kind === 'qualitative'
            ? 'Your assessment'
            : !r.followUp
              ? 'No comparable follow-up'
              : 'No measured change';
  const report = experience?.note ?? (experience && describeLimiters(experience.limiters));
  return (
    <section className="outcome-review" aria-label="Objective outcome">
      <div className="outcome-pair">
        <Measures result={r} />
        <div>
          <strong className="outcome-conclusion">{stale ? 'Reassessment needed' : label}</strong>
          {r.actualChange && (
            <p>
              Actual change <strong>{objectiveDeltaLabel(r.actualChange)}</strong> · Intended change{' '}
              {objectiveDeltaLabel(r.row.delta)}
            </p>
          )}
          {r.limitations.map((text) => (
            <p className="outcome-limit" key={text}>
              {text}
            </p>
          ))}
        </div>
      </div>
      <div className="outcome-context">
        {attendance && (
          <span>
            {attendance.completed > 0 && attendance.completed === attendance.planned ? (
              <CheckCircle2 size={15} />
            ) : (
              <CircleDashed size={15} />
            )}
            <strong>
              {attendance.completed} of {attendance.planned}
            </strong>{' '}
            workouts complete
          </span>
        )}
        {report && experience && (
          <a href={experience.ownerPath}>
            <strong>Your feedback</strong> “{report}”
          </a>
        )}
      </div>
      {r.priorDecisions?.map((d) => (
        <a key={d.proposalId} href={'/agent?proposal=' + d.proposalId}>
          {d.reassess
            ? 'Evidence changed · Reassess earlier decision'
            : d.differentCoverage
              ? 'Earlier decision used a different set of evidence'
              : 'View coaching decision'}{' '}
          <ArrowUpRight size={14} />
        </a>
      ))}
      <div className="outcome-actions">
        <Evidence
          result={r}
          correct={
            stale || source?.kind === 'benchmark'
              ? undefined
              : (previous) => setEdit({ outcome: r, previous })
          }
        />
        {!stale &&
          (benchmark ? (
            <Repeat benchmark={benchmark} outcomeEvidence={r.evidence} />
          ) : (
            source?.kind !== 'benchmark' && (
              <>
                {!r.attempts.length && (
                  <Button variant="outline" onClick={() => setEdit({ outcome: r })}>
                    Record follow-up
                  </Button>
                )}
                <Button variant="outline" onClick={() => setRetest(r)}>
                  Review retest <ArrowUpRight size={14} />
                </Button>
              </>
            )
          ))}
      </div>
      {edit !== undefined && (
        <OutcomeReport
          {...edit}
          onClose={() => {
            setEdit(undefined);
            reload();
          }}
        />
      )}
      {retest && (
        <WorkoutEditor
          defaultDate={retest.today}
          retest={retest}
          onClose={() => setRetest(undefined)}
        />
      )}
    </section>
  );
}
