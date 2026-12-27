'use client';
import { useEffect, useRef, useState } from 'react';
import {
  Button,
  dateLabel,
  duration,
  ErrorMessage,
  requestId,
  useAction,
  useWorkspace,
} from '@athlete-panel/ui';
import type {
  ProposalDetails,
  ProposalReview,
  WorkoutMatchChoice,
  WorkoutMatchPreview,
} from '@athlete-panel/contracts';
import { GarminMatchReview } from '../training/public/client';
import { ProposalFooter, useProposalApply } from './proposal-apply';
import type { ProposalReceipt } from './proposal-dialog';
import { RejectSelection } from './rejection';
import './workout-match-dialog.css';

type Props = {
  proposal: ProposalDetails;
  onClose: () => void;
  onDecision: (saved: ProposalDetails) => void;
  onApplied: (saved: ProposalReceipt) => void;
  onReject?: () => void;
};
type Choices = WorkoutMatchChoice[];
type Checked = { input: Choices; review: ProposalReview; key: string };

function useMatches({ id, digest }: ProposalDetails) {
  const { request } = useWorkspace();
  const [choices, setChoices] = useState<Choices>([]);
  const [checked, setChecked] = useState<Checked>();
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    void request('agent-bridge', 'review', { id, digest, workoutChoices: choices })
      .then((review) => {
        if (!active) return;
        if (review.id !== id || review.applicability !== 'ready' || !review.workoutMatches) {
          throw new Error(review.conflicts[0]?.message ?? 'These matches are no longer available.');
        }
        setChecked({ review, input: choices, key: requestId() });
      })
      .catch((failure: Error) => {
        if (!active) return;
        setChecked(undefined);
        setError(failure.message);
      });
    return () => {
      active = false;
    };
  }, [request, id, digest, choices]);
  function choose(workoutId: string, choice: WorkoutMatchChoice | null) {
    setError('');
    setChoices((prior) => [
      ...prior.filter((c) => c.workoutId !== workoutId),
      ...(choice ? [choice] : []),
    ]);
  }
  function refresh() {
    setError('');
    setChecked(undefined);
    setChoices([]);
  }
  return { checked, choose, error, refresh, checking: !error && checked?.input !== choices };
}

type Week = WorkoutMatchPreview['weeks'][number];
const format = (time: Week['after']) =>
  time.value === null ? 'Unknown' : duration(time.value) + (time.missingCount ? ' known' : '');
function actual(w: Week) {
  return (
    <>
      Actual {format(w.before)} → <b>{format(w.after)}</b>
    </>
  );
}
function MatchTimes({ weeks }: Pick<WorkoutMatchPreview, 'weeks'>) {
  return (
    <section className="workout-match-times" aria-label="Time in shared dates">
      {weeks.map((w) => (
        <div key={w.from}>
          <strong>
            {dateLabel(w.from)} – {dateLabel(w.to)}
          </strong>
          <span>Planned {format(w.planned)}</span>
          <span>{actual(w)}</span>
        </div>
      ))}
    </section>
  );
}

type Matches = ReturnType<typeof useMatches>;

function MatchStatus({ matches }: { matches: Matches }) {
  const { checking, error, checked } = matches;
  if (checking) return 'Checking matches…';
  const preview = checked?.review.workoutMatches;
  if (error || !preview) return 'Review unavailable';
  const needs = preview.rows.filter((r) => r.status === 'choose').length;
  if (needs) return `Choose or skip ${needs === 1 ? 'one workout' : needs + ' workouts'}.`;
  const count = preview.actions.length;
  if (!count) return 'No links selected.';
  const [week] = preview.weeks;
  if (week && preview.weeks.length === 1)
    return (
      <>
        Planned {format(week.planned)} · {actual(week)}
      </>
    );
  return `${count} Garmin ${count === 1 ? 'link' : 'links'} selected. Recordings stay unchanged.`;
}

