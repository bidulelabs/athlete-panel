'use client';

import { describeConditions } from '@athlete-panel/contracts';
import { ImportAccess } from './import-access';
import { useEffect, useRef } from 'react';
import {
  ArrowRight,
  CalendarDays,
  ChevronRight,
  Clock,
  CornerUpLeft,
  History,
  ShieldCheck,
} from 'lucide-react';
import {
  agentDateLabel,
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
  type HistoryScope,
} from '@athlete-panel/contracts';
import { workoutCoverage } from './workout-coverage';
import { Button, localDate, useWorkspace } from '@athlete-panel/ui';
import { eventTitlesById } from './connection-periods';
import './permission-receipt.css';

const categoryNames: Record<HistoryScope['categories'][number], string> = {
  activities: 'Activities',
  health: 'Health',
  training: 'Training',
  context: 'Athlete context',
};

const calendarDates = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});

function periodLabel(period: { from: string | null; to: string | null } | null) {
  if (!period) return 'Off';
  if (period.from === null || period.to === null)
    return agentDateLabel(period, (date) => calendarDates.format(new Date(`${date}T00:00:00Z`)));
  return calendarDates.formatRange(
    new Date(`${period.from}T00:00:00Z`),
    new Date(`${period.to}T00:00:00Z`),
  );
}

function AccessExpiry({ value, timeZone }: { value: string; timeZone: string }) {
  const expiry = new Date(value);
  const date = expiry.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone,
  });
  const time = expiry.toLocaleTimeString('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    timeZoneName: 'short',
    timeZone,
  });
  const exact = expiry.toLocaleString('en-GB', { dateStyle: 'full', timeStyle: 'long', timeZone });
  return (
    <time dateTime={value} title={exact}>
      <span>{date}</span>
      {' · '}
      <span>{time}</span>
    </time>
  );
}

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
  const coverage = planning?.workoutDates && workoutCoverage(grant, today);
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
            )}
          </strong>
          <dl>
            <div>
              <dt>
                <History size={15} aria-hidden="true" />
                Read history
              </dt>
              <dd>
                {history?.raceHistory && !history.categories.length
                  ? 'Race history only'
                  : (coverage?.history ?? periodLabel(history))}
                {coverage?.rolling && (
                  <span className="permission-receipt-caption">
                    Includes new records while connected.
                  </span>
                )}
                {history && (
                  <span className="permission-receipt-caption">
                    {history.categories.map((category) => categoryNames[category]).join(' · ')}
                  </span>
                )}
              </dd>
            </div>
            <div>
              <dt>
                <CalendarDays size={15} aria-hidden="true" />
                {coverage ? 'Workout proposals' : 'Propose changes'}
              </dt>
              <dd>
                {coverage
                  ? coverage.proposals
                  : planning
                    ? periodLabel(planning)
                    : historyProposals || 'Off'}
                {planning?.allowWorkoutActivityLinks && (
                  <span className="permission-receipt-caption">
                    Garmin link proposals · You choose the recording.
                  </span>
                )}
                {planning && (
                  <span className="permission-receipt-caption">
                    {planning.logOnly
                      ? planning.allowWorkoutLogs
                        ? 'Workout logging only'
                        : 'Weight logging only'
                      : planning.allowWorkoutLogs
                        ? 'Suggest training changes and log workouts performed in this period'
                        : 'Read planning context and suggest changes'}
                  </span>
                )}
              </dd>
            </div>
            <div>
              <dt>
                <Clock size={15} aria-hidden="true" />
                Access expires
              </dt>
              <dd>
                <AccessExpiry value={grant.expiresAt} timeZone={timeZone} />
                {coverage && (
                  <span className="permission-receipt-caption">
                    Apply changes before access ends.
                  </span>
                )}
                {publicDemo && (
                  <span className="permission-receipt-caption">
                    Access ends sooner if you sign out or the demo resets.
                  </span>
                )}
              </dd>
            </div>
          </dl>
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
