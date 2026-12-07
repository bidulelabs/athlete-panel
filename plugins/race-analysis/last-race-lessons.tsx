import { Badge, dateLabel } from '@athlete-panel/ui';
import type { TrainingEvent, WorkspaceState } from '@athlete-panel/contracts';
import { kindLabels } from './race-review-lessons';

export function LastRaceLessons({
  data,
  race,
}: {
  data: Pick<WorkspaceState, 'events' | 'raceReviews'>;
  race: Pick<TrainingEvent, 'id' | 'date'>;
}) {
  const lastReview = data.raceReviews
    .filter(
      (review) =>
        review.eventId !== race.id && review.raceDate < race.date && review.lessons.length > 0,
    )
    .sort((a, b) => b.raceDate.localeCompare(a.raceDate))[0];
  const lastRace = data.events.find((event) => event.id === lastReview?.eventId);
  if (!lastReview || !lastRace) return null;
  return (
    <section className="race-lessons" aria-labelledby="race-last-lessons-title">
      <h2 id="race-last-lessons-title">Lessons from {lastRace.title}</h2>
      <p className="race-hint">
        {dateLabel(lastReview.raceDate)} ·{' '}
        <a href={`/races?race=${lastRace.id}&tab=review`}>Open its review</a>
      </p>
      <ul>
        {lastReview.lessons.map((lesson) => (
          <li key={lesson.id}>
            <Badge variant={lesson.kind === 'repeat' ? 'secondary' : 'outline'}>
              {kindLabels[lesson.kind]}
            </Badge>
            <p>{lesson.text}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}
