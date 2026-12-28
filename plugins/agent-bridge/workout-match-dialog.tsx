'use client';
import { useEffect, useRef, useState } from 'react';
import {
  Button,
  dateLabel,
  dateTimeLabel,
  duration,
  ErrorMessage,
  requestId,
  useAction,
  useWorkspace,
} from '@athlete-panel/ui';
import type {
  ProposalDetails,
  ProposalReview,
  ProposalSummary,
  WorkoutMatchChoice,
  WorkoutMatchPreview,
} from '@athlete-panel/contracts';
import { GarminMatchReview } from '../training/public/client';
import { ProposalFooter, useProposalApply } from './proposal-apply';
import type { ProposalReceipt } from './proposal-dialog';
import { RejectSelection } from './rejection';
import { matchEdits, matchesReview, matchScope } from './workout-match-review';
import {
  FilteredScope,
  ProposalBrowser,
  ProposalDates,
  useProposalFilter,
} from './proposal-browser';
import { namesById } from './proposal-weeks';
import { describeTypes } from './proposal-presentation';
import './workout-match-dialog.css';

type Props = {
  proposal: ProposalDetails;
  onClose: () => void;
  onDecision: (saved: ProposalDetails) => void;
  onApplied: (saved: ProposalReceipt) => void;
  onReject?: (current: ProposalSummary) => void;
};
type Choices = WorkoutMatchChoice[];
type Checked = { input: Choices; review: ProposalReview; key: string };

