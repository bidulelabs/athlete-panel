import { type CSSProperties } from 'react';
import { ChevronDown } from 'lucide-react';
import { calendarAddressForDate, dateLabel, duration } from '@athlete-panel/ui';
import { targetRangeLabel } from '../training/public/shared';
import { phaseSpans, raceCountdown, type RaceWeek } from './preparation-weeks';

const plannedLabel = (week: RaceWeek) =>
  week.plannedSessions
    ? `${week.plannedSessions} session${week.plannedSessions === 1 ? '' : 's'} · ${duration(week.plannedDurationSeconds)}`
    : 'Nothing planned';

export function RaceCountdown({
  weeks,
  today,
  raceDate,
  raceTitle,
}: {
  weeks: RaceWeek[];
  today: string;
  raceDate: string;
  raceTitle: string;
}) {
  const countdown = raceCountdown(today, raceDate);
  const spans = phaseSpans(weeks);
  const namedSpans = spans.filter((span) => span.phaseName !== null);
  const isRaceWeek = weeks.length === 1;
  const currentWeek = weeks[0]!;
  const nothingPlanned = weeks.every((week) => week.plannedSessions === 0);
  const newPlanStartDate = today === currentWeek.weekStart ? today : weeks[1]?.weekStart;
  return (
    <section className="race-countdown" aria-label="Time to race day">
      <p className="race-countdown-amount">
        <strong>{countdown.amount}</strong> {countdown.unit && <span>{countdown.unit}</span>}
      </p>
      {!isRaceWeek && namedSpans.length > 0 && (
        <div
          className="race-phase-strip"
          style={{ '--weeks': weeks.length } as CSSProperties}
          role="img"
          aria-label={`${weeks.length} weeks up to race week: ${namedSpans.map((span) => `${span.phaseName} ${span.weekCount}`).join(', ')}`}
        >
          {weeks.map((week, index) => (
            <i key={week.weekStart} data-current={index === 0 || undefined} />
          ))}
          {namedSpans.map((span) => (
            <span
              key={span.firstWeek}
              data-current={span.firstWeek === 0 || undefined}
              style={{ gridColumn: `${span.firstWeek + 1} / span ${span.weekCount}` }}
            >
              {span.phaseName}
            </span>
          ))}
        </div>
      )}
      {!isRaceWeek && namedSpans.length === 0 ? (
        <p className="race-countdown-line">No training phase covers these weeks yet.</p>
      ) : (
        <p className="race-countdown-line">
          {isRaceWeek ? 'Race week' : 'This week'}:{' '}
          {currentWeek.phaseName && (
            <>
              <b>{currentWeek.phaseName}</b> ·{' '}
            </>
          )}
          {currentWeek.weeklyDurationTarget && (
            <>
              target <b>{targetRangeLabel(currentWeek.weeklyDurationTarget, duration)}</b> ·{' '}
            </>
          )}
          <b>{plannedLabel(currentWeek)}</b>
        </p>
      )}
      {!isRaceWeek && nothingPlanned && (
        <p className="race-countdown-line">
          <a
            href={`/plans?${new URLSearchParams({
              create: '1',
              startDate: newPlanStartDate!,
              title: `Road to ${raceTitle}`.slice(0, 255),
            })}`}
          >
            Create a plan for this race
          </a>
        </p>
      )}
      {!isRaceWeek && (
        <details className="race-weeks-fold">
          <summary>
            Week by week
            <ChevronDown aria-hidden="true" size={14} />
          </summary>
          <div
            className="race-weeks-scroll"
            role="region"
            aria-label="Weeks until race day"
            tabIndex={0}
          >
            <table className="race-weeks">
              <thead>
                <tr>
                  <th scope="col">Week of</th>
                  <th scope="col">Phase</th>
                  <th scope="col">Target</th>
                  <th scope="col">Planned</th>
                </tr>
              </thead>
              <tbody>
                {weeks.map((week) => (
                  <tr key={week.weekStart}>
                    <th scope="row">
                      <a href={calendarAddressForDate(week.weekStart)}>
                        {dateLabel(week.weekStart)}
                      </a>
                    </th>
                    <td>{week.phaseName ?? 'No phase'}</td>
                    <td>{targetRangeLabel(week.weeklyDurationTarget, duration)}</td>
                    <td>{plannedLabel(week)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </section>
  );
}
