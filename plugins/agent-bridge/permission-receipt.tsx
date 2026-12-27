'use client';

import { describeConditions } from '@athlete-panel/contracts';
import { ImportAccess } from './import-access';
import { useEffect, useRef } from 'react';
import { ArrowRight, ChevronRight, CornerUpLeft, ShieldCheck } from 'lucide-react';
import {
  describeActivityComparison,
  describeBenchmarks,
  historyProposalLabel,
  describeAgentAccess,
  describeRaceMatching,
  describeRaceHistory,
  effectiveAgentAccess,
  effectiveProfile,
  historicalScope,
  planningScope,
  type AgentConnectionStatus,
} from '@athlete-panel/contracts';
import { AccessExpiry, AccessSummary, canMatchGarmin } from './access-summary';
import { Button, localDate, useWorkspace } from '@athlete-panel/ui';
import { eventTitlesById } from './connection-periods';
import './permission-receipt.css';

export function PermissionReceipt({
  grant,
  timeZone,
  pairingClosed,
  focusHeading,
  onDone,
}: {
  grant: NonNullable<AgentConnectionStatus['grant']>;
  timeZone: string;
  pairingClosed: boolean;
  focusHeading: boolean;
  onDone: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const { data, publicDemo, envelope } = useWorkspace();
  useEffect(() => {
    if (focusHeading) heading.current?.focus();
  }, [focusHeading]);
  const today = localDate(new Date(), timeZone);
  const history = historicalScope(effectiveAgentAccess(grant, today));
  const planning = planningScope(grant);
  const historyProposals = historyProposalLabel(history);
  return (
    <article className="permission-receipt" aria-labelledby="permission-receipt-title">
      <header className="permission-receipt-heading">
        <ShieldCheck size={39} strokeWidth={1.6} aria-hidden="true" />
        <h1 id="permission-receipt-title" ref={heading} tabIndex={-1}>
          Access approved for {grant.label || 'your training assistant'}
        </h1>
      </header>
      <div className="permission-receipt-layout">
        <aside className="permission-receipt-handoff" aria-labelledby="permission-handoff-title">
          <CornerUpLeft size={24} aria-hidden="true" />
          <h2 id="permission-handoff-title">
            {pairingClosed ? 'Check your connection' : 'Continue where you started'}
          </h2>
          {pairingClosed ? (
            <p>
              The ten-minute pairing window has closed. Check your original AI conversation or
              terminal for “Connected.” If the command timed out, start again with
              <strong> Connect an agent</strong> in Agent workspace.
            </p>
          ) : (
            <p>
              Return to your AI conversation or terminal to confirm the connection. The command
              saves your credential automatically.
            </p>
          )}
        </aside>
        <section className="permission-receipt-scope" aria-labelledby="approved-permissions-title">
          <h2 id="approved-permissions-title">Approved permissions</h2>
          <strong>
            {effectiveProfile(
              grant,
              publicDemo,
              envelope.plugins.some((plugin) => plugin.id === 'race-analysis' && plugin.enabled),
              canMatchGarmin(envelope.plugins),
            )}
          </strong>
          <AccessSummary
            grant={grant}
            today={today}
            expiry={<AccessExpiry value={grant.expiresAt} timeZone={timeZone} />}
            publicDemo={publicDemo}
          />
          <details className="permission-receipt-details">
            <summary>
              <ChevronRight size={15} aria-hidden="true" />
              Shared data details
            </summary>
            <ImportAccess history={history} />
            {'version' in grant && grant.raceProposalStatus && (
              <p>Race proposal status and review links shared for this connection only.</p>
            )}
            {history?.conditions && <p>{describeConditions(history.conditions)}</p>}
            {history?.activityComparisons && (
              <p>{describeActivityComparison(history.activityComparisons, data.activities)}</p>
            )}
            {history?.benchmarks && (
              <p>{describeBenchmarks(history.benchmarks, data.activities)}</p>
            )}
            {history?.includePerformedExercises && history.categories.includes('training') && (
              <p>Recorded strength sets, equipment, loads and holds shared.</p>
            )}
            {history?.raceHistory?.raceResults?.published && (
              <p>
                Agents may compare published results with the selected source. Only you confirm
                corrections.
              </p>
            )}
            {history?.raceHistory && (
              <span className="permission-receipt-caption">
                {describeRaceHistory(
                  history.raceHistory,
                  history.categories,
                  eventTitlesById(data.events),
                )}
              </span>
            )}
            {planning?.allowStrengthLogs && planning.allowWorkoutLogs && (
              <p>Corrections to reported weights and sets allowed.</p>
            )}
            {planning?.objectives && (
              <p>
                Phase objectives ·{' '}
                {planning.objectives.propose
                  ? 'Read and propose creating, revising and retiring'
                  : 'Read only'}{' '}
                within planning dates.
                {planning.objectives.outcomes &&
                  ' Read phase objectives and outcomes in shared training history.'}
              </p>
            )}
            {history?.raceMatching && (
              <span className="permission-receipt-caption">
                {describeRaceMatching(history.raceMatching, eventTitlesById(data.events))}
              </span>
            )}
            {planning?.workoutFiles && (
              <span className="permission-receipt-caption">
                Workout file proposals ·{' '}
                {planning.workoutFiles.library
                  ? 'Can search and download all active PDFs and images, including future additions'
                  : `${planning.workoutFiles.shared.length} selected library ${planning.workoutFiles.shared.length === 1 ? 'file' : 'files'}`}
                {planning.workoutFiles.manage &&
                  (planning.workoutFiles.library
                    ? ' · Can propose replacements and removals. Each permanent deletion needs separate approval.'
                    : ' · Can propose replacement, detaching and deletion of unused selected files')}
              </span>
            )}
            {describeAgentAccess(grant, eventTitlesById(data.events), today).map((description) => (
              <p key={description}>{description}</p>
            ))}
          </details>
        </section>
      </div>
      <footer className="permission-receipt-footer">
        <p>
          <ShieldCheck size={16} aria-hidden="true" />
          {planning || historyProposals
            ? 'Review proposals in Agent workspace. Only you can apply them.'
            : 'This connection allows history analysis only.'}
        </p>
        <Button variant="link" onClick={onDone}>
          View connected agents <ArrowRight size={15} aria-hidden="true" />
        </Button>
      </footer>
    </article>
  );
}
