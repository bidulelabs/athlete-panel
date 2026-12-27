import type { WeeklyBasis } from '@athlete-panel/contracts';
import { dateLabel, duration, useWorkspace } from '@athlete-panel/ui';

function time(volume: WeeklyBasis['actual']) {
  const { value, missingCount } = volume.durationSeconds;
  if (!volume.sessions) return 'no sessions';
  if (value === null) return 'time unknown';
  return (missingCount ? 'at least ' : '') + duration(value);
}

function WeeklyCoverage({ week }: { week: WeeklyBasis }) {
  return (
    <>
      {(week.inProgress || week.partial) && (
        <p>
          {week.inProgress ? 'Week in progress. ' : ''}
          {week.partial ? 'Only the dates shown were shared.' : ''}
        </p>
      )}
      {!week.activities && <p>Only manual completions were shared.</p>}
      {!week.training && <p>Only recordings were shared.</p>}
      {!!week.daysWithoutRecords.length && <p>Days without records may include training.</p>}
      {!!week.possibleDuplicateWorkoutIds.length && (
        <p>Possible duplicate recordings are included.</p>
      )}
    </>
  );
}

function reviewDates({ reviewFrom, reviewDate }: NonNullable<WeeklyBasis['objective']>) {
  const format = (day: string) =>
    dateLabel(day, { day: 'numeric', month: 'short', year: 'numeric' });
  return reviewFrom === reviewDate
    ? format(reviewDate)
    : format(reviewFrom) + ' – ' + format(reviewDate);
}

export function ProposalWeeklyBasis({ week }: { week: WeeklyBasis }) {
  const { envelope } = useWorkspace();
  const chartsEnabled = envelope.plugins.some((plugin) => plugin.id === 'charts' && plugin.enabled);
  const counts = [
    week.actual.sessions && week.actual.sessions + ' recorded',
    week.partialSessions && week.partialSessions + ' partial',
    week.skipped && week.skipped + ' skipped',
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <section className="proposal-context proposal-weekly" aria-label="Weekly evidence">
      <h3>
        Week reviewed · {dateLabel(week.from)} –{' '}
        {dateLabel(week.to, { day: 'numeric', month: 'short', year: 'numeric' })}
      </h3>
      <p>
        {week.actual.sessions ? (
          <>
            Recorded <strong>{time(week.actual)}</strong>
          </>
        ) : (
          'No sessions recorded'
        )}
        {week.planned && (
          <>
            {' '}
            · Planned <strong>{time(week.planned)}</strong>
          </>
        )}
      </p>
      {week.training && counts && <p>{counts}</p>}
      <WeeklyCoverage week={week} />
      {week.objective && (
        <p>
          {week.objective.title} · Review {reviewDates(week.objective)}
        </p>
      )}
      <div className="proposal-weekly-links">
        <a href={week.calendarPath} target="_blank" rel="noreferrer">
          Calendar
        </a>
        {week.objective && (
          <a href={week.objective.ownerPath} target="_blank" rel="noreferrer">
            Objective
          </a>
        )}
        {week.chartsPath && chartsEnabled && (
          <a href={week.chartsPath} target="_blank" rel="noreferrer">
            Charts
          </a>
        )}
      </div>
    </section>
  );
}
