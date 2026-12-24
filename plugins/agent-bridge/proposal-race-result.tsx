import { intervalLabel, intervalPath, type RaceReview } from '@athlete-panel/contracts';
import { snapshotTiming } from '../training/public/shared';

const labels = {
  outcome: 'Outcome',
  officialSeconds: 'Official time',
  overallRank: 'Overall place',
  overallFieldSize: 'Overall field size',
  categoryRank: 'Category place',
  categoryFieldSize: 'Category field size',
  resultsUrl: 'Results URL',
  partialDistanceMeters: 'Partial distance (m)',
};
const outcomes = {
  finished: 'Finished',
  didNotFinish: 'Did not finish',
  stoppedAtStation: 'Stopped at a station',
  missedCutoff: 'Missed cutoff',
  didNotStart: 'Did not start',
};
function elapsed(seconds: number) {
  const n = Math.round(seconds);
  return [
    Math.floor(n / 3600),
    String(Math.floor(n / 60) % 60).padStart(2, '0'),
    String(n % 60).padStart(2, '0'),
  ].join(':');
}
type Field = keyof typeof labels;
function display(key: Field, review: RaceReview | null) {
  const value = review?.[key];
  if (value == null) return 'Empty';
  if (key === 'outcome' && review?.outcome) return outcomes[review.outcome];
  return key === 'officialSeconds' ? elapsed(Number(value)) : String(value);
}
export function ProposalRaceResult({
  before,
  after,
  title,
  watch,
  raceAnalysisEnabled,
}: {
  raceAnalysisEnabled: boolean;
  before: RaceReview | null;
  after: RaceReview;
  title: string;
  watch?: number | null;
}) {
  const snapshot = snapshotTiming(after);
  return (
    <article className="proposal-recordings" aria-label="Race result changes">
      <h3>
        {title} · {after.raceDate}
      </h3>
      <p>
        {before
          ? 'Update the existing review. Its plan snapshot stays unchanged.'
          : after.planned
            ? 'Create a review with a copy of the saved plan (revision ' +
              after.planned.planRevision +
              '). ' +
              (snapshot === 'beforeStart'
                ? 'Pre-race snapshot.'
                : snapshot === 'afterStart'
                  ? 'Captured after the start.'
                  : 'Timing relative to start unknown.')
            : 'Create a result without a plan.'}
      </p>
      {(Object.keys(labels) as Field[])
        .filter((key) => (before?.[key] ?? null) !== (after[key] ?? null))
        .map((key) => (
          <p key={key}>
            <strong>{labels[key]}</strong> · Owner input
            <br />
            {display(key, before)} → {after[key] == null ? 'Clear' : display(key, after)}
          </p>
        ))}
      {watch != null && (
        <p>
          Watch duration · {elapsed(watch)}
          {after.officialSeconds != null && watch !== after.officialSeconds && (
            <>
              {' '}
              · {elapsed(Math.abs(watch - after.officialSeconds))}{' '}
              {watch > after.officialSeconds ? 'longer' : 'shorter'} than the official time. Check
              both times.
            </>
          )}
        </p>
      )}
      {after.lessons.slice(before?.lessons.length ?? 0).map((l) => (
        <p key={l.id}>
          <strong>Assistant suggestion · {l.kind === 'repeat' ? 'Repeat' : 'Change'}</strong>
          <br />
          Add “{l.text}”
          {l.evidence && (
            <>
              <br />
              {raceAnalysisEnabled ? (
                <a href={intervalPath(after.eventId, l.evidence)} target="_blank" rel="noreferrer">
                  Inspect {intervalLabel(l.evidence)}
                </a>
              ) : (
                <span>{intervalLabel(l.evidence)} · Race analysis unavailable</span>
              )}
            </>
          )}
        </p>
      ))}
      <p>Reject and request a revision if any fact or suggestion needs changing.</p>
    </article>
  );
}
