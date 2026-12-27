'use client';
import { describeConditions } from '@athlete-panel/contracts';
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
  useAction,
  useConfirm,
  useWorkspace,
} from '@athlete-panel/ui';
import {
  agentDateLabel,
  describeActivityComparison,
  describeAgentAccess,
  effectiveProfile,
  historicalScope,
  planningScope,
  type GrantSummary,
} from '@athlete-panel/contracts';
import { AgentList, useAgentList } from './agent-list';
import { eventTitlesById } from './connection-periods';

function ConnectionRow({
  grant,
  now,
  onRevoked,
}: {
  grant: GrantSummary;
  now: number;
  onRevoked: (id: string) => void;
}) {
  const { request, data, publicDemo, envelope } = useWorkspace();
  const action = useAction();
  const confirm = useConfirm();
  const history = historicalScope(grant);
  const planning = planningScope(grant);
  const expired = Date.parse(grant.expiresAt) <= now;
  const active = !grant.revoked && !expired;
  const state = grant.revoked ? 'Disconnected' : expired ? 'Expired' : 'Active';
  const capability = effectiveProfile(
    grant,
    publicDemo,
    envelope.plugins.some((plugin) => plugin.id === 'race-analysis' && plugin.enabled),
  );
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
  return (
    <Collapsible className="agent-connection-row">
      <div className="agent-connection-heading">
        <strong>{grant.label || 'Training agent'}</strong>
        <Badge className="badge">{grant.demoSample ? 'Sample' : state}</Badge>
      </div>
      <p className="agent-capability">{capability}</p>
      <p className="agent-row-meta">
        <ImportAccess history={history} />
        {history?.conditions && <span>{describeConditions(history.conditions)}</span>}
        {history?.activityComparisons && (
          <span>{describeActivityComparison(history.activityComparisons, data.activities)}</span>
        )}
        {'version' in grant && grant.raceProposalStatus && (
          <span>Race proposal status and links · this connection only</span>
        )}
        {!!history?.categories.length && (
          <span>
            {history.from === null
              ? agentDateLabel(history)
              : `History · ${history.from} – ${history.to}`}
          </span>
        )}
        {planning && (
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
        <span>
          {expired ? 'Expired' : 'Expires'} {dateTimeLabel(grant.expiresAt)}
        </span>
        {(history?.includeNotes || planning?.includeNotes) && (
          <span className="agent-notes-shared">Private notes shared</span>
        )}
      </p>
      <div className="agent-row-actions">
        <CollapsibleTrigger asChild>
          <Button variant="ghost" className="agent-access-trigger">
            Access details
            <ChevronDown size={16} aria-hidden="true" />
          </Button>
        </CollapsibleTrigger>
        {active && !grant.demoSample && (
          <Button variant="outline" disabled={action.busy} onClick={revoke}>
            {action.busy ? 'Disconnecting…' : 'Disconnect'}
          </Button>
        )}
      </div>
      <ErrorMessage error={action.error} />
      <CollapsibleContent className="agent-access-details">
        {describeAgentAccess(grant, eventTitlesById(data.events)).map((line) => (
          <p key={line}>{line}</p>
        ))}
        <p>Access expiry: {dateTimeLabel(grant.expiresAt)}</p>
        {expired && !grant.revoked && !grant.demoSample && (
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
