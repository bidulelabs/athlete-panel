'use client';
import { ProposalConditions } from './proposal-conditions';
import { GroupSummary } from '../activity-records/public/client';
import { ProposalFueling } from './proposal-fueling';
import { ProposalSportImpact } from './proposal-sport-impact';
import { ProposalOutcome } from './proposal-outcome';
import { ProposalWeeklyBasis } from './proposal-weekly-basis';
import { ProposalObjective } from './proposal-objective';
import { ProposalBenchmark } from './proposal-benchmark';
import { ProposalFooter, useProposalApply } from './proposal-apply';
import { WorkoutMatchDialog } from './workout-match-dialog';
import { ImportDialog } from './import-dialog';
import './import.css';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Bot, CalendarDays, Check, Clock3, Layers } from 'lucide-react';
import {
  Alert,
  Badge,
  Button,
  Checkbox,
  ErrorMessage,
  Modal,
  dateLabel,
  dateTimeLabel,
  requestId,
  useAction,
  useWorkspace,
} from '@athlete-panel/ui';
import {
  downloadSummary,
  garminRetrievalLabels,
  coachingDecisionLabels,
  recordedRouteLabel,
  proposalReviewSchema,
  type ProposalReview,
  type ProposalDetails,
  type ProposalSummary,
  type RaceLink,
} from '@athlete-panel/contracts';
import {
  summarizeProposal,
  namesById as namesByIdOf,
  withPlanScheduleDates,
} from './proposal-weeks';
import { isQuickScanChange, ReviewChange } from './proposal-changes';
import {
  FilteredScope,
  ProposalBrowser,
  ProposalDates,
  quickScanWeek,
  useProposalFilter,
} from './proposal-browser';
import { ProposalDayChart, ProposalWeekLoad } from './proposal-week-load-view';
import { isOrdinaryProposal, proposalReviewItems } from './proposal-approval';
import { ProposedFiles, ProposedFileDeletes } from './workout-files';
import { RejectSelection } from './rejection';
import { sessionLabel } from '../training/public/shared';
import {
  activityComparisonPath,
  activityEvidenceRequest,
  raceComparisonPath,
} from '@athlete-panel/contracts';
import { ProposalSplitEvidence, Instructions } from './proposal-split-evidence';
import { ProposalRaceResult, raceResultDiff } from './proposal-race-result';
import { RaceEffortOutcomes } from './proposal-race-efforts';
import { RaceScenarioOutcomes } from './proposal-race-scenarios';
import { changeAction, describeTypes } from './proposal-presentation';
export type ProposalReceipt = {
  id: string;
  summary: string;
  from?: string;
  count: number;
  undoable: boolean;
  review?: { id: string; label: string };
  deletedFiles?: number;
};
export function ProposalLoader({
  id,
  onClose,
  onApplied,
  onReject,
}: {
  id: string;
  onClose: () => void;
  onApplied: (receipt: ProposalReceipt) => void;
  onReject?: (current?: ProposalSummary) => void;
}) {
  const { request } = useWorkspace();
  const reject = onReject && (() => onReject());
  const [details, setDetails] = useState<ProposalDetails | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    setError(null);
    void request('agent-bridge', 'details', { id })
      .then((value) => {
        if (value.id !== id)
          throw new Error('These details belong to a different proposal. Try again.');
        if (active) setDetails(value);
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [id, request, retry]);
  return (
    <Modal
      open
      onClose={onClose}
      title={details?.raceImport ? 'Review race import' : 'Review proposed changes'}
      wide
      titleIcon={<Layers size={21} aria-hidden="true" />}
      className="proposal-review-dialog"
      focusHeading
    >
      {details?.raceImport ? (
        <ImportDialog
          key={details.status}
          proposal={details}
          onDecision={setDetails}
          onClose={onClose}
          onApplied={onApplied}
          onReject={reject}
        />
      ) : details?.workoutMatches && details.status === 'pending' ? (
        <WorkoutMatchDialog
          key={JSON.stringify([details.id, details.digest])}
          proposal={details}
          onDecision={setDetails}
          onClose={onClose}
          onApplied={onApplied}
          onReject={onReject}
        />
      ) : details ? (
        <ProposalDialog
          key={JSON.stringify([details.id, details.digest, details.status])}
          proposal={details}
          onDecision={setDetails}
          onClose={onClose}
          onApplied={onApplied}
          onReject={reject}
        />
      ) : (
        <div className="dialog-body">
          {!error && <p role="status">Loading proposed edits…</p>}
          <ErrorMessage error={error} />
          {error && <Button onClick={() => setRetry((v) => v + 1)}>Retry details</Button>}
        </div>
      )}
    </Modal>
  );
}

function proposedRecordingLabel(
  before: RaceLink | null | undefined,
  after: RaceLink,
  retrieval?: string,
) {
  if (after.sampleId) return 'Keep FIT measurements without a route';
  const route = after.route;
  if (route && before?.route?.assetId === route.assetId) return 'Keep route';
  const label =
    retrieval ?? (route ? 'Import ' + recordedRouteLabel(route.source) : 'No recorded route');
  if (before?.sampleId) return label + ' · Detach previous FIT measurements';
  return before?.route ? label + ' · Detach previous route' : label;
}

export function ProposalDialog({
  proposal,
  onDecision,
  onClose,
  onApplied,
  onReject,
}: {
  proposal: ProposalDetails;
  onDecision: (saved: ProposalDetails) => void;
  onClose: () => void;
  onApplied: (receipt: ProposalReceipt) => void;
  onReject?: () => void;
}) {
  const { request, data, envelope, proposalFeed, navigate, weekStartsOn, publicDemo } =
    useWorkspace();
  const zwoPlugin = envelope.plugins.find((plugin) => plugin.id === 'cycling-zwo-export');
  const zwoEnabled = Boolean(zwoPlugin?.enabled);
  const activity = proposal.activityEvidence;
  const comparison = proposal.comparisonEvidence;
  const evidence = proposal.splitEvidence;
  const pacingPlan = proposal.changes.find((c) => c.entity === 'racePlan');
  const newBriefing = pacingPlan && !pacingPlan.before && pacingPlan.after?.briefing;
  const raceLabel = (id: string) => {
    const event = data.events.find((e) => e.id === id);
    return event ? event.title + ' · ' + event.date : id;
  };
  const raceResult = proposal.changes.find((c) => c.entity === 'raceReview');
  const eventChange = proposal.changes.find((c) => c.entity === 'event');
  const raceEvent = eventChange?.before ? null : eventChange?.after;
  const past = raceEvent?.pastRace;
  const raceAnalysisEnabled = envelope.plugins.some(
    (plugin) => plugin.id === 'race-analysis' && plugin.enabled,
  );
  const resultDiff =
    raceResult?.after &&
    raceResultDiff(raceResult.before, raceResult.after, proposal.withheldResultLinks);
  const lessonLabel = resultDiff?.lessonsOnly
    ? resultDiff.lessons.length === 1
      ? 'lesson'
      : 'lessons'
    : null;
  const describeEdits = (changes: ProposalDetails['changes']) =>
    resultDiff?.answers.length && changes.length === 1
      ? '1 race feedback change'
      : lessonLabel && changes.length === 1
        ? '1 race review'
        : describeTypes(changes);
  const namesById = namesByIdOf(data, proposal.changes);
  const action = useAction();
  const apply = useProposalApply();
  const submitting = useRef(false);
  const [correcting, setCorrecting] = useState(false);
  const applying = action.busy && !correcting;
  const deciding = action.busy || apply.uncertain;
  const [fileDeletes, setFileDeletes] = useState<string[]>([]);
  const [filesConfirmed, setFilesConfirmed] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);
  const [idempotencyKey] = useState(requestId);
  const [review, setReview] = useState<ProposalReview | null>(null);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [reviewVersion, setReviewVersion] = useState(0);
  const [expired, setExpired] = useState(false);
  const [decided, setDecided] = useState(false);
  // Keep the server's conflict explanation when review already identified
  // the decision. Use the local notice only if a later poll discovered it.
  const changedElsewhere = decided && review?.applicability !== 'unavailable';
  const unavailable =
    decided ||
    review?.applicability === 'unavailable' ||
    review?.applicability === 'expired' ||
    review?.applicability === 'revoked';
  useEffect(() => {
    if (deciding || !proposalFeed || proposal.status !== 'pending' || decided) return;
    if (proposalFeed.proposals.some((p) => p.status === 'pending' && p.id === proposal.id)) return;
    let live = true;
    // Search and filters can see newer drafts than the last workspace poll.
    // Even a complete cached page cannot confirm a decision.
    async function check() {
      const result = await request('agent-bridge', 'proposal-inbox', {
        section: 'pending',
        ids: [proposal.id],
      });
      if (!live || result.items.length) return;
      if (proposal.expiresAt && Date.parse(proposal.expiresAt) <= Date.now()) setExpired(true);
      else setDecided(true);
      setConfirmed([]);
      setAcknowledged(false);
    }
    // A transient failure leaves the review open. Application always revalidates.
    void check().catch(() => {});
    return () => {
      live = false;
    };
  }, [deciding, proposalFeed, proposal.id, proposal.status, proposal.expiresAt, decided, request]);
  useEffect(() => {
    if (!review?.expiresAt || !proposal.expiresAt || proposal.expiresAt !== review.expiresAt)
      return;
    const delay = Date.parse(review.expiresAt) - Date.now();
    const timer = setTimeout(
      () => {
        setExpired(true);
        setAcknowledged(false);
      },
      Math.max(0, delay),
    );
    return () => clearTimeout(timer);
  }, [proposal.expiresAt, review?.expiresAt]);
  const pending = proposal.status === 'pending';
  // The review determines the week layout. Replacing a provisional list would
  // discard any row the owner opened while the request was in flight.
  const checking = pending && !review && !reviewError && !apply.uncertain;
  const canCorrect =
    pending && !proposal.demoSample && !unavailable && !expired && !applying && !apply.uncertain;
  const raceEffortCount =
    review?.raceEffortOutcomes?.reduce((total, outcome) => total + outcome.efforts.length, 0) ?? 0;
  const displayChanges = useMemo(
    () => proposalReviewItems(proposal.changes, review?.readyForZwift, proposal.reviewActions),
    [proposal.changes, review?.readyForZwift, proposal.reviewActions],
  );
  const changeCount = displayChanges.length + raceEffortCount + fileDeletes.length;
  const filter = useProposalFilter(displayChanges);
  const ordinary = isOrdinaryProposal(proposal, review);
  const overview = summarizeProposal(displayChanges);
  const reviewApplicable =
    pending &&
    !review?.conflicts.length &&
    (review?.applicability === 'ready' || review?.applicability === 'review-required');
  const deletions = displayChanges.flatMap((c) =>
    c.entity === 'injury' && c.before && !c.after && 'bodyPart' in c.before ? [c.before] : [],
  );
  const [confirmed, setConfirmed] = useState<string[]>([]);
  const canApply = !unavailable && !expired && !proposal.demoSample && reviewApplicable;
  const plannedLoad =
    reviewApplicable && !expired && !unavailable ? (review?.plannedLoad ?? null) : null;
  const quickWeek = quickScanWeek(displayChanges, plannedLoad);
  const outcomes = !review?.objective && !displayChanges.some(isQuickScanChange) && (
    <dl className="proposal-outcomes">
      {(['update', 'create', 'delete'] as const).map((action) => {
        const changes = displayChanges.filter((change) => changeAction(change) === action);
        return (
          changes.length > 0 && (
            <div key={action} className={action === 'delete' ? 'proposal-deletions' : ''}>
              <dt>{{ create: 'Add', update: 'Update', delete: 'Delete' }[action]}</dt>
              <dd>{describeEdits(changes)}</dd>
            </div>
          )
        );
      })}
    </dl>
  );
  const readyToApply =
    canApply &&
    !deciding &&
    changeCount > 0 &&
    (ordinary || acknowledged) &&
    (!review?.attachments?.length || filesConfirmed) &&
    deletions.every((i) => confirmed.includes(i.id));
  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    setAcknowledged(false);
    setConfirmed([]);
    setReview(null);
    setFilesConfirmed(false);
    setFileDeletes([]);
    setReviewError(null);
    if (!pending || apply.uncertain) return;
    void (async () => {
      try {
        const response = await fetch('/api/plugins/agent-bridge/review', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: proposal.id, digest: proposal.digest, weekStartsOn }),
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]),
          cache: 'no-store',
        });
        if (!response.ok) throw new Error('Proposal review could not load. Try again.');
        const result = proposalReviewSchema.parse(await response.json());
        if (result.id !== proposal.id)
          throw new Error('This review belongs to a different proposal. Try again.');
        if (active) setReview(result);
      } catch (error) {
        if (active)
          setReviewError(
            error instanceof Error ? error.message : 'Proposal review could not load.',
          );
      }
    })();
    return () => {
      active = false;
      controller.abort();
    };
  }, [
    proposal.id,
    proposal.digest,
    pending,
    apply.uncertain,
    reviewVersion,
    data.profile?.ftpWatts,
    zwoEnabled,
    weekStartsOn,
  ]);
  return (
    <>
      {rejecting && (
        <RejectSelection
          items={[
            {
              ...proposal,
              affectedCount: changeCount,
              dateBounds: { from: overview.from ?? null, to: overview.to ?? null },
            },
          ]}
          onClose={() => setRejecting(false)}
          onRejected={onClose}
          restoreFocus={() =>
            document
              .querySelector<HTMLButtonElement>('.proposal-review-dialog .proposal-reject')
              ?.focus()
          }
        />
      )}
      <div
        className="dialog-body proposal-review-body"
        tabIndex={0}
        role="region"
        aria-label="Proposal content"
      >
        <section className="proposal-overview" aria-label="Proposal overview">
          {proposal.changes.map((c) => {
            if (c.entity !== 'racePlan' || !c.after) return null;
            const race = data.events.find((r) => r.id === c.after?.eventId);
            return (
              race && (
                <p key={c.id}>
                  {race.title} · {race.date} · Proposed race plan
                </p>
              )
            );
          })}
          <div className="proposal-intro">
            <div className="proposal-intro-copy">
              <div className="proposal-meta">
                {proposal.agentLabel && (
                  <span>
                    <Bot size={16} aria-hidden="true" />
                    {proposal.agentLabel}
                  </span>
                )}
                {overview.from && (
                  <div>
                    <CalendarDays size={15} aria-hidden="true" />
                    <ProposalDates from={overview.from} to={overview.to} />
                  </div>
                )}
              </div>
              {proposal.title && <h3>{proposal.title}</h3>}
              {proposal.summary && <p className="proposal-summary">{proposal.summary}</p>}
              {review && (
                <p className="proposal-expiration">
                  <Clock3 size={14} aria-hidden="true" />
                  Apply before {dateTimeLabel(review.expiresAt)}
                </p>
              )}
            </div>
            {quickWeek && overview.from !== overview.to && <ProposalDayChart load={quickWeek} />}
          </div>
          {quickWeek ? (
            <ProposalWeekLoad load={quickWeek} units={data.profile?.units ?? 'metric'} />
          ) : (
            outcomes
          )}
        </section>
        {reviewApplicable && review?.fueling && (
          <ProposalFueling
            page={review.fueling}
            workout={
              proposal.changes.filter((c) => !c.before).find((c) => c.entity === 'workout')?.after
            }
          />
        )}
        {reviewApplicable && (
          <ProposalOutcome result={review?.outcome ?? review?.weeklyBasis?.outcome} />
        )}
        {reviewApplicable && review?.weeklyBasis && (
          <ProposalWeeklyBasis week={review.weeklyBasis} />
        )}
        {reviewApplicable && review?.sportImpact && (
          <ProposalSportImpact impact={review.sportImpact} />
        )}
        {!pending && (
          <Badge className="badge">{proposal.undoneAt ? 'Undone' : proposal.status}</Badge>
        )}
        {proposal.workoutMatches && proposal.status === 'applied' && !proposal.undoneAt && (
          <p role="status">
            Saved {changeCount} {changeCount === 1 ? 'change' : 'changes'}. To undo the entire
            proposal, open Change history.
          </p>
        )}
        {proposal.warnings?.map((warning, index) => (
          <Alert role="status" className="callout" key={index}>
            {typeof warning === 'string' ? warning : (warning.message ?? JSON.stringify(warning))}
          </Alert>
        ))}
        {!!review?.changedLessonRaces?.length && (
          <section className="proposal-context" aria-label="Changed race lessons">
            <h3>Race lessons changed</h3>
            <p>The agent hadn’t seen these changes. They are already saved.</p>
            <ul>
              {review.changedLessonRaces.map((race) => (
                <li key={race.eventId}>Lesson changed: {race.raceTitle}</li>
              ))}
            </ul>
          </section>
        )}
        {!!review?.contextChanges.length && (
          <section className="proposal-context" aria-label="Changed context">
            <h3>Already changed on your calendar</h3>
            <p>
              The agent hadn’t seen these changes. They are already saved, separate from the
              proposed edits below.
            </p>
            <details>
              <summary>
                {review.contextChanges.length} change{review.contextChanges.length === 1 ? '' : 's'}{' '}
                since the agent read your data
              </summary>
              {withPlanScheduleDates(review.contextChanges).map((change, index) => (
                <ReviewChange
                  change={change}
                  namesById={namesById}
                  caption="When the agent read your data and now"
                  context
                  key={index}
                />
              ))}
            </details>
          </section>
        )}
        {!!review?.attachments?.length && (
          <ProposedFiles
            attachments={review.attachments}
            confirmed={filesConfirmed}
            onConfirm={setFilesConfirmed}
          />
        )}
        {!!review?.fileDeletes?.length && (
          <ProposedFileDeletes
            files={review.fileDeletes}
            selected={fileDeletes}
            onChange={(ids) => {
              setFileDeletes(ids);
              setAcknowledged(false);
            }}
          />
        )}
        {!!review?.raceScenarioOutcomes?.length && (
          <RaceScenarioOutcomes outcomes={review.raceScenarioOutcomes} />
        )}
        {!!review?.raceEffortOutcomes?.length && (
          <RaceEffortOutcomes outcomes={review.raceEffortOutcomes} />
        )}
        {pending &&
          !deciding &&
          deletions.map((i) => (
            <section className="callout" key={i.id}>
              <h3>Delete injury?</h3>
              <strong>
                {i.bodyPart} · Started {dateLabel(i.startDate)}
              </strong>
              <p>
                This will remove the injury record and {i.progress?.length ?? 0} progress updates.
                Your workouts and reported feedback will be preserved.
              </p>
              <label className="checkbox-row">
                <Checkbox
                  checked={confirmed.includes(i.id)}
                  onCheckedChange={(v) =>
                    setConfirmed((ids) =>
                      v === true ? [...ids, i.id] : ids.filter((id) => id !== i.id),
                    )
                  }
                />
                Confirm this injury deletion
              </label>
            </section>
          ))}
        {review?.coachingHistoryChanged && (
          <p role="status">
            Shared coaching history has changed since this proposal was drafted. Check whether the
            decision still fits.
          </p>
        )}
        {proposal.athleteReported && <p>Reported by the athlete · Strength log correction</p>}
        <ProposalConditions changes={proposal.changes} page={review?.conditions} />
        {review?.benchmark && (
          <ProposalBenchmark changes={proposal.changes} preview={review.benchmark} />
        )}
        {proposal.strengthEvidence && (
          <section aria-label="Strength evidence" className="proposal-context">
            <h3>Performed sets · {proposal.strengthEvidence.query.target.name}</h3>
            {proposal.strengthEvidence.sources.map((s) => (
              <p key={s.workoutId}>
                <a href={s.ownerPath} target="_blank" rel="noreferrer">
                  {s.performedDate} · {s.exerciseName}
                </a>{' '}
                · {sessionLabel(s, data.profile?.units === 'imperial')} · Revision {s.revision}
              </p>
            ))}
          </section>
        )}
        {activity && (
          <section className="proposal-recordings" aria-label="Activity evidence">
            <h3>
              Activity comparison v{activity.version} · {activity.query.metric}
            </h3>
            <p>
              {activity.protocol
                ? 'Same benchmark protocol · v' + activity.protocol.attempts[0]!.protocolVersion
                : activity.query.method}{' '}
              · {activity.query.sport}
            </p>
            <GroupSummary evidence={activity} />
            {activity.observations.map((o) => (
              <p key={o.id}>
                {o.date}
                {o.id === activity.query.baselineId ? ' · baseline' : ''} · {o.bounds.from}–
                {o.bounds.to} {o.bounds.axis} ·{' '}
                {o.exclusion ?? (o.value === null ? 'Unavailable' : o.value + ' ' + activity.unit)}
              </p>
            ))}
            {canApply && (
              <a
                target="_blank"
                rel="noreferrer"
                href={activityComparisonPath(activityEvidenceRequest(activity))}
              >
                Inspect activity comparison
              </a>
            )}
          </section>
        )}
        {comparison && (
          <section className="proposal-recordings" aria-label="Comparison evidence">
            <article>
              <h3>
                {pacingPlan ? 'Pacing' : 'Lesson'} for {raceLabel(comparison.targetRaceId)}
              </h3>
              <p>
                Race comparison v{comparison.version} · {comparison.query.metric}
              </p>
              <ul>
                {comparison.query.raceIds.map((id) => (
                  <li key={id}>
                    {raceLabel(id)}
                    {id === comparison.query.baselineId ? ' · baseline' : ''}
                  </li>
                ))}
              </ul>
              {canApply && envelope.plugins.some((p) => p.id === 'race-analysis' && p.enabled) && (
                <a target="_blank" rel="noreferrer" href={raceComparisonPath(comparison.query)}>
                  Inspect current comparison
                </a>
              )}
              {pacingPlan && (
                <>
                  <Instructions title="Before" steps={pacingPlan.before?.pacing ?? []} />
                  <Instructions title="Proposed" steps={pacingPlan.after?.pacing ?? []} />
                  {!pacingPlan.before && pacingPlan.after?.briefing && (
                    <p>{pacingPlan.after.briefing}</p>
                  )}
                </>
              )}
            </article>
          </section>
        )}
        {evidence && (
          <ProposalSplitEvidence evidence={evidence} plan={pacingPlan} raceLabel={raceLabel} />
        )}
        {proposal.coachingDecision && (
          <section aria-label="Coaching decision">
            <h3>Coaching decision</h3>
            {(Object.keys(coachingDecisionLabels) as (keyof typeof coachingDecisionLabels)[]).map(
              (key) =>
                proposal.coachingDecision?.[key] && (
                  <p key={key}>
                    <strong>{coachingDecisionLabels[key]}</strong> ·{' '}
                    {proposal.coachingDecision[key]}
                  </p>
                ),
            )}
            {pending && (
              <p>
                {publicDemo
                  ? 'Applying shares this decision in the demo’s read-only coaching history. Use made-up data only.'
                  : 'Applying remembers this summary. Review it for private or medical information before approving. You can hide it later in Settings → Coaching.'}
              </p>
            )}
          </section>
        )}
        <section aria-label="Proposed edits">
          {past && raceEvent && (
            <section aria-label="Past race evidence" className="proposal-context">
              <h3>New past race · {raceEvent.title}</h3>
              <p>
                Before · No race entry
                <br />
                After · {raceEvent.date} · {raceEvent.raceType} ·{' '}
                {past.distanceMeters ? past.distanceMeters / 1000 + ' km' : 'Distance unknown'} ·{' '}
                {past.ascentMeters != null ? past.ascentMeters + ' m ascent' : 'Ascent unknown'}{' '}
                {past.variant}
              </p>
              {past.sourceDate && <p>Source date · {past.sourceDate}</p>}
              {past.sourceUrl && (
                <p style={{ overflowWrap: 'anywhere' }}>Source · {past.sourceUrl}</p>
              )}
              {past.editionId && <p>Edition · {past.editionId}</p>}
              {review?.pastRaceEvidence?.reasons.map((r) => (
                <p key={r}>{r}</p>
              ))}
              {review?.pastRaceEvidence?.recordings?.map((r) => (
                <p key={r.id}>
                  {r.id === past.activityId ? 'Source activity' : 'Possible recording'} · {r.title}{' '}
                  · {r.localDate} · {r.start} · {r.sport} ·{' '}
                  {r.ascentMeters == null ? 'Ascent unknown' : r.ascentMeters + ' m ascent'} ·{' '}
                  {r.distanceMeters == null ? 'Distance unknown' : r.distanceMeters / 1000 + ' km'}{' '}
                  · {r.durationSeconds == null ? 'Duration unknown' : r.durationSeconds + ' s'}
                </p>
              ))}
              <p>
                Creates only this event and its source details. No change to workouts, links, tracks
                or results.
              </p>
              {!raceAnalysisEnabled && (pending || proposal.status === 'rejected') && (
                <p>Enable Race analysis to correct this entry.</p>
              )}
              {raceAnalysisEnabled && canCorrect && (
                <details>
                  <summary>Correct a field</summary>
                  <p>
                    Reject this proposal, then review the corrected entry as a new owner edit.
                    Nothing is created until you confirm.
                  </p>
                  <Button
                    variant="outline"
                    disabled={action.busy}
                    onClick={() => {
                      setCorrecting(true);
                      return action
                        .run(
                          () =>
                            request('agent-bridge', 'reject-proposals', {
                              ids: [proposal.id],
                              idempotencyKey: requestId(),
                            }),
                          () => {
                            onClose();
                            navigate('/races?history=1&correctPastRace=' + proposal.id);
                          },
                        )
                        .finally(() => setCorrecting(false));
                    }}
                  >
                    {correcting ? 'Rejecting…' : 'Reject and correct'}
                  </Button>
                </details>
              )}
              {raceAnalysisEnabled && proposal.status === 'rejected' && (
                <a href={'/races?history=1&correctPastRace=' + proposal.id}>Correct and review</a>
              )}
            </section>
          )}
          {review?.objective ? (
            <ProposalObjective preview={review.objective} />
          ) : raceResult?.after ? (
            <ProposalRaceResult
              raceAnalysisEnabled={raceAnalysisEnabled}
              before={raceResult.before}
              hiddenLinks={proposal.withheldResultLinks}
              after={raceResult.after}
              title={data.events.find((e) => e.id === raceResult.after?.eventId)?.title ?? 'Race'}
              watch={review?.resultWatchSeconds}
            />
          ) : proposal.changes.some((c) => c.entity === 'raceLink') ? (
            <section className="proposal-recordings" aria-label="Race recording changes">
              <p>
                Only recording links change. Courses, results, review snapshots and source
                activities stay as they are.
              </p>
              {!!review?.garminRetrievals?.length && (
                <p>
                  <strong>{downloadSummary(review.garminRetrievals.map((g) => g.action))}</strong>
                </p>
              )}
              {proposal.changes.map((c) => {
                if (c.entity !== 'raceLink' || !c.after) return null;
                const old = c.before;
                const retrieval = review?.garminRetrievals?.find(
                  (g) => g.raceId === c.after?.eventId,
                );
                const saved = data.raceReviews.find(
                  (r) => r.eventId === c.after?.eventId,
                )?.activity;
                return (
                  <article key={c.id}>
                    <h3>
                      {c.after.title} ·{' '}
                      {dateLabel(c.after.date, { day: 'numeric', month: 'short', year: 'numeric' })}
                    </h3>
                    <p>
                      Before ·{' '}
                      {old
                        ? (old.recording ?? 'No activity')
                        : saved
                          ? 'Review recording from ' + dateTimeLabel(saved.startedAt)
                          : 'No activity'}{' '}
                      · {recordedRouteLabel(old?.route?.source, !!old?.sampleId)}
                    </p>
                    <p>
                      After · {c.after.recording ?? 'Unlinked'} ·{' '}
                      {proposedRecordingLabel(
                        old,
                        c.after,
                        retrieval && garminRetrievalLabels[retrieval.action],
                      )}
                    </p>
                  </article>
                );
              })}
              {review?.unmatchedRaces?.map((row, i) => (
                <p key={i}>
                  {row.title} · {row.date} · {row.reason} · No change
                </p>
              ))}
              {pending && !deciding && (
                <p>
                  Reject the proposal to request a different selection.
                  {proposal.changes.some(
                    (c) =>
                      c.entity === 'raceLink' &&
                      c.after?.route &&
                      c.after.route.assetId !== c.before?.route?.assetId,
                  ) &&
                    ' Import keeps available GPS, timing, elevation, distance, heart rate and cadence data on your server. If a track import fails, request a link-only proposal.'}
                </p>
              )}
            </section>
          ) : checking ? null : (
            <ProposalBrowser
              filter={filter}
              namesById={namesById}
              plannedLoad={plannedLoad}
              quickScan={!!quickWeek}
            />
          )}
        </section>
      </div>
      <ProposalFooter
        proposal={proposal}
        onDecision={onDecision}
        uncertain={apply.uncertain}
        onReview={apply.reviewAgain}
        applying={applying}
        downloads={!!review?.garminRetrievals?.some((g) => g.action !== 'cached')}
      >
        {proposal.connectionEnded && (
          <p role="status">This connection ended. Reconnect and request a fresh proposal.</p>
        )}
        {expired && !proposal.connectionEnded && (
          <p role="status">
            This proposal expired. Reconnect if needed and request a fresh proposal.
          </p>
        )}
        {!expired && changedElsewhere && (
          <p role="status">
            This proposal is no longer pending. If the connection ended, reconnect and request a
            fresh proposal.
          </p>
        )}
        {pending &&
          !expired &&
          !changedElsewhere &&
          (reviewError || !review || review.applicability !== 'ready' || !reviewApplicable) && (
            <div className="proposal-review-state" role="status">
              <strong>
                {reviewError
                  ? 'Review unavailable'
                  : !review
                    ? 'Checking proposal and current context…'
                    : !reviewApplicable
                      ? 'Blocked'
                      : review.coachingHistoryChanged
                        ? 'Needs review · coaching history changed'
                        : review.contextChanges.length === 0
                          ? 'Needs review · race lessons changed'
                          : 'Needs review · calendar context changed'}
              </strong>
              {review?.conflicts.map((conflict, index) => (
                <p key={`${conflict.code}:${index}`}>{conflict.message}</p>
              ))}
              {zwoPlugin &&
                review?.conflicts.some((conflict) => conflict.code === 'zwift_unavailable') && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      onClose();
                      navigate('/plugins');
                    }}
                  >
                    Open Plugins
                  </Button>
                )}
              {reviewError && (
                <>
                  <p>{reviewError}</p>
                  <Button variant="outline" onClick={() => setReviewVersion((value) => value + 1)}>
                    Retry review
                  </Button>
                </>
              )}
            </div>
          )}
        {publicDemo && pending && (
          <Alert role="status" className="callout">
            {proposal.demoSample
              ? 'This sample proposal is read-only. Connect an agent to try your own changes.'
              : 'Everyone using the demo can see changes you apply, including the proposal summary in Change history.'}
          </Alert>
        )}
        {canApply && !!proposal.predecessors?.length && (
          <p className="proposal-apply-scope">
            Applying also archives any still pending proposals among {proposal.predecessors.length}{' '}
            linked earlier revision{proposal.predecessors.length === 1 ? '' : 's'} as Superseded.
          </p>
        )}
        {canApply && !ordinary && !action.busy && (
          <label className="checkbox-row">
            <Checkbox
              checked={acknowledged}
              onCheckedChange={(value) => setAcknowledged(value === true)}
            />
            {review?.fueling?.trial
              ? 'I reviewed this workout and want to add it to Calendar.'
              : review?.conditions
                ? 'I reviewed the source and approve this athlete report.'
                : review?.objective
                  ? 'I have reviewed this objective and want to apply it.'
                  : activity
                    ? review?.benchmark
                      ? 'I reviewed the activity comparison and approve this benchmark change.'
                      : 'I reviewed the activity comparison and approve this workout prescription.'
                    : comparison
                      ? 'I reviewed the comparison and approve the ' +
                        (pacingPlan ? 'pacing proposal' : 'lesson suggestion') +
                        ' for ' +
                        raceLabel(comparison.targetRaceId) +
                        '.'
                      : evidence
                        ? 'I have reviewed the recorded splits and approve ' +
                          (newBriefing
                            ? 'the pacing and new briefing for '
                            : 'pacing changes for ') +
                          raceLabel(evidence.targetRaceId) +
                          '.'
                        : past
                          ? 'I confirm this new past race and its source details.'
                          : lessonLabel
                            ? `I approve adding the suggested ${lessonLabel} to my race review.`
                            : resultDiff
                              ? resultDiff.confirmation
                              : review?.fileDeletes?.length
                                ? 'I have reviewed the changes and any files selected for deletion.'
                                : review?.applicability === 'review-required'
                                  ? 'I have reviewed the changed context and still want to apply these exact edits.'
                                  : proposal.changes[0]?.entity === 'raceLink'
                                    ? 'I have reviewed the recording and route changes and want to apply them.'
                                    : `I have reviewed all ${changeCount} change${changeCount === 1 ? '' : 's'} and want to apply ${changeCount === 1 ? 'it' : 'them'}.`}
          </label>
        )}
        <ErrorMessage error={action.error} />
        {pending && !proposal.demoSample && <FilteredScope filter={filter} count={changeCount} />}
        <div className="dialog-actions">
          {pending ? (
            <>
              <Button
                variant="ghost"
                className="button proposal-reject"
                disabled={unavailable || expired || proposal.demoSample || action.busy}
                onClick={onReject ?? (() => setRejecting(true))}
              >
                Reject proposal
              </Button>
              <Button variant="outline" disabled={action.busy} onClick={onClose}>
                Review later
              </Button>
              <Button
                variant="default"
                className="button primary"
                disabled={!readyToApply}
                onClick={async () => {
                  // Guard the entire action, including its busy state, before React can repaint.
                  if (!readyToApply || submitting.current) return;
                  submitting.current = true;
                  await action.run(async () => {
                    try {
                      const result = await apply.submit({
                        id: proposal.id,
                        digest: proposal.digest,
                        idempotencyKey,
                        ...((comparison || activity) && acknowledged
                          ? { confirmedComparison: true as const }
                          : {}),
                        ...(evidence && acknowledged
                          ? { confirmedSplitEvidence: true as const }
                          : {}),
                        ...(review?.fueling && acknowledged
                          ? { confirmedFueling: true as const }
                          : {}),
                        ...(review?.conditions && acknowledged
                          ? { confirmedConditions: true as const }
                          : {}),
                        ...(past && acknowledged ? { confirmedPastRace: true as const } : {}),
                        ...(raceResult && acknowledged
                          ? resultDiff?.answers.length
                            ? { confirmedRaceFeedback: true as const }
                            : { confirmedRaceResult: true as const }
                          : {}),
                        ...(review?.attachments?.length && filesConfirmed
                          ? { confirmedWorkoutFiles: true as const }
                          : {}),
                        ...(fileDeletes.length ? { confirmedFileDeletes: fileDeletes } : {}),
                        ...(confirmed.length ? { confirmedInjuryDeletes: confirmed } : {}),
                        ...(review?.currentContextDigest
                          ? { reviewedContextDigest: review.currentContextDigest }
                          : {}),
                      });
                      if (!result) return;
                      onApplied({
                        id: result.id,
                        review: ordinary ? { id: proposal.id, label: 'View changes' } : undefined,
                        summary:
                          raceEffortCount > 0
                            ? `${raceEffortCount} past effort${raceEffortCount === 1 ? '' : 's'}`
                            : !proposal.changes.length && fileDeletes.length
                              ? 'File cleanup'
                              : describeEdits(displayChanges),
                        from: overview.from,
                        count: changeCount,
                        undoable: raceEffortCount === 0 && !fileDeletes.length,
                        deletedFiles: fileDeletes.length,
                      });
                      onClose();
                    } catch (error) {
                      setAcknowledged(false);
                      setReview(null);
                      setReviewVersion((value) => value + 1);
                      throw error;
                    }
                  });
                  submitting.current = false;
                }}
              >
                <Check size={18} aria-hidden="true" />
                {applying
                  ? 'Applying…'
                  : review?.objective || (ordinary && changeCount === 1)
                    ? 'Apply 1 change'
                    : lessonLabel
                      ? `Apply ${lessonLabel}`
                      : changeCount === 1 && resultDiff
                        ? resultDiff.answers.length
                          ? 'Apply feedback'
                          : 'Apply result'
                        : review?.fileDeletes?.length
                          ? 'Apply selected changes'
                          : changeCount === 1 && proposal.changes[0]?.entity === 'raceLink'
                            ? 'Apply change'
                            : `Apply all ${changeCount} change${changeCount === 1 ? '' : 's'}`}
              </Button>
            </>
          ) : (
            <Button variant="outline" className="button" onClick={onClose}>
              Close
            </Button>
          )}
        </div>
      </ProposalFooter>
    </>
  );
}
