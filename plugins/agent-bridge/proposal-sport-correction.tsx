'use client';
import { ArrowRight, ChevronRight } from 'lucide-react';
import {
  sportSelectionLabel,
  sportTypeLabel,
  type ProposalReviewAction,
  type Workout,
} from '@athlete-panel/contracts';
import { dateLabel, duration, distance, useWorkspace } from '@athlete-panel/ui';
import { WorkoutPrescription, WorkoutSource, WorkoutStatus } from '../training/public/client';
import { sportBreakdown, type MetricTotal } from '../training/public/shared';
import type { ProposalReviewItems } from './proposal-approval';
import { proposalDateOptions } from './proposal-presentation';

type Correction = Extract<ProposalReviewAction, { kind: 'sportCorrection' }>;

export function SportCorrectionRow({
  before,
  after,
  date,
  action,
}: {
  before: Workout;
  after: Workout;
  date: string | null;
  action: Correction;
}) {
  const { data } = useWorkspace();
  const units = data.profile?.units ?? 'metric';
  const result = before.completion!;
  const measurements = (w: Pick<Workout, 'durationSeconds' | 'distanceMeters'>) =>
    [duration(w.durationSeconds), w.distanceMeters != null && distance(w.distanceMeters, units)]
      .filter(Boolean)
      .join(' · ');
  return (
    <details className="proposal-diff proposal-correction" data-type="workout" data-action="update">
      <summary className="proposal-diff-summary">
        <span className="proposal-row-copy">
          <span className="proposal-row-heading">
            <span className="proposal-diff-title">{before.title}</span>
            <WorkoutStatus workout={before} />
          </span>
          <span className="correction-sports">
            <span className="sr-only">Before </span>
            {sportSelectionLabel(before)}
            <ArrowRight size={14} aria-hidden="true" />
            <strong>
              <span className="sr-only">After </span>
              {sportSelectionLabel(after)}
            </strong>
          </span>
          <span className="proposal-diff-facts">
            {date && dateLabel(date, proposalDateOptions)} · Planned {measurements(before)}
          </span>
          <span className="correction-result">
            <WorkoutSource workout={before} /> {measurements(result)}
            {result.rpe != null && <span>RPE {result.rpe}/10</span>}
          </span>
          {result.status === 'partial' && (
            <span className="proposal-diff-facts">
              Reason · {result.reason || 'Private, unchanged'}
            </span>
          )}
        </span>
        <ChevronRight className="proposal-row-chevron" size={16} aria-hidden="true" />
      </summary>
      <div className="correction-details">
        <p>
          Recorded {dateLabel(result.performedDate, proposalDateOptions)}.{' '}
          {!result.activityId && after.completion?.activityId
            ? 'The Garmin link is shown separately.'
            : action.recording
              ? 'The recording stays linked and still counts as ' +
                sportSelectionLabel(action.recording) +
                '.'
              : 'Planned and manual totals follow the corrected sport.'}
        </p>
        <p>The sport correction keeps the plan, status, feedback, notes and files intact.</p>
        {before.steps.length > 0 && <WorkoutPrescription steps={before.steps} units={units} />}
      </div>
    </details>
  );
}

function time(metric?: MetricTotal) {
  if (!metric) return '0m';
  return metric.value === null
    ? 'Unknown'
    : duration(metric.value) + (metric.missingCount ? '+' : '');
}

// Only show contributions from the corrections in this group. A linked result
// retains its own sport and appears once, including when a filter is active.
export function CorrectionTotals({ changes }: { changes: ProposalReviewItems }) {
  const corrections = changes.flatMap((c) =>
    c.reviewAction?.kind === 'sportCorrection' && c.entity === 'workout' && c.before && c.after
      ? [
          {
            before: c.before,
            after: c.after,
            recording: c.reviewAction.recording,
          },
        ]
      : [],
  );
  // A new link replaces manual time. The saved projection has no new
  // recording classification to use for a sport subtotal.
  if (
    !corrections.length ||
    corrections.some((c) => !c.before.completion?.activityId && c.after.completion?.activityId)
  )
    return null;
  const breakdown = (side: 'before' | 'after') =>
    sportBreakdown(
      corrections.map((c) => c[side]),
      corrections.map((c) => ({
        ...c.before.completion!,
        sport: c.recording?.sport ?? c[side].sport,
        sportSubgroup: c.recording ? c.recording.sportSubgroup : c[side].sportSubgroup,
      })),
    );
  const before = breakdown('before'),
    after = breakdown('after');
  const keys = new Set([...before, ...after].map((s) => s.sportSubgroup ?? s.sport));
  return (
    <div className="correction-totals">
      <table>
        <caption>Sport totals · Corrections shown</caption>
        <thead>
          <tr>
            <th scope="col">Sport</th>
            <th scope="col">Planned</th>
            <th scope="col">Recorded</th>
          </tr>
        </thead>
        <tbody>
          {[...keys].map((key) => {
            const match = (row: (typeof before)[number]) =>
              (row.sportSubgroup ?? row.sport) === key;
            const old = before.find(match),
              next = after.find(match);
            return (
              <tr key={key}>
                <th scope="row">{sportTypeLabel(key)}</th>
                {(['planned', 'actual'] as const).map((field) => {
                  const from = time(old?.[field].durationSeconds),
                    to = time(next?.[field].durationSeconds);
                  return (
                    <td key={field}>
                      {from}
                      {to !== from && (
                        <>
                          {' '}
                          → <strong>{to}</strong>
                        </>
                      )}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
      <p>Groups include their subgroups. Linked recordings keep their recorded sport.</p>
    </div>
  );
}
