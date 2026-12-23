'use client';

import type { ChartsYearRecap, ChartsYearRecapInput } from '@athlete-panel/contracts';
import { ArrowDown, ArrowUp, Mountain } from 'lucide-react';
import {
  Button,
  dateLabel,
  distance,
  duration,
  elevation,
  EmptyState,
  ErrorMessage,
  sportLabel,
  useWorkspace,
} from '@athlete-panel/ui';
import { YearHeatmap } from './year-heatmap';
import {
  busiestDay,
  changeSincePreviousYear,
  climbParts,
  distanceParts,
  everestScale,
  raceTime,
} from './year-recap-figures';
import { useYearRecap } from './use-year-recap';

const nonBreakingSpace = '\u00a0';
const countLabel = (count: number, noun: string) =>
  `${count}${nonBreakingSpace}${noun}${count === 1 ? '' : 's'}`;
const weekdayDate = (date: string) =>
  dateLabel(date, { weekday: 'short', day: 'numeric', month: 'short' });

function Tiles({
  totals,
  previousYearTotals,
  year,
  units,
}: Pick<ChartsYearRecap, 'totals' | 'previousYearTotals'> & { year: number; units?: string }) {
  const distanceTotal = distanceParts(totals.distanceMeters ?? 0, units);
  const climbTotal = climbParts(totals.elevationMeters ?? 0, units);
  const tiles = [
    {
      label: 'Activities',
      value: totals.sessions.toLocaleString('en-GB'),
      change: changeSincePreviousYear(totals.sessions, previousYearTotals?.sessions ?? null),
    },
    {
      label: 'Active days',
      value: totals.activeDays.toLocaleString('en-GB'),
      change: changeSincePreviousYear(totals.activeDays, previousYearTotals?.activeDays ?? null),
    },
    {
      label: 'Hours',
      value: Math.round((totals.durationSeconds ?? 0) / 3600).toLocaleString('en-GB'),
      unit: 'h',
      change: changeSincePreviousYear(
        totals.durationSeconds,
        previousYearTotals?.durationSeconds ?? null,
      ),
    },
    {
      label: 'Distance',
      ...distanceTotal,
      change: changeSincePreviousYear(
        totals.distanceMeters,
        previousYearTotals?.distanceMeters ?? null,
      ),
    },
    {
      label: 'Climbing',
      ...climbTotal,
      change: changeSincePreviousYear(
        totals.elevationMeters,
        previousYearTotals?.elevationMeters ?? null,
      ),
    },
  ];
  return (
    <ul className="year-recap-tiles" aria-label="Totals for the year">
      {tiles.map(({ label, value, unit, change }) => (
        <li className="year-recap-tile" key={label}>
          <dl>
            <dt>{label}</dt>
            <dd>
              <span className="year-recap-value">
                {value}
                {unit && <small>{unit}</small>}
              </span>
              {change && (
                <span className="year-recap-change" data-direction={change.direction}>
                  {change.direction === 'up' && <ArrowUp size={12} aria-hidden="true" />}
                  {change.direction === 'down' && <ArrowDown size={12} aria-hidden="true" />}
                  {change.direction === 'up' && `+${change.percent}%`}
                  {change.direction === 'down' && `−${change.percent}%`}
                  {change.direction === 'same' && 'No change'}
                  <span> vs {year - 1}</span>
                </span>
              )}
            </dd>
          </dl>
        </li>
      ))}
    </ul>
  );
}

function Sports({ sports, units }: { sports: ChartsYearRecap['sports']; units?: string }) {
  const longest = Math.max(1, ...sports.map((sport) => sport.durationSeconds ?? 0));
  return (
    <ul className="year-recap-sports">
      {sports.map((sport) => {
        const distanceTotal = sport.distanceMeters ? distance(sport.distanceMeters, units) : '';
        const climbTotal = sport.elevationMeters ? elevation(sport.elevationMeters, units) : '';
        return (
          <li className="year-recap-sport" data-sport={sport.sport} key={sport.sport}>
            <span className="year-recap-sport-name">{sportLabel(sport.sport)}</span>
            <span className="year-recap-bar" aria-hidden="true">
              <i style={{ width: `${(100 * (sport.durationSeconds ?? 0)) / longest}%` }} />
            </span>
            <span className="year-recap-sport-hours">{duration(sport.durationSeconds)}</span>
            <span>{distanceTotal.replace(' ', nonBreakingSpace)}</span>
            <span>{climbTotal.replace(' ', nonBreakingSpace)}</span>
            <span>{countLabel(sport.sessions, 'session')}</span>
          </li>
        );
      })}
    </ul>
  );
}

