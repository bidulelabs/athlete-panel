import { dateLabel } from '@athlete-panel/ui';
import {
  racePriorityLabels,
  type Period,
  type RacePlan,
  type TrainingEvent,
} from '@athlete-panel/contracts';
import {
  daysToRaceText,
  gapBeforeRace,
  seasonHeadline,
  seasonTimeline,
  taperAndRecoveryLine,
} from './race-season';

const dateWithYear: Intl.DateTimeFormatOptions = {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
};
const minimumLabelWidthPercent = 9;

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
  racePlans,
  phases,
  today,
  selectedId,
  disabled,
  onSelect,
}: {
  races: readonly (TrainingEvent & { kind: 'race' })[];
  racePlans: readonly Pick<RacePlan, 'eventId' | 'target'>[];
  phases: readonly Period[];
  today: string;
  selectedId: string | undefined;
  disabled: boolean;
  onSelect: (raceId: string) => void;
}) {
  const timeline = seasonTimeline(races, phases, today);
  return (
    <section className="race-season" aria-labelledby="race-season-title">
      <header>
        <h2 id="race-season-title">Season</h2>
        <p>{seasonHeadline(races, today)}</p>
      </header>
      <div className="race-season-rail" aria-hidden="true">
        <div className="race-season-track">
          {timeline.phaseBands.map((band) => (
            <span
              key={band.id}
              data-role={band.role}
              style={{ left: `${band.left}%`, width: `${band.width}%` }}
            >
              {band.width >= minimumLabelWidthPercent && band.name}
            </span>
          ))}
          {timeline.raceMarks.map((mark) => (
            <i
              key={mark.id}
              data-selected={mark.id === selectedId || undefined}
              style={{ left: `${mark.left}%` }}
            >
              <b data-priority={mark.priority ?? 'none'}>{mark.priority}</b>
            </i>
          ))}
        </div>
        <p className="race-season-dates">
          <span>{dateLabel(timeline.firstDay, dateWithYear)}</span>
          <span>{dateLabel(timeline.lastDay, dateWithYear)}</span>
        </p>
        <p className="race-season-legend">
          <span data-role="build">Base, build or peak</span>
          <span data-role="taper">Taper</span>
          <span data-role="recovery">Recovery</span>
          <span>Phases come from your plan. The marks are your races.</span>
        </p>
      </div>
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
