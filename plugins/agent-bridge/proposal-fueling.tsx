import type { FuelingReview, Workout } from '@athlete-panel/contracts';
import { dateLabel, duration } from '@athlete-panel/ui';

export function ProposalFueling({
  page,
  workout,
}: {
  page: FuelingReview;
  workout?: Workout | null;
}) {
  const trial = page.trial;
  return (
    <section className="proposal-context proposal-fueling" aria-label="Fueling evidence">
      {trial && (
        <>
          <p>Race plan and nutrition settings stay unchanged.</p>
          {workout && (
            <h3>
              {workout.title === trial.instruction ? 'Fueling rehearsal' : workout.title} ·{' '}
              {duration(workout.durationSeconds!)}
              {workout.schedule.kind === 'independent' && ' · ' + dateLabel(workout.schedule.date)}
            </h3>
          )}
          <strong>{trial.instruction}</strong>
          <p>
            {Object.values(trial.intake)
              .filter((v) => v.total !== null)
              .map(
                (v) =>
                  Number(v.total!.toFixed(1)) +
                  ' ' +
                  v.unit +
                  ' ' +
                  { g: 'carbohydrate', ml: 'fluid', mg: 'sodium' }[v.unit],
              )
              .join(' · ')}
          </p>
          {workout?.notes && <p>{workout.notes.replace(trial.instruction, '').trim()}</p>}
        </>
      )}
      <h3>{trial ? 'Why this rehearsal?' : 'Race nutrition evidence'}</h3>
      <p>{page.observation}</p>
      {trial && <p>This amount is untested. Record how it feels.</p>}
      <details>
        <summary>
          Evidence · {page.included} of {page.sessions.length} sessions
        </summary>
        {page.sessions.map((s) => (
          <p key={s.id}>
            <strong>
              {s.title} · {dateLabel(s.date)}
            </strong>
            <br />
            {s.excluded ??
              [
                s.durationSeconds ? duration(s.durationSeconds) : 'Duration unknown',
                s.temperature ?? 'Temperature unknown',
                ...Object.values(s.reported ?? {}).flatMap((v) =>
                  v.perHour == null ? [] : [Number(v.perHour.toFixed(1)) + ' ' + v.hourlyUnit],
                ),
                s.feedback?.stomach === 'mild'
                  ? 'Mild discomfort'
                  : (s.feedback?.stomach ?? 'Comfort unknown'),
              ].join(' · ')}
          </p>
        ))}
        {page.limitations.map((v) => (
          <p key={v}>{v}</p>
        ))}
      </details>
    </section>
  );
}
