import { useEffect, useRef, useState } from 'react';
import {
  resultLabels,
  resultKeys,
  safeResultsUrl,
  type ResultDesignation,
  type RaceReview,
  type ResultField,
  type PublishedSource,
} from '@athlete-panel/contracts';
import { Field, Input } from '@athlete-panel/ui';
import { currentEvidence, resultDiscrepancies } from '../training/public/shared';
import { factText, signedDifference, sourceName } from './published-details';
import type { ResultValues } from './race-review-form';

export function UseSource({
  selection,
  today,
  review,
  busy,
}: {
  selection: ResultDesignation;
  today: string;
  review: RaceReview;
  busy: boolean;
}) {
  const [use, setUse] = useState(false);
  const existing = resultKeys.filter(
    (k) => review[k] != null && (k !== 'resultsUrl' || safeResultsUrl(review.resultsUrl)),
  );
  return (
    <section className="race-source">
      <label className="checkbox-row">
        <input
          type="checkbox"
          name="published"
          disabled={busy}
          checked={use}
          onChange={(event) => setUse(event.target.checked)}
        />
        Use {selection.provider} for changed result fields
      </label>
      {use && (
        <>
          <p className="race-hint">
            <a target="_blank" rel="noreferrer" href={selection.url}>
              {selection.kind === 'organizer' ? 'Organizer' : 'Directory'}
            </a>{' '}
            · {selection.eventName} · {selection.date} · {selection.variant} · Runner{' '}
            {selection.runnerRef}
          </p>
          <Field label="Date checked">
            <Input
              type="date"
              name="checkedOn"
              required
              min={selection.date}
              max={today}
              defaultValue={today}
              readOnly={busy}
            />
          </Field>
          {existing.length > 0 && (
            <details>
              <summary>Confirm existing values with this source</summary>
              {existing.map((key) => (
                <label key={key} className="checkbox-row">
                  <input type="checkbox" name="attribute" value={key} disabled={busy} />
                  {resultLabels[key]} · {factText(key, review[key])}
                </label>
              ))}
            </details>
          )}
        </>
      )}
    </section>
  );
}
export type ResultPreview = { source?: PublishedSource; keys: ResultField[]; edited: ResultValues };
function sourceDetails(source: PublishedSource) {
  return [
    source.variant,
    source.editionRef && 'Edition ' + source.editionRef,
    'Runner ' + source.runnerRef,
    'Checked ' + source.checkedOn,
  ]
    .filter(Boolean)
    .join(' · ');
}
export function ResultChanges({ preview, review }: { preview: ResultPreview; review: RaceReview }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.focus();
  }, []);
  const { edited, source, keys } = preview;
  const previous = currentEvidence(review);
  const [kept, setKept] = useState<ResultField[]>([]);
  const resolved = { ...edited, ...Object.fromEntries(kept.map((k) => [k, review[k]])) };
  const choose = (key: ResultField, keep: boolean) =>
    setKept((saved) => (keep ? [...saved, key] : saved.filter((field) => field !== key)));
  const watch = edited.activity?.durationSeconds;
  const incoming = sourceName(source ?? 'owner');
  return (
    <div className="race-changes" ref={ref} tabIndex={-1} aria-label="Review changed result fields">
      <strong>Check each change · {incoming}</strong>
      {source && <span>{sourceDetails(source)}</span>}
      {watch != null && resolved.officialSeconds != null && (
        <span>Watch minus official · {signedDifference(watch - resolved.officialSeconds)}</span>
      )}
      {resultDiscrepancies(resolved).map((warning) => (
        <span key={warning}>{warning}</span>
      ))}
      {keys.map((key) => {
        const saved = review[key];
        const prior = previous.find((e) => e.values[key] !== undefined);
        const old = prior?.status === 'confirmed' ? sourceName(prior.source) : 'Earlier entry';
        const next = edited[key] == null ? 'Clear' : factText(key, edited[key]);
        return (
          <section key={key}>
            <strong>
              {resultLabels[key]}
              {saved != null && (saved === edited[key] ? ' · Source change' : ' · Conflict')}
            </strong>
            {saved == null ? (
              <p>Empty → {next}</p>
            ) : (
              <>
                <label>
                  <input
                    type="radio"
                    name={'choice-' + key}
                    value="keep"
                    onChange={() => choose(key, true)}
                    required
                  />
                  Keep {factText(key, saved)} · {old}
                  {prior?.status === 'confirmed' &&
                    prior.source !== 'owner' &&
                    ' · ' + sourceDetails(prior.source)}
                </label>
                <label>
                  <input
                    type="radio"
                    name={'choice-' + key}
                    value="use"
                    onChange={() => choose(key, false)}
                    required
                  />
                  {next === 'Clear' ? 'Clear' : 'Use ' + next} · {incoming}
                  {source &&
                    prior?.status === 'confirmed' &&
                    prior.source !== 'owner' &&
                    ' · ' + sourceDetails(source)}
                </label>
              </>
            )}
          </section>
        );
      })}
    </div>
  );
}
