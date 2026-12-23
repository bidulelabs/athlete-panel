import { useState } from 'react';
import { Button, Field, Input, Textarea, distance, elevation } from '@athlete-panel/ui';
import { raceReviewLessonLimit, type RaceReview } from '@athlete-panel/contracts';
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

export function FinishFields({
  review,
  outcome,
  units,
  busy,
}: {
  review: RaceReview;
  outcome: string;
  units: string;
  busy: boolean;
}) {
  const [hasFinishDraft, setHasFinishDraft] = useState(false);
  const [hasPartialDraft, setHasPartialDraft] = useState(false);
  const finish =
    hasFinishDraft ||
    outcome === 'finished' ||
    review.officialSeconds != null ||
    review.overallRank != null ||
    review.categoryRank != null ||
    review.overallFieldSize != null ||
    review.categoryFieldSize != null;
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
        <details
          open={
            !!(
              review.overallRank ||
              review.categoryRank ||
              review.overallFieldSize ||
              review.categoryFieldSize
            )
          }
        >
          <summary>Placing and field sizes</summary>
          <div className="race-result-grid">
            {(
              [
                ['overallRank', 'Overall place'],
                ['overallFieldSize', 'Overall field size'],
                ['categoryRank', 'Category place'],
                ['categoryFieldSize', 'Category field size'],
              ] as const
            ).map(([field, label]) => (
              <Field key={field} label={label}>
                <Input
                  name={field}
                  type="number"
                  min={1}
                  step={1}
                  inputMode="numeric"
                  defaultValue={review[field] ?? ''}
                  readOnly={busy}
                />
              </Field>
            ))}
          </div>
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
            }}
          >
            Clear official time and placing
          </Button>
        )}
      </div>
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
      <Field label="Official results URL">
        <Input
          type="url"
          name="resultsUrl"
          maxLength={2048}
          defaultValue={review.resultsUrl ?? ''}
          readOnly={busy}
        />
      </Field>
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
