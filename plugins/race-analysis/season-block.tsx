import { useState, type ReactNode } from 'react';
import { dateLabel, distance, Button, calendarAddressForDate } from '@athlete-panel/ui';
import {
  racePriorityLabels,
  type RaceAnalysis,
  type WorkspaceState,
  type Period,
  type Plan,
  type RacePlan,
  type TrainingEvent,
} from '@athlete-panel/contracts';
import { RaceProfile, RaceDateLinks } from './race-overview';
import { elevationLabel } from './presentation';
import { isRoadRace } from './race-tabs';
import { SeasonTimeline } from '../training/public/client';
import { activePlan, activePlanPhases, timelineFirstDay } from '../training/public/shared';
import {
  daysToRaceText,
  racesInSeasonBlock,
  gapBeforeRace,
  seasonHeadline,
  seasonLastDay,
  taperAndRecoveryLine,
} from './race-season';

const dateWithYear: Intl.DateTimeFormatOptions = {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
};

function PriorityChip({ priority }: { priority: TrainingEvent['priority'] }) {
  return priority ? (
    <span className="race-priority-chip" data-priority={priority}>
      {racePriorityLabels[priority]}
    </span>
  ) : (
    <span className="race-priority-chip" data-priority="none">
      No priority
    </span>
  );
}