function useMatches({ id, digest, expiresAt }: ProposalDetails) {
  const { request } = useWorkspace();
  const [choices, setChoices] = useState<Choices>([]);
  const [checked, setChecked] = useState<Checked>();
  const [error, setError] = useState('');
  const [expired, setExpired] = useState(false);
  useEffect(() => {
    if (!expiresAt) return;
    const timer = setTimeout(
      () => setExpired(true),
      Math.max(0, Date.parse(expiresAt) - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [expiresAt]);
  useEffect(() => {
    let active = true;
    void request('agent-bridge', 'review', { id, digest, workoutChoices: choices })
      .then((review) => {
        if (!active) return;
        if (['revoked', 'expired', 'unavailable'].includes(review.applicability)) {
          setExpired(true);
          setChecked(undefined);
          return;
        }
        if (!matchesReview(id, review, choices)) {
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
  // Keep the candidate controls mounted for keyboard focus, but never expose
  // a previous choice, projection, proof or Apply key during a new check.
  const current = checked?.input === choices && !expired ? checked : undefined;
  const checking = !error && !expired && !current;
  const previous = checking ? checked?.review.workoutMatches?.rows : undefined;
  const rows =
    current?.review.workoutMatches?.rows ??
    previous?.map((row) => ({
      ...row,
      selected: null,
      status: 'choose' as const,
    })) ??
    [];
  return { checked: current, rows, choose, error, refresh, checking, expired };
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
type Scope = ReturnType<typeof matchScope>;
type Filter = ReturnType<typeof useProposalFilter>;

function MatchStatus({ matches, mixed }: { matches: Matches; mixed: boolean }) {
  const { checking, error, checked } = matches;
  if (matches.expired)
    return 'This proposal expired. Reconnect if needed and request a fresh proposal.';
  if (checking) return 'Checking matches…';
  const preview = checked?.review.workoutMatches;
  if (error || !preview) return 'Review unavailable';
  return <SelectionStatus preview={preview} mixed={mixed} />;
}

function SelectionStatus({ preview, mixed }: { preview: WorkoutMatchPreview; mixed: boolean }) {
  const needs = preview.rows.filter((r) => r.status === 'choose').length;
  if (needs) return `Choose or skip ${needs === 1 ? 'one workout' : needs + ' workouts'}.`;
  const count = preview.actions.length;
  if (!count)
    return mixed
      ? 'No links selected. Only the workout edits will be applied.'
      : 'No links selected.';
  if (mixed && count === 1) {
    const selected = preview.rows.find((row) => row.selected)?.selected;
    if (selected)
      return (
        <>
          Garmin · {selected.title || 'Activity'}
          {selected.durationSeconds != null && ' · ' + duration(selected.durationSeconds)}
        </>
      );
  }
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
  filter,
  scope,
  busy,
  clear,
}: {
  proposal: ProposalDetails;
  matches: Matches;
  filter: Filter;
  scope: Scope;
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
        {filter.mixed && <ProposalDates from={scope.from} to={scope.to} />}
        {filter.mixed && checked && (
          <p className="proposal-expiration">
            Apply before {dateTimeLabel(checked.review.expiresAt)}
          </p>
        )}
        {preview && <MatchTimes weeks={preview.weeks} />}
      </section>
      {proposal.warnings.map((w, index) => (
        <p role="status" key={index}>
          {typeof w === 'string' ? w : w.message}
        </p>
      ))}
      {filter.mixed && (
        <section className="match-edits" aria-label="Proposed edits">
          <ProposalBrowser
            filter={filter}
            namesById={namesById(data, proposal.changes)}
            plannedLoad={checked?.review.plannedLoad ?? null}
          />
        </section>
      )}
      {error && !matches.expired && (
        <>
          <ErrorMessage error={error} />
          <Button
            variant="outline"
            onClick={() => {
              clear();
              refresh();
            }}
          >
            Refresh matches
          </Button>
        </>
      )}
      <div
        className="workout-match-rows"
        aria-busy={checking}
        aria-disabled={checking}
        inert={busy}
      >
        {(filter.mixed ? filter.visibleMatches : matches.rows).map((row) => (
          <GarminMatchReview
            key={row.workoutId}
            row={row}
            units={data.profile?.units ?? 'metric'}
            timeZone={data.profile?.timezone ?? 'UTC'}
            onChoice={(choice) => {
              // One server preview at a time. A late request can invalidate a newer proof.
              if (checking || busy) return;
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
  scope: Scope,
) {
  const { checked, checking, refresh } = matches;
  const preview = checked?.review.workoutMatches;
  const { count } = scope;
  const action = useAction();
  const apply = useProposalApply();
  const sending = useRef(false);
  const busy = checking || action.busy || apply.uncertain;
  const disabled =
    busy ||
    !count ||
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
          summary: scope.summary,
          count,
          undoable: true,
          from: scope.from,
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
export function WorkoutMatchDialog(props: Props) {
  const edits = matchEdits(props.proposal);
  if (!edits)
    return (
      <div className="dialog-body" role="alert">
        This review is incomplete. Request a fresh proposal.
      </div>
    );
  return <MatchReview {...props} edits={edits} />;
}

function MatchReview({
  proposal,
  onClose,
  onApplied,
  onDecision,
  onReject,
  edits,
}: Props & { edits: NonNullable<ReturnType<typeof matchEdits>> }) {
  const [reject, setReject] = useState(false);
  const matches = useMatches(proposal);
  const { checked, refresh } = matches;
  const preview = checked?.review.workoutMatches;
  const scope = matchScope(edits, preview);
  const { count } = scope;
  const filter = useProposalFilter(edits, edits.length ? matches.rows : undefined);
  const hidden =
    filter.hidden && checked
      ? describeTypes(edits.filter((edit) => !filter.visible.includes(edit)))
      : '';
  const rejection = {
    ...proposal,
    affectedCount: count,
    dateBounds: { from: scope.from ?? null, to: scope.to ?? null },
  };
  const { disabled, submit, action, apply } = useMatchSubmission(
    { proposal, onClose, onApplied },
    matches,
    scope,
  );
  return (
    <>
      {reject && (
        <RejectSelection
          items={[rejection]}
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
        filter={filter}
        scope={scope}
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
          {hidden && <>{hidden} · </>}
          <MatchStatus matches={matches} mixed={filter.mixed} />
        </p>
        {checked && <FilteredScope filter={filter} count={count} />}
        <div className="dialog-actions">
          <Button
            className="button proposal-reject"
            variant="ghost"
            disabled={action.busy || proposal.demoSample || matches.expired || matches.checking}
            onClick={() => (onReject ? onReject(rejection) : setReject(true))}
          >
            Reject proposal
          </Button>
          <Button variant="outline" disabled={action.busy} onClick={onClose}>
            Review later
          </Button>
          <Button className="button primary" disabled={disabled} onClick={submit}>
            {applyLabel(action.busy, preview ? count : 0)}
          </Button>
        </div>
      </ProposalFooter>
    </>
  );
}
