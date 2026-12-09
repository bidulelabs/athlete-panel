import { Badge, dateLabel } from '@athlete-panel/ui';
import { racePriorityLabels, type TrainingEvent } from '@athlete-panel/contracts';

const dayLabel = { weekday: 'short', day: 'numeric', month: 'short' } as const;

export function RacesOnTheWayLines({ races }: { races: TrainingEvent[] }) {
  return (
    <ul className="race-on-the-way" aria-label="Races on the way">
      {races.map((race) => (
        <li key={race.id}>
          <b>{race.title}</b>
          {race.priority && ` (${racePriorityLabels[race.priority]})`} is on the way,{' '}
          {dateLabel(race.date, dayLabel)}.
        </li>
      ))}
    </ul>
  );
}

export function RacesOfTheWeek({ races }: { races: TrainingEvent[] }) {
  return races.map((race) => (
    <span key={race.id} className="race-week-race">
      <b>{race.title}</b>
      {race.priority && (
        <Badge variant="outline" title={racePriorityLabels[race.priority]}>
          <span aria-hidden="true">{race.priority}</span>
          <span className="sr-only">{racePriorityLabels[race.priority]}</span>
        </Badge>
      )}
      {dateLabel(race.date, dayLabel)}
    </span>
  ));
}