function Highlights({
  highlights,
  units,
}: {
  highlights: ChartsYearRecap['highlights'];
  units?: string;
}) {
  const { longestRun, longestOuting, biggestClimb, recordWeek, longestStreak } = highlights;
  const cards = [
    longestRun && {
      label: 'Longest run',
      value: distance(longestRun.distanceMeters, units),
      detail: longestRun.title,
      when: [
        weekdayDate(longestRun.date),
        longestRun.durationSeconds && duration(longestRun.durationSeconds),
      ]
        .filter(Boolean)
        .join(' · '),
    },
    longestOuting && {
      label: 'Longest outing',
      value: duration(longestOuting.durationSeconds),
      detail: longestOuting.title,
      when: `${weekdayDate(longestOuting.date)} · ${sportLabel(longestOuting.sport).toLowerCase()}`,
    },
    biggestClimb && {
      label: 'Biggest climb',
      value: elevation(biggestClimb.elevationMeters, units),
      detail: biggestClimb.title,
      when: weekdayDate(biggestClimb.date),
    },
    recordWeek && {
      label: 'Record week',
      value: duration(recordWeek.durationSeconds),
      detail: `Week of ${dateLabel(recordWeek.weekStart, { day: 'numeric', month: 'long' })}`,
      when: countLabel(recordWeek.sessions, 'session'),
    },
    longestStreak && {
      label: 'Longest streak',
      value: countLabel(longestStreak.days, 'day'),
      detail: 'Active every day',
      when: `${dateLabel(longestStreak.firstDay)} to ${dateLabel(longestStreak.lastDay)}`,
    },
  ].filter((card) => card !== null);
  return (
    <ul className="year-recap-cards">
      {cards.map(({ label, value, detail, when }) => (
        <li className="year-recap-card" key={label}>
          <p className="year-recap-card-label">{label}</p>
          <p className="year-recap-card-value">{value.replace(' ', nonBreakingSpace)}</p>
          <p>{detail}</p>
          <p className="year-recap-card-when">{when}</p>
        </li>
      ))}
    </ul>
  );
}

function Races({ races, units }: { races: ChartsYearRecap['races']; units?: string }) {
  return (
    <ul className="year-recap-races">
      {races.map(({ id, date, title, result }) => (
        <li className="year-recap-race" key={id}>
          <span className="year-recap-race-date">{weekdayDate(date)}</span>
          <strong>{title}</strong>
          <span className="year-recap-race-result">
            {result
              ? [
                  result.distanceMeters && distance(result.distanceMeters, units),
                  result.elevationMeters && elevation(result.elevationMeters, units),
                  result.durationSeconds != null &&
                    (result.official ? 'Official ' : '') + raceTime(result.durationSeconds),
                ]
                  .filter(Boolean)
                  .join(' · ')
              : 'No result recorded'}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function YearRecapBody({ year, lastDay }: ChartsYearRecapInput) {
  const { data } = useWorkspace();
  const units = data.profile?.units;
  const { recap, error, retry } = useYearRecap({ year, lastDay });
  if (error)
    return (
      <div className="year-recap-status">
        <ErrorMessage error={error} />
        <Button variant="outline" onClick={retry}>
          Try again
        </Button>
      </div>
    );
  if (!recap)
    return (
      <p className="year-recap-status" role="status">
        Loading your year…
      </p>
    );
  if (!recap.totals.sessions)
    return (
      <EmptyState title={`Nothing recorded in ${year} yet`}>
        Completed workouts and imported activities will appear here.
      </EmptyState>
    );
  const scale = everestScale(recap.totals.elevationMeters);
  const busiest = busiestDay(recap.days);
  return (
    <div className="year-recap-content">
      {scale && (
        <p className="year-recap-scale">
          <Mountain size={16} aria-hidden="true" />
          {scale}
        </p>
      )}
      <Tiles
        totals={recap.totals}
        previousYearTotals={recap.previousYearTotals}
        year={year}
        units={units}
      />
      <section aria-labelledby="year-recap-sports">
        <h3 id="year-recap-sports">By sport</h3>
        <Sports sports={recap.sports} units={units} />
      </section>
      <section aria-labelledby="year-recap-days">
        <h3 id="year-recap-days">Every day</h3>
        <YearHeatmap year={year} lastDay={lastDay} days={recap.days} />
        <p className="year-recap-days-summary">
          Active on {countLabel(recap.totals.activeDays, 'day')}.
          {busiest &&
            ` Busiest day: ${duration(busiest.durationSeconds)} on ${dateLabel(busiest.date, { day: 'numeric', month: 'long' })}.`}
        </p>
      </section>
      <section aria-labelledby="year-recap-highlights">
        <h3 id="year-recap-highlights">Highlights</h3>
        <Highlights highlights={recap.highlights} units={units} />
      </section>
      {recap.races.length > 0 && (
        <section aria-labelledby="year-recap-races">
          <h3 id="year-recap-races">Races</h3>
          <Races races={recap.races} units={units} />
        </section>
      )}
      <p className="year-recap-footnote">
        Totals add up the sessions that recorded each measure.
        {recap.previousYearTotals &&
          ` Changes compare 1 January to ${dateLabel(lastDay, { day: 'numeric', month: 'long' })} with the same days of ${year - 1}.`}
      </p>
    </div>
  );
}
