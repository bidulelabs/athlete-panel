import { dateLabel } from '@athlete-panel/ui';
import {
  racePriorityLabels,
  type Period,
  type Plan,
  type RacePlan,
  type TrainingEvent,
} from '@athlete-panel/contracts';
import { SeasonTimeline } from '../training/public/client';
import { activePlanPhases, timelineFirstDay } from '../training/public/shared';
import {
  daysToRaceText,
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

export function SeasonBlock({
  races,
  plans,
  racePlans,
  phases,
  today,
  selectedId,
  disabled,
  onSelect,
}: {
  races: readonly (TrainingEvent & { kind: 'race' })[];
  plans: readonly Plan[];
  racePlans: readonly Pick<RacePlan, 'eventId' | 'target'>[];
  phases: readonly Period[];
  today: string;
  selectedId: string | undefined;
  disabled: boolean;
  onSelect: (raceId: string) => void;
}) {
  const activePhases = activePlanPhases(plans, phases, today);
  return (
    <section className="race-season" aria-labelledby="race-season-title">
      <header>
        <h2 id="race-season-title">Season</h2>
        <p>{seasonHeadline(races, today)}</p>
      </header>
      <SeasonTimeline
        races={races}
        phases={phases}
        firstDay={timelineFirstDay(activePhases, today)}
        lastDay={seasonLastDay(races, phases)}
        today={today}
        selectedRaceId={selectedId}
      />
      <ol className="race-season-races" aria-label="Races of the season">
        {races.map((race, index) => {
          const target = racePlans.find((plan) => plan.eventId === race.id)?.target;
          return (
            <li key={race.id}>
              {index > 0 && (
                <p className="race-season-gap">
                  {gapBeforeRace(races[index - 1]!.date, race.date)}
                </p>
              )}
              <div className="race-season-race" data-selected={race.id === selectedId || undefined}>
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
                  {daysToRaceText(today, race.date)}
                </p>
                {target && <p className="race-season-target">Goal: {target}</p>}
                <p>{taperAndRecoveryLine(phases, race.date)}</p>
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
