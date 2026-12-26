import {
  intervalLabel,
  intervalPath,
  type RaceReview,
  type ProposalDetails,
  resultLabels as labels,
  safeResultsUrl,
} from '@athlete-panel/contracts';
import {
  describeLimiters,
  currentEvidence,
  resultDiscrepancies,
  snapshotTiming,
} from '../training/public/shared';

const answerLabels = {
  limiters: 'What limited you',
  limiterNote: 'Private feedback note',
  perceivedEffort: 'Perceived effort',
  satisfaction: 'Satisfaction',
};
type Answer = keyof typeof answerLabels;
function answer(key: Answer, review: RaceReview | null) {
  if (key === 'limiters') return describeLimiters(review?.limiters);
  const value = review?.[key];
  return value == null ? 'Not answered' : typeof value === 'number' ? value + '/10' : value;
}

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
// Result proposals can only patch these fields and append lessons. Base consent
// on the actual diff, including explicit clears and unchanged existing results.
export function raceResultDiff(
  before: RaceReview | null,
  after: RaceReview,
  hiddenLinks?: ProposalDetails['withheldResultLinks'],
) {
  const answers = (Object.keys(answerLabels) as Answer[]).filter(
    (key) => JSON.stringify(before?.[key] ?? null) !== JSON.stringify(after[key] ?? null),
  );
  const added =
    (after.resultEvidence?.length ?? 0) > (before?.resultEvidence?.length ?? 0)
      ? after.resultEvidence?.at(-1)?.values
      : undefined;
  const fields = (Object.keys(labels) as Field[]).filter(
    (key) =>
      added?.[key] !== undefined ||
      (before?.[key] ?? null) !== (after[key] ?? null) ||
      (key === 'resultsUrl' && hiddenLinks?.before !== hiddenLinks?.after),
  );
  const lessons = after.lessons.slice(before?.lessons.length ?? 0);
  const source = fields.length ? after.resultEvidence?.at(-1)?.source : undefined;
  const clears = fields.filter(
    (key) => after[key] == null && !(key === 'resultsUrl' && hiddenLinks?.after),
  );
  const confirmation = [
    source && source !== 'owner'
      ? 'I confirm the selected source, runner and official facts.'
      : 'I confirm the official facts.',
    clears.length > 0 && 'I approve clearing the indicated fields.',
    lessons.length > 0 &&
      'I approve adding the proposed ' + (lessons.length === 1 ? 'lesson.' : 'lessons.'),
  ]
    .filter(Boolean)
    .join(' ');
  return {
    fields,
    lessons,
    source,
    answers,
    confirmation: answers.length ? 'I confirm these are my reported answers.' : confirmation,
    lessonsOnly: fields.length === 0 && lessons.length > 0,
  };
}

function display(key: Field, review: RaceReview | null) {
  const value = review?.[key];
  if (value == null) return 'Empty';
  if (key === 'resultsUrl' && !safeResultsUrl(String(value))) return 'Hidden link';
  if (key === 'outcome' && review?.outcome) return outcomes[review.outcome];
  return key === 'officialSeconds' ? elapsed(Number(value)) : String(value);
}
export function ProposalRaceResult({
  before,
  after,
  hiddenLinks,
  title,
  watch,
  raceAnalysisEnabled,
}: {
  raceAnalysisEnabled: boolean;
  before: RaceReview | null;
  hiddenLinks?: ProposalDetails['withheldResultLinks'];
  after: RaceReview;
  title: string;
  watch?: number | null;
}) {
  const snapshot = snapshotTiming(after);
  const saved = currentEvidence(before ?? undefined);
  const { fields, lessons, lessonsOnly, source, answers } = raceResultDiff(
    before,
    after,
    hiddenLinks,
  );
  const external = source && source !== 'owner' ? source : null;
  return (
    <article
      className="proposal-recordings"
      aria-label={
        answers.length
          ? 'Race feedback changes'
          : lessonsOnly
            ? 'Race lesson changes'
            : 'Race result changes'
      }
    >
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
            : lessonsOnly || answers.length
              ? 'Create a race review.'
              : 'Create a result without a plan.'}
        {(lessonsOnly || answers.length > 0) && ' The official result stays unchanged.'}
      </p>
      {answers.length > 0 && (
        <p>Athlete report · {before ? 'Review revision ' + before.revision : 'First review'}</p>
      )}
      {answers.map((key) => (
        <p key={key}>
          <strong>{answerLabels[key]}</strong>
          <br />
          {answer(key, before)} → {after[key] == null ? 'Clear' : answer(key, after)}
        </p>
      ))}
      {external && (
        <p>
          <strong>
            Selected {external.kind} · {external.provider}
          </strong>
          <br />
          {external.eventName} · {external.date} · {external.variant} {external.editionRef} · Runner{' '}
          {external.runnerRef}
          <br />
          <a target="_blank" rel="noreferrer" href={external.url}>
            {external.url}
          </a>{' '}
          · Checked {external.checkedOn}
          <br />
          Confirm the runner and each change. Reject and request a revision to retain any disputed
          field.
        </p>
      )}
      {fields.length > 0 && resultDiscrepancies(after).map((m) => <p key={m}>{m}</p>)}
      {fields.map((key) => {
        const previous = saved.find((e) => e.values[key] !== undefined);
        const prior = previous?.source;
        const sameValue = before?.[key] != null && before[key] === after[key];
        return (
          <p key={key}>
            <strong>{labels[key]}</strong>
            {sameValue && ' · Source only'}
            <br />
            {previous && (
              <>
                Saved ·{' '}
                {previous.status === 'legacy' ? (
                  'Earlier entry'
                ) : prior && prior !== 'owner' ? (
                  <>
                    <a target="_blank" rel="noreferrer" href={prior.url}>
                      {prior.provider}
                    </a>{' '}
                    · {prior.kind} · {prior.eventName} · {prior.date} · {prior.variant}{' '}
                    {prior.editionRef} · Runner {prior.runnerRef} · Checked {prior.checkedOn}
                  </>
                ) : (
                  'Owner entry'
                )}
                <br />
              </>
            )}
            Proposed · {external ? external.provider : 'Owner input'}
            <br />
            {sameValue ? (
              <>{display(key, before)} stays unchanged</>
            ) : (
              <>
                {key === 'resultsUrl' && hiddenLinks?.before ? 'Hidden link' : display(key, before)}{' '}
                →{' '}
                {key === 'resultsUrl' && hiddenLinks?.after
                  ? 'Hidden link'
                  : after[key] == null
                    ? 'Clear'
                    : display(key, after)}
              </>
            )}
          </p>
        );
      })}
      {watch != null && (
        <p>
          Watch duration · {elapsed(watch)}
          {after.officialSeconds != null && watch !== after.officialSeconds && (
            <>
              {' '}
              · {elapsed(Math.abs(watch - after.officialSeconds))}{' '}
              {watch > after.officialSeconds ? 'longer' : 'shorter'} than the official time. Check
              both times. Watch minus official · {watch > after.officialSeconds ? '+' : ''}
              {watch - after.officialSeconds} s.
            </>
          )}
        </p>
      )}
      {lessons.map((l) => (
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