function MatchBody({
  proposal,
  matches,
  busy,
  clear,
}: {
  proposal: ProposalDetails;
  matches: Matches;
  busy: boolean;
  clear: () => void;
}) {
  const { data } = useWorkspace();
  const { checked, checking, choose, error, refresh } = matches;
  const preview = checked?.review.workoutMatches;
  return (
    <div
      className="dialog-body proposal-review-body"
      tabIndex={0}
      role="region"
      aria-label="Proposal content"
    >
      <section className="proposal-overview">
        {proposal.title && <h3>{proposal.title}</h3>}
        <p className="proposal-summary">{proposal.summary}</p>
        {preview && <MatchTimes weeks={preview.weeks} />}
      </section>
      {error && (
        <>
          <ErrorMessage error={error} />
          <Button variant="outline" onClick={refresh}>
            Refresh matches
          </Button>
        </>
      )}
      <div className="workout-match-rows" aria-busy={checking} inert={busy}>
        {preview?.rows.map((row) => (
          <GarminMatchReview
            key={row.workoutId}
            row={row}
            units={data.profile?.units ?? 'metric'}
            timeZone={data.profile?.timezone ?? 'UTC'}
            onChoice={(choice) => {
              clear();
              choose(row.workoutId, choice);
            }}
          />
        ))}
      </div>
    </div>
  );
}

function useMatchSubmission(
  { proposal, onClose, onApplied }: Pick<Props, 'proposal' | 'onClose' | 'onApplied'>,
  matches: Matches,
) {
  const { checked, checking, refresh } = matches;
  const preview = checked?.review.workoutMatches;
  const count = preview?.actions.length ?? 0;
  const action = useAction();
  const apply = useProposalApply();
  const sending = useRef(false);
  const busy = checking || action.busy || apply.uncertain;
  const disabled =
    busy ||
    !preview?.ready ||
    !preview.proof ||
    !checked?.review.currentContextDigest ||
    proposal.demoSample;
  async function submit() {
    if (disabled || sending.current || !checked || !preview) return;
    sending.current = true;
    await action.run(async () => {
      try {
        const saved = await apply.submit({
          id: proposal.id,
          digest: proposal.digest,
          idempotencyKey: checked.key,
          workoutChoices: checked.input,
          workoutReviewProof: preview.proof,
          reviewedContextDigest: checked.review.currentContextDigest!,
        });
        if (!saved) return;
        onApplied({
          id: saved.id,
          summary: count === 1 ? '1 Garmin activity linked' : `${count} Garmin activities linked`,
          count,
          undoable: true,
          from: preview.weeks[0]?.from,
          review: { id: proposal.id, label: 'View changes' },
        });
        onClose();
      } catch (failure) {
        refresh();
        throw failure;
      }
    });
    sending.current = false;
  }
  return { disabled, submit, action, apply };
}

function applyLabel(busy: boolean, count: number) {
  if (busy) return 'Applying…';
  if (!count) return 'Apply';
  return count === 1 ? 'Apply 1 change' : `Apply all ${count} changes`;
}
export function WorkoutMatchDialog({ proposal, onClose, onApplied, onDecision, onReject }: Props) {
  const [reject, setReject] = useState(false);
  const matches = useMatches(proposal);
  const { checked, refresh } = matches;
  const preview = checked?.review.workoutMatches;
  const count = preview?.actions.length ?? 0;
  const { disabled, submit, action, apply } = useMatchSubmission(
    { proposal, onClose, onApplied },
    matches,
  );
  return (
    <>
      {reject && (
        <RejectSelection
          items={[
            {
              ...proposal,
              affectedCount: count,
              dateBounds: {
                from: preview?.weeks[0]?.from ?? null,
                to: preview?.weeks.at(-1)?.to ?? null,
              },
            },
          ]}
          onClose={() => setReject(false)}
          onRejected={onClose}
          restoreFocus={() =>
            document
              .querySelector<HTMLButtonElement>('.proposal-review-dialog .proposal-reject')
              ?.focus()
          }
        />
      )}
      <MatchBody
        proposal={proposal}
        matches={matches}
        busy={action.busy || apply.uncertain}
        clear={() => action.setError(null)}
      />
      <ProposalFooter
        proposal={proposal}
        onDecision={onDecision}
        onReview={() => {
          refresh();
          apply.reviewAgain();
        }}
        uncertain={apply.uncertain}
        applying={action.busy}
        downloads={false}
      >
        <ErrorMessage error={action.error} />
        <p className="proposal-review-state" role="status">
          <MatchStatus matches={matches} />
        </p>
        <div className="dialog-actions">
          <Button
            className="button proposal-reject"
            variant="ghost"
            disabled={action.busy || proposal.demoSample}
            onClick={onReject ?? (() => setReject(true))}
          >
            Reject proposal
          </Button>
          <Button variant="outline" disabled={action.busy} onClick={onClose}>
            Review later
          </Button>
          <Button className="button primary" disabled={disabled} onClick={submit}>
            {applyLabel(action.busy, count)}
          </Button>
        </div>
      </ProposalFooter>
    </>
  );
}
