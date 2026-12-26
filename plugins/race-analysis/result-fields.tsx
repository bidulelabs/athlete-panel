import { useState } from 'react';
import { Button, Field, Input, Textarea, distance, elevation } from '@athlete-panel/ui';
import {
  resultLabels,
  safeResultsUrl,
  raceReviewLessonLimit,
  type RaceReview,
} from '@athlete-panel/contracts';
import { clockText, unitMeters } from './history-filters';
import { watchClocks } from './race-review';

export function watchDifferenceText(seconds: number) {
  if (seconds === 0) return 'Same duration';
  const difference = Math.abs(seconds);
  return clockText(difference, difference < 3600) + (seconds > 0 ? ' longer' : ' shorter');
}

export function WatchSummary({
  watch,
  review,
  units,
}: {
  watch: NonNullable<RaceReview['activity']>;
  review: RaceReview;
  units: string;
}) {
  const pace =
    watch.durationSeconds != null && watch.distanceMeters
      ? clockText((watch.durationSeconds * unitMeters(units)) / watch.distanceMeters, true)
      : null;
  return (
    <p className="race-watch-summary">
      <strong>Watch · {clockText(watch.durationSeconds)}</strong>
      <span>
        {[
          watchClocks(watch, review.raceDate, review.timezone).startedAt + ' start',
          watch.distanceMeters != null && distance(watch.distanceMeters, units),
          watch.elevationGainMeters != null &&
            elevation(watch.elevationGainMeters, units) + ' ascent',
          watch.averageHeartRate != null && watch.averageHeartRate + ' bpm',
          pace && pace + (units === 'imperial' ? ' /mi' : ' /km'),
        ]
          .filter(Boolean)
          .join(' · ')}
      </span>
    </p>
  );
}

function PublishedInputs({
  review,
  busy,
  fields,
}: {
  review: RaceReview;
  busy: boolean;
  fields: readonly (keyof typeof resultLabels)[];
}) {
  return (
    <div className="race-result-grid">
      {fields.map((name) => {
        const text = ['scoreProvider', 'distanceClass', 'categoryLabel', 'genderLabel'].includes(
          name,
        );
        const numeric = text
          ? { type: 'text', maxLength: 100 }
          : {
              type: 'number',
              step: ['raceScore', 'publishedDistanceMeters', 'publishedAscentMeters'].includes(name)
                ? 'any'
                : 1,
              min:
                name === 'publishedDistanceMeters'
                  ? 0.01
                  : name.endsWith('Rank') || name.endsWith('FieldSize')
                    ? 1
                    : 0,
            };
        return (
          <Field key={name} label={resultLabels[name]}>
            <Input {...numeric} name={name} readOnly={busy} defaultValue={review[name] ?? ''} />
          </Field>
        );
      })}
    </div>
  );
}