function SeasonBlock({
  races,
  otherRaces,
  children,
  plans,
  racePlans,
  phases,
  today,
  selectedId,
  disabled,
  onSelect,
  onOpen,
}: {
  races: readonly (TrainingEvent & { kind: 'race' })[];
  otherRaces: readonly TrainingEvent[];
  children: ReactNode;
  plans: readonly Plan[];
  racePlans: readonly Pick<RacePlan, 'eventId' | 'target'>[];
  phases: readonly Period[];
  today: string;
  selectedId: string | undefined;
  disabled: boolean;
  onSelect: (raceId: string) => void;
  onOpen: () => void;
}) {
  const activePhases = activePlanPhases(plans, phases, today);
  const past = otherRaces.filter((r) => r.date < today).reverse();
  const later = otherRaces.filter((r) => r.date >= today);
  const [filter, setFilter] = useState(
    past.some((r) => r.id === selectedId)
      ? 'Past'
      : later.some((r) => r.id === selectedId)
        ? 'Later'
        : 'Upcoming',
  );
  const groups = { Upcoming: races, Past: past, Later: later };
  const shown = groups[filter as keyof typeof groups];
  return (
    <section className="race-season" aria-labelledby="race-season-title">
      <header>
        <h2 id="race-season-title">Season</h2>
        <p>
          {races.length ? seasonHeadline(races, today) : 'No races scheduled in the next year.'}
        </p>
      </header>
      {races.length > 0 && (
        <SeasonTimeline
          races={races}
          phases={phases}
          firstDay={timelineFirstDay(activePhases, today)}
          lastDay={seasonLastDay(races, phases)}
          today={today}
          selectedRaceId={selectedId}
          onPhase={
            disabled
              ? undefined
              : (id) => {
                  const phase = phases.find((item) => item.id === id);
                  if (!phase) return;
                  const plan = activePlan(plans, phase.endDate);
                  window.location.assign(
                    plan
                      ? `/plans?focus=${plan.id}&tab=phases&phase=${id}`
                      : calendarAddressForDate(phase.startDate),
                  );
                }
          }
          onRace={
            disabled
              ? undefined
              : (id) => {
                  setFilter('Upcoming');
                  onSelect(id);
                }
          }
        />
      )}
      <div className="season-split season-browser">
        <section>
          <div className="season-filter">
            {Object.entries(groups).map(([name, group]) =>
              name === 'Later' && !group.length ? null : (
                <Button
                  key={name}
                  variant="ghost"
                  aria-pressed={name === filter}
                  onClick={() => setFilter(name)}
                >
                  {name} {group.length}
                </Button>
              ),
            )}
          </div>
          {filter === 'Past' && (
            <Button asChild variant="outline">
              <a href="/races?history=1&year=all">Open race history</a>
            </Button>
          )}
          {!shown.length && <p className="race-hint">No races in this group.</p>}
          <ol className="race-season-races" aria-label="Races of the season">
            {shown.map((race, index) => {
              const target = racePlans.find((plan) => plan.eventId === race.id)?.target;
              return (
                <li key={race.id}>
                  {index > 0 && filter !== 'Past' && (
                    <p className="race-season-gap">
                      {gapBeforeRace(shown[index - 1]!.date, race.date)}
                    </p>
                  )}
                  <div
                    className="race-season-race"
                    data-selected={race.id === selectedId || undefined}
                  >
                    <div className="race-season-race-top">
                      <h3>
                        <button
                          type="button"
                          disabled={disabled}
                          aria-current={race.id === selectedId ? 'true' : undefined}
                          onClick={() => onSelect(race.id)}
                        >
                          {race.title}
                        </button>
                      </h3>
                      <PriorityChip priority={race.priority} />
                    </div>
                    <p>
                      {dateLabel(race.date, { weekday: 'short', ...dateWithYear })} ·{' '}
                      {race.date < today ? 'Past' : daysToRaceText(today, race.date)}
                    </p>
                    {target && <p className="race-season-target">Goal: {target}</p>}
                    <p>{taperAndRecoveryLine(phases, race.date)}</p>
                    {race.id === selectedId && (
                      <Button
                        variant="link"
                        className="selected-race-action"
                        disabled={disabled}
                        onClick={onOpen}
                        aria-label={`View selected race · ${race.title}`}
                      >
                        Open race ↗
                      </Button>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
        </section>
        {children}
      </div>
    </section>
  );
}

export function SeasonPlanner({
  data,
  selectedRace,
  course,
  today,
  disabled,
  onSelect,
  onOpen,
}: {
  data: WorkspaceState;
  selectedRace: TrainingEvent;
  course: RaceAnalysis['course'];
  today: string;
  disabled: boolean;
  onSelect: (id: string) => void;
  onOpen: (destination: 'course' | 'preparation' | 'overview') => void;
}) {
  const racePlan = data.racePlans.find((p) => p.eventId === selectedRace.id);
  const roadRace = isRoadRace(selectedRace);
  const races = racesInSeasonBlock(data.events, today);
  const upcomingIds = new Set(races.map((r) => r.id));
  const otherRaces = data.events
    .filter((e) => e.kind === 'race' && !upcomingIds.has(e.id))
    .sort((a, b) => a.date.localeCompare(b.date));
  return (
    <SeasonBlock
      races={races}
      otherRaces={otherRaces}
      plans={data.plans}
      racePlans={data.racePlans}
      phases={data.periods}
      today={today}
      disabled={disabled}
      selectedId={selectedRace.id}
      onSelect={onSelect}
      onOpen={() => onOpen(roadRace ? 'preparation' : 'overview')}
    >
      <div className="season-preview">
        <header className="season-line">
          <h2>{selectedRace.title}</h2>
          <Button variant="outline" onClick={() => onOpen(roadRace ? 'preparation' : 'overview')}>
            Open race ↗
          </Button>
        </header>
        <div className="season-meta">
          <span>{dateLabel(selectedRace.date, dateWithYear)}</span>
          <RaceDateLinks data={data} date={selectedRace.date} />
        </div>
        {!roadRace && course && (
          <>
            <RaceProfile track={course.analysis} units={data.profile?.units ?? 'metric'} />
            <Button variant="link" onClick={() => onOpen('course')}>
              {distance(course.analysis.distanceMeters, data.profile?.units)} ·{' '}
              {elevationLabel(course.analysis.ascentMeters, data.profile?.units ?? 'metric')} ascent
              ↗
            </Button>
          </>
        )}
        <header className="season-line">
          <h3>Race plan</h3>
          <Button variant="ghost" onClick={() => onOpen('preparation')}>
            Edit plan ↗
          </Button>
        </header>
        <strong>{racePlan?.target || 'No target set'}</strong>
        <p>{racePlan?.briefing}</p>
        <p>{taperAndRecoveryLine(data.periods, selectedRace.date)}</p>
      </div>
    </SeasonBlock>
  );
}
