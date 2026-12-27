import type { GrantScope, HistoryScope, PlanningScope } from '@athlete-panel/contracts';
import {
  agentDateLabel,
  dateSchema,
  effectiveAgentAccess,
  historicalScope,
  historyProposalLabel,
  planningScope,
} from '@athlete-panel/contracts';
import { CalendarDays, Clock, History } from 'lucide-react';
import { workoutCoverage } from './workout-coverage';
import type { ReactNode } from 'react';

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
  if (
    (period.from !== null && !dateSchema.safeParse(period.from).success) ||
    (period.to !== null && !dateSchema.safeParse(period.to).success) ||
    (period.from && period.to && period.from > period.to)
  )
    return 'Check workout dates';
  if (period.from === null || period.to === null)
    return agentDateLabel(period, (date) => calendarDates.format(new Date(`${date}T00:00:00Z`)));
  return calendarDates.formatRange(
    new Date(`${period.from}T00:00:00Z`),
    new Date(`${period.to}T00:00:00Z`),
  );
}

export function AccessExpiry({ value, timeZone }: { value: string; timeZone: string }) {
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

function draftSummary(planning: PlanningScope, history: HistoryScope | null) {
  if (planning.logOnly)
    return planning.allowWorkoutLogs ? 'Workout logging only' : 'Weight logging only';
  const race = history?.raceHistory;
  const races =
    planning.raceIds ||
    history?.raceMatching?.propose ||
    race?.managePastRaces ||
    race?.raceResults?.propose ||
    race?.raceFeedback?.propose;
  return [
    'Training',
    planning.allowWorkoutLogs && 'workout logs',
    planning.allowWorkoutSportCorrections && 'sport corrections',
    planning.allowWorkoutActivityLinks && 'Garmin links',
    planning.allowStrengthLogs && 'weights',
    planning.allowEventCreation && 'events',
    planning.allowProfileChanges && 'goals',
    planning.injuryManagement && 'injuries',
    races && 'races',
    planning.workoutFiles && 'files',
    history?.conditions?.propose && 'effort reports',
    (history?.benchmarks?.define || history?.benchmarks?.link) && 'benchmarks',
  ]
    .filter(Boolean)
    .join(' · ');
}

function ScopeLimits({
  history,
  planning,
}: {
  history: HistoryScope | null;
  planning: PlanningScope | null;
}) {
  const missing =
    history &&
    (Object.keys(categoryNames) as HistoryScope['categories']).filter(
      (key) => !history.categories.includes(key),
    );
  const notes = [history?.includeNotes && 'history', planning?.includeNotes && 'planning']
    .filter(Boolean)
    .join(' and ');
  return (
    <div className="access-limits">
      {missing && missing.length > 0 && (
        <p>Excluded from history · {missing.map((key) => categoryNames[key]).join(' · ')}</p>
      )}
      <p>{notes ? `Private notes included in ${notes}.` : 'Private notes are excluded.'}</p>
      {planning?.workoutFiles?.library && !history && <p>Full file library shared.</p>}
    </div>
  );
}

export function canMatchGarmin(plugins: readonly { id: string; enabled: boolean }[]) {
  return ['activity-records', 'garmin'].every((id) =>
    plugins.some((plugin) => plugin.id === id && plugin.enabled),
  );
}

export function AccessSummary({
  grant,
  today,
  expiry,
  invalid = false,
  publicDemo = false,
}: {
  grant: GrantScope;
  today: string;
  expiry: ReactNode;
  invalid?: boolean;
  publicDemo?: boolean;
}) {
  const history = historicalScope(effectiveAgentAccess(grant, today));
  const planning = planningScope(grant);
  const coverage = planning?.workoutDates && workoutCoverage(grant, today);
  const historyProposals = historyProposalLabel(history);
  return (
    <>
      <dl className="workout-coverage">
        <div>
          <dt>
            <History size={15} aria-hidden="true" />
            Read history
          </dt>
          <dd>
            {invalid
              ? 'Check workout dates'
              : history?.raceHistory && !history.categories.length
                ? 'Race history only'
                : (coverage?.history ?? periodLabel(history))}
            {!invalid && coverage?.rolling && (
              <span className="permission-receipt-caption">
                Includes new records while connected.
              </span>
            )}
            {history && (
              <span className="permission-receipt-caption">
                {history.categories.map((category) => categoryNames[category]).join(' · ')}
                {planning?.workoutFiles?.library && ' · Full file library'}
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
            {invalid ? (
              'Check workout dates'
            ) : coverage ? (
              <span>{coverage.proposals}</span>
            ) : planning ? (
              periodLabel(planning)
            ) : (
              historyProposals || 'Off'
            )}{' '}
            {planning && (
              <span className="permission-receipt-caption">{draftSummary(planning, history)}</span>
            )}
          </dd>
        </div>
        <div>
          <dt>
            <Clock size={15} aria-hidden="true" />
            Access expires
          </dt>
          <dd>
            {expiry}
            {coverage && (
              <span className="permission-receipt-caption">Apply changes before access ends.</span>
            )}
            {publicDemo && (
              <span className="permission-receipt-caption">
                Access ends sooner if you sign out or the demo resets.
              </span>
            )}
          </dd>
        </div>
      </dl>

      <ScopeLimits history={history} planning={planning} />
    </>
  );
}