export function FinishFields({
  review,
  outcome,
  units,
  busy,
  onClear,
}: {
  onClear: () => void;
  review: RaceReview;
  outcome: string;
  units: string;
  busy: boolean;
}) {
  const [hasFinishDraft, setHasFinishDraft] = useState(false);
  const [hasPartialDraft, setHasPartialDraft] = useState(false);
  const hasPlacement = !!(
    review.genderLabel ||
    review.genderRank ||
    review.genderFieldSize ||
    review.categoryLabel ||
    review.categoryRank ||
    review.categoryFieldSize ||
    review.overallRank ||
    review.overallFieldSize
  );
  const finish =
    hasFinishDraft ||
    outcome === 'finished' ||
    review.officialSeconds != null ||
    hasPlacement ||
    review.winnerGapSeconds != null ||
    review.raceScore != null ||
    review.scoreProvider;
  const partial =
    hasPartialDraft ||
    ['didNotFinish', 'missedCutoff', 'stoppedAtStation'].includes(outcome) ||
    review.partialDistanceMeters != null;
  return (
    <>
      <div
        hidden={!finish}
        className="race-finish-fields"
        onInput={(e) =>
          setHasFinishDraft([...e.currentTarget.querySelectorAll('input')].some((i) => !!i.value))
        }
      >
        <Field label="Official time" hint="H:MM:SS · Hours can exceed 24.">
          <Input
            name="officialSeconds"
            placeholder="1:42:08"
            readOnly={busy}
            defaultValue={review.officialSeconds == null ? '' : clockText(review.officialSeconds)}
          />
        </Field>
        <details open={hasPlacement}>
          <summary>Placing and field sizes</summary>
          <PublishedInputs
            review={review}
            busy={busy}
            fields={['overallRank', 'overallFieldSize']}
          />
          <PublishedInputs
            review={review}
            busy={busy}
            fields={[
              'genderLabel',
              'categoryLabel',
              'genderRank',
              'categoryRank',
              'genderFieldSize',
              'categoryFieldSize',
            ]}
          />
        </details>
        <details
          open={
            review.raceScore != null || review.winnerGapSeconds != null || !!review.scoreProvider
          }
        >
          <summary>Winner gap and race score</summary>
          <p className="race-hint">
            Only the score for this edition belongs here. Leave a profile index out.
          </p>
          <PublishedInputs
            review={review}
            busy={busy}
            fields={['winnerGapSeconds', 'raceScore', 'scoreProvider']}
          />
        </details>
        {outcome !== 'finished' && (
          <Button
            variant="outline"
            type="button"
            disabled={busy}
            onClick={(e) => {
              e.currentTarget.parentElement?.querySelectorAll('input').forEach((input) => {
                input.value = '';
              });
              setHasFinishDraft(false);
              onClear();
            }}
          >
            Clear official time and placing
          </Button>
        )}
      </div>
      <details>
        <summary>Published totals and course</summary>
        <p className="race-hint">
          Enter only reported values. Planned and measured distances stay separate.
        </p>
        <PublishedInputs
          review={review}
          busy={busy}
          fields={[
            'starters',
            'finishers',
            'dnfs',
            'distanceClass',
            'publishedDistanceMeters',
            'publishedAscentMeters',
          ]}
        />
      </details>
      <div
        hidden={!partial}
        onInput={(e) => setHasPartialDraft(!!e.currentTarget.querySelector('input')?.value)}
      >
        <Field label={'Partial distance (' + (units === 'imperial' ? 'mi' : 'km') + ')'}>
          <Input
            name="partialDistanceMeters"
            type="number"
            min={0}
            step="any"
            inputMode="decimal"
            readOnly={busy}
            defaultValue={
              review.partialDistanceMeters == null
                ? ''
                : review.partialDistanceMeters / unitMeters(units)
            }
          />
        </Field>
      </div>
    </>
  );
}

export function ReflectionFields({ review, busy }: { review: RaceReview; busy: boolean }) {
  return (
    <>
      {review.resultsUrl && !safeResultsUrl(review.resultsUrl) && (
        <label>
          <input type="checkbox" name="removeHiddenLink" disabled={busy} /> Clear the earlier
          private results link. Leave unchecked to preserve it.
        </label>
      )}
      <Field
        label="Official results URL"
        hint="Public links only, without credentials or URL parameters."
      >
        <Input
          type="url"
          name="resultsUrl"
          maxLength={2048}
          defaultValue={safeResultsUrl(review.resultsUrl) ?? ''}
          readOnly={busy}
        />
      </Field>
      <Field label="Your explanation">
        <Textarea
          name="explanation"
          maxLength={4000}
          defaultValue={review.explanation}
          readOnly={busy}
        />
      </Field>
      {review.lessons.length < raceReviewLessonLimit && (
        <>
          {review.lessons.length === raceReviewLessonLimit - 1 && (
            <p className="race-hint">One lesson left. Choose either Repeat or Change.</p>
          )}
          <Field label="Repeat next time">
            <Textarea name="repeat" maxLength={500} readOnly={busy} />
          </Field>
          <Field label="Change next time">
            <Textarea name="change" maxLength={500} readOnly={busy} />
          </Field>
        </>
      )}
    </>
  );
}

export function RatingFields({ review, busy }: { review: RaceReview; busy: boolean }) {
  return (
    <div className="race-result-grid">
      {(
        [
          ['perceivedEffort', 'Perceived effort (0–10)'],
          ['satisfaction', 'Satisfaction (0–10)'],
        ] as const
      ).map(([name, label]) => (
        <Field label={label} key={name}>
          <Input
            type="number"
            inputMode="numeric"
            min={0}
            max={10}
            step={1}
            name={name}
            defaultValue={review[name] ?? ''}
            readOnly={busy}
          />
        </Field>
      ))}
    </div>
  );
}
