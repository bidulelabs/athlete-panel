'use client';
import { RoleSwitch } from './connection-access';
import { describeConditions } from '@athlete-panel/contracts';
import { WorkoutCoverage, useWorkoutDateDraft, WorkoutDateFields } from './workout-coverage';
import { AccessExpiry, AccessSummary, RoleNotice } from './access-summary';
import { ImportAccess } from './import-access';
import { useEffect, useRef, useState } from 'react';
import { ChevronDown, KeyRound } from 'lucide-react';
import {
  Badge,
  Button,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  EmptyState,
  ErrorMessage,
  dateTimeLabel,
  localDate,
  useAction,
  useConfirm,
  useWorkspace,
} from '@athlete-panel/ui';
import {
  agentDateLabel,
  describeActivityComparison,
  describeAgentAccess,
  effectiveAgentAccess,
  historicalScope,
  planningScope,
  type GrantSummary,
  type AgentDates,
} from '@athlete-panel/contracts';
import { AgentList, useAgentList } from './agent-list';
import { eventTitlesById } from './connection-periods';

function EditWorkoutDates({
  grant,
  previous,
  today,
  expiry,
  close,
}: {
  grant: GrantSummary;
  previous: AgentDates;
  today: string;
  expiry: string;
  close: () => void;
}) {
  const { request } = useWorkspace();
  const action = useAction();
  const editor = useRef<HTMLFormElement>(null);
  useEffect(() => {
    editor.current?.focus();
  }, []);
  const draft = useWorkoutDateDraft(today, previous);
  if (!('version' in grant) || !grant.planning?.workoutDates) return null;
  const { dates, invalidRange } = draft;
  const changed = dates.from !== previous.from || dates.to !== previous.to;
  const preview = { ...grant, planning: { ...grant.planning, workoutDates: dates } };
  return (
    <form
      ref={editor}
      tabIndex={-1}
      aria-label="Edit workout dates"
      className="connection-customize edit-workout-dates"
      onSubmit={(event) => {
        event.preventDefault();
        if (invalidRange || !changed || action.busy) return;
        void action.run(
          () => request('agent-bridge', 'workout-dates', { id: grant.id, previous, dates }),
          close,
        );
      }}
    >
      <WorkoutDateFields draft={draft} />
      <div aria-live="polite">
        <strong>Access preview</strong>
        {changed && !invalidRange && (
          <div className="workout-difference">
            <p>Current workout dates · {agentDateLabel(previous)}</p>
            <strong>New workout dates · {agentDateLabel(dates)}</strong>
          </div>
        )}
        <WorkoutCoverage grant={preview} today={today} invalid={invalidRange} expiry={expiry} />
      </div>
      <p>
        The connection keeps its expiry and other permissions. Ask for a fresh proposal after
        changing workout dates.
      </p>
      <ErrorMessage error={action.error} />
      <div className="agent-row-actions">
        <Button type="submit" disabled={!changed || invalidRange || action.busy}>
          Save workout dates
        </Button>
        <Button type="button" variant="outline" onClick={close} disabled={action.busy}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function Renewal({
  grant,
  timeZone,
  busy,
  onRenew,
}: {
  grant: GrantSummary;
  timeZone: string;
  busy: boolean;
  onRenew: (review: string) => void;
}) {
  const { renewal } = grant;
  const status = useRef<HTMLParagraphElement>(null);
  const started = useRef(false);
  useEffect(() => {
    if (renewal === null && started.current) status.current?.focus();
  }, [renewal]);
  if (renewal === undefined) return null;
  if (renewal === null)
    return (
      <p className="renewed" tabIndex={-1} ref={status} role="status">
        {started.current
          ? 'Access renewed. Permissions and exclusions are unchanged.'
          : 'Access renewed.'}
      </p>
    );
  const duration =
    renewal.hours % 24 === 0
      ? renewal.hours / 24 + (renewal.hours === 24 ? ' day' : ' days')
      : renewal.hours + (renewal.hours === 1 ? ' hour' : ' hours');
  return (
    <div className="renew-access">
      <p>
        Same permissions until <AccessExpiry value={renewal.expiresAt} timeZone={timeZone} />
      </p>
      <Button
        disabled={busy}
        onClick={() => {
          started.current = true;
          onRenew(renewal.review);
        }}
      >
        Renew for {duration}
      </Button>
    </div>
  );
}

function ConnectionRow({
  grant,
  now,
  onRevoked,
}: {
  grant: GrantSummary;
  now: number;
  onRevoked: (id: string) => void;
}) {
  const { request, data, publicDemo } = useWorkspace();
  const action = useAction();
  const confirm = useConfirm();
  const [editing, setEditing] = useState<AgentDates | null>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef(false);
  const closeEditor = () => {
    returnFocus.current = true;
    setEditing(null);
  };
  useEffect(() => {
    if (!editing && returnFocus.current) {
      returnFocus.current = false;
      editButton.current?.focus();
    }
  }, [editing]);
  const planning = planningScope(grant);
  const expired = Date.parse(grant.expiresAt) <= now;
  const active = !grant.revoked && !expired;
  const today = localDate(
    new Date(Math.min(now, Date.parse(grant.expiresAt))),
    data.profile?.timezone ?? 'UTC',
  );
  const timeZone = data.profile?.timezone ?? 'UTC';
  const expiry = dateTimeLabel(grant.expiresAt, timeZone);
  const verified = active && !publicDemo && grant.renewal !== undefined;
  const history = historicalScope(effectiveAgentAccess(grant, today));
  const editable = active && !grant.demoSample && !publicDemo ? planning?.workoutDates : undefined;
  const state = grant.revoked ? 'Disconnected' : expired ? 'Expired' : 'Active';
  const capability = grant.role ?? (publicDemo ? 'Demo access' : 'Legacy access');
  const revoke = async () => {
    if (grant.demoSample) return;
    if (
      await confirm(
        `${active ? 'Disconnect' : 'Revoke access for'} “${grant.label || 'Training agent'}”? This revokes its access and prevents applying any pending proposals associated with this connection.`,
        active ? 'Disconnect agent' : 'Revoke access',
      )
    )
      void action.run(
        () => request('agent-bridge', 'revoke', { id: grant.id }),
        () => onRevoked(grant.id),
      );
  };
  const metadata = (
    <p className="agent-row-meta">
      <ImportAccess history={history} />
      {history?.conditions && <span>{describeConditions(history.conditions)}</span>}
      {history?.activityComparisons && (
        <span>{describeActivityComparison(history.activityComparisons, data.activities)}</span>
      )}
      {'version' in grant && grant.raceProposalStatus && (
        <span>Race proposal status and links · this connection only</span>
      )}
      {!planning?.workoutDates && !!history?.categories.length && (
        <span>
          {history.from === null
            ? agentDateLabel(history)
            : `History · ${history.from} – ${history.to}`}
        </span>
      )}
      {planning && !planning.workoutDates && (
        <span>
          Planning ·{' '}
          {planning.to === null ? agentDateLabel(planning) : `${planning.from} – ${planning.to}`}
        </span>
      )}
      {history?.raceHistory && (
        <span>
          Race history · {history.raceHistory.from} – {history.raceHistory.to} ·{' '}
          {history.raceHistory.raceResults?.structured
            ? 'Official results shared'
            : history.raceHistory.raceResults
              ? 'Result metrics shared'
              : 'Result metrics off'}
          {history.raceHistory.managePastRaces &&
            ' · Manage past races · ' +
              history.raceHistory.managePastRaces.from +
              ' – ' +
              history.raceHistory.managePastRaces.to}
          {history.raceHistory.raceResults?.published
            ? ' · Published details, evidence and runner IDs'
            : ' · Published evidence excluded'}
          {history.raceHistory.raceResults?.propose && ' · Result proposals'}
          {history.raceHistory.raceFeedback &&
            (history.raceHistory.raceFeedback.propose
              ? ' · Race feedback and proposals'
              : ' · Race feedback read only')}
          {history.raceHistory.raceLessons?.propose && ' · Lesson suggestions'}
          {history.raceHistory.raceAnalysis && ' · Recording analysis'}
          {history.raceHistory.raceSensors && ' · Heart rate and cadence coverage'}
          {history.raceHistory.raceAnalysis?.intervals && ' · Interval comparisons'}
          {history.raceHistory.raceSensors?.intervals && ' · Sensor averages'}
          {history.raceHistory.raceAnalysis?.splits && ' · Recorded splits, terrain and pacing'}
          {history.raceHistory.raceSensors?.splits && ' · Split heart rate and cadence averages'}
        </span>
      )}
      {!planning?.workoutDates && (
        <span>
          {expired ? 'Expired' : 'Expires'} {dateTimeLabel(grant.expiresAt)}
        </span>
      )}
      {(history?.includeNotes || planning?.includeNotes) && (
        <span className="agent-notes-shared">Private notes shared</span>
      )}
    </p>
  );
  return (
    <Collapsible
      className="agent-connection-row"
      onOpenChange={(open) => {
        if (!open) setEditing(null);
      }}
    >
      <div className="agent-connection-heading">
        <strong>{grant.label || 'Training agent'}</strong>
        <Badge className="badge">{grant.demoSample ? 'Sample' : state}</Badge>
      </div>
      <p className="agent-capability">{capability}</p>
      {grant.role && !publicDemo && <RoleNotice />}
      {verified ? (
        <AccessSummary
          grant={grant}
          today={today}
          expiry={<AccessExpiry value={grant.expiresAt} timeZone={timeZone} />}
        />
      ) : planning?.workoutDates ? (
        <WorkoutCoverage grant={grant} active={active} today={today} expiry={expiry} />
      ) : (
        metadata
      )}
      {verified && !editing && (
        <Renewal
          grant={grant}
          timeZone={timeZone}
          busy={action.busy}
          onRenew={(review) =>
            void action.run(() => request('agent-bridge', 'renew', { id: grant.id, review }))
          }
        />
      )}
      {verified && !editing && !grant.role && grant.renewal && (
        <RoleSwitch
          grant={grant}
          renewal={grant.renewal.review}
          busy={action.busy}
          submit={(body) => void action.run(() => request('agent-bridge', 'switch-role', body))}
        />
      )}
      <div className="agent-row-actions">
        <CollapsibleTrigger asChild>
          <Button variant="ghost" className="agent-access-trigger">
            Access details
            <ChevronDown size={16} aria-hidden="true" />
          </Button>
        </CollapsibleTrigger>
        {active && !grant.demoSample && (
          <Button variant="outline" disabled={action.busy} onClick={revoke}>
            Disconnect
          </Button>
        )}
      </div>
      <ErrorMessage error={action.error} />
      <CollapsibleContent className="agent-access-details">
        {editing && editable ? (
          <EditWorkoutDates
            grant={grant}
            previous={editing}
            today={today}
            expiry={expiry}
            close={closeEditor}
          />
        ) : editable ? (
          <Button
            variant="outline"
            disabled={action.busy}
            ref={editButton}
            onClick={() => setEditing(editable)}
          >
            Edit workout dates
          </Button>
        ) : null}
        {(verified || planning?.workoutDates) && metadata}
        {describeAgentAccess(grant, eventTitlesById(data.events), today).map((line) => (
          <p key={line}>{line}</p>
        ))}
        <p>Access expiry: {expiry}</p>
        {expired && !planning?.workoutDates && !grant.revoked && !grant.demoSample && (
          <>
            <p>
              Expired access stops new reads and proposals. Revoking also prevents applying existing
              pending proposals.
            </p>
            <Button variant="outline" disabled={action.busy} onClick={revoke}>
              {action.busy ? 'Revoking…' : 'Revoke access'}
            </Button>
          </>
        )}
      </CollapsibleContent>
    </Collapsible>
  );
}

export function ConnectedAgents() {
  const { envelope, request, publicDemo } = useWorkspace();
  const [now, setNow] = useState(Date.now);
  const [revokedId, setRevokedId] = useState<string | null>(null);
  const inactiveSummary = useRef<HTMLElement>(null);
  useEffect(() => {
    if (
      revokedId &&
      !envelope.grants.some((grant) => grant.id === revokedId && !grant.revoked) &&
      inactiveSummary.current
    ) {
      inactiveSummary.current.focus();
      setRevokedId(null);
    }
  }, [revokedId, envelope.grants]);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  const active = envelope.grants.filter(
    (grant) => !grant.revoked && Date.parse(grant.expiresAt) > now,
  );
  const inactive = useAgentList(
    envelope.grants.filter((grant) => grant.revoked || Date.parse(grant.expiresAt) <= now),
    envelope.agentArchives.inactiveGrants,
    (before) => request('agent-bridge', 'inactive-grants', { before }),
  );
  const row = (grant: GrantSummary) => (
    <ConnectionRow key={grant.id} grant={grant} now={now} onRevoked={setRevokedId} />
  );
  return (
    <>
      {publicDemo && (
        <p className="muted-text">
          Only agents you approved in this browser session can be disconnected here. The sample
          agent is read-only.
        </p>
      )}
      {active.length ? (
        active.map(row)
      ) : (
        <EmptyState icon={<KeyRound size={26} />} title="No active connections">
          Use Connect an agent to approve temporary access.
        </EmptyState>
      )}
      <AgentList
        archiveTitle="Inactive connections"
        summaryRef={inactiveSummary}
        list={inactive}
        renderRow={row}
      />
    </>
  );
}
