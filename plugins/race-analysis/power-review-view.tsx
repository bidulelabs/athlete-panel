'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Zap } from 'lucide-react';
import {
  Button,
  EmptyState,
  ErrorMessage,
  Skeleton,
  dateLabel,
  distance,
  localDate,
} from '@athlete-panel/ui';
import {
  ridingVerdictLabels,
  type PluginRequest,
  type PowerReviewBasis,
  type RacePowerReview,
} from '@athlete-panel/contracts';
import { finishTime } from './presentation';
import './pacing.css';

/**
 * Reads the comparison for one race and keeps an answer for a previous race out. `reviewKey`
 * changes when the review's own linked recording changes, which this read depends on: without
 * it the panel would keep showing the power of a recording the review no longer points at.
 * Switching which plan is compared against is not such a change — both answers describe the
 * same recording — so the panel stays on screen and only marks itself busy, rather than
 * collapsing and taking the control the athlete just pressed with it.
 */
function usePowerReview(
  raceId: string,
  request: PluginRequest,
  reviewKey: string,
  against: PowerReviewBasis,
) {
  const [value, setValue] = useState<RacePowerReview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const reader = useRef<PowerReviewReader | null>(null);
  reader.current ??= powerReviewReader({ setValue, setError, setLoading });
  const sequence = reader.current;
  const load = useCallback(
    () => sequence.read(() => request('race-analysis', 'power-review', { raceId, against })),
    [raceId, request, against, sequence],
  );
  useEffect(() => {
    setValue(null);
  }, [raceId, reviewKey]);
  useEffect(() => {
    void load();
    // Whatever is still in flight stops being an answer to anything on screen the moment the
    // race, the linked recording or the compared plan changes, or the panel goes away. Waiting
    // for the next read to take a ticket of its own leaves a window where a slow earlier
    // answer lands on the new question — which on a race switch means another race's watts.
    return () => sequence.discard();
  }, [load, reviewKey, sequence]);
  return { value, error, loading, reload: load };
}

type PowerReviewReader = ReturnType<typeof powerReviewReader>;

/**
 * Reads in sequence, where only the newest read may write. Kept out of the hook, and pure,
 * so the order the answers come back in can be tested: a quick second press, a race switched
 * while a read is in flight, and a panel that has gone away are the same problem, and the
 * only honest answer to all three is that an old read writes nothing.
 */
export function powerReviewReader({
  setValue,
  setError,
  setLoading,
}: {
  setValue: (value: RacePowerReview | null) => void;
  setError: (error: string | null) => void;
  setLoading: (loading: boolean) => void;
}) {
  let latest = 0;
  return {
    async read(fetch: () => Promise<RacePowerReview>) {
      const ticket = ++latest;
      setLoading(true);
      setError(null);
      try {
        const answer = await fetch();
        if (ticket === latest) setValue(answer);
      } catch (cause) {
        if (ticket === latest)
          setError(cause instanceof Error ? cause.message : 'Unable to read the power comparison.');
      } finally {
        if (ticket === latest) setLoading(false);
      }
    },
    /** Nothing in flight answers what is on screen any more. */
    discard() {
      latest += 1;
    },
  };
}

const kilojoules = (joules: number) => `${(joules / 1000).toFixed(1)} kJ`;

function ReserveCell({ review }: { review: RacePowerReview }) {
  const sectionNumber = (id: string | null) =>
    id === null
      ? null
      : (review.sections.find((section) => section.sectionId === id)?.index ?? null);
  const planned = sectionNumber(review.plannedLowestAtSectionId);
  const held = sectionNumber(review.heldLowestAtSectionId);
  return (
    <div className="pacing-figure-cell">
      <span className="pacing-figure-label">Reserve at its lowest</span>
      <strong className="pacing-figure-value">
        {review.heldLowestWorkCapacityJoules === null
          ? 'Not replayed'
          : kilojoules(review.heldLowestWorkCapacityJoules)}
      </strong>
      <span className="pacing-figure-note">
        {review.plannedLowestWorkCapacityJoules === null
          ? 'the plan sets no reserve'
          : `the plan expected ${kilojoules(review.plannedLowestWorkCapacityJoules)}`}
        {planned === null
          ? ''
          : `, lowest planned on section ${planned + 1}${
              held === null ? '' : `, actually on section ${held + 1}`
            }`}
      </span>
    </div>
  );
}

function SectionTable({ review, units }: { review: RacePowerReview; units: string }) {
  return (
    <table className="pacing-forecast-table">
      <caption>
        What the plan asked for against what you held, section by section. A blank is a section with
        no recorded power, not a zero.
      </caption>
      <thead>
        <tr>
          <th scope="col">Section</th>
          <th scope="col">Planned</th>
          <th scope="col">Held</th>
          <th scope="col">Against the plan</th>
          <th scope="col">Reserve left</th>
        </tr>
      </thead>
      <tbody>
        {review.sections.map((section) => (
          <tr key={section.sectionId} data-verdict={section.verdict}>
            <th scope="row">
              {section.index + 1}
              <span className="pacing-section-kind">
                {distance(section.fromMeters, units)}–{distance(section.toMeters, units)}
              </span>
            </th>
            <td>
              {section.plannedWatts
                ? `${section.plannedWatts.low}–${section.plannedWatts.high} W`
                : 'Coast'}
            </td>
            <td>{section.heldWatts === null ? '—' : `${Math.round(section.heldWatts)} W`}</td>
            <td>
              {ridingVerdictLabels[section.verdict]}
              {section.differenceWatts === 0 ? null : (
                <span className="pacing-section-kind">
                  {section.differenceWatts > 0 ? '+' : ''}
                  {Math.round(section.differenceWatts)} W
                </span>
              )}
            </td>
            <td>
              {section.workCapacityLeftJoules === null
                ? '—'
                : kilojoules(section.workCapacityLeftJoules)}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function PowerReviewView({
  raceId,
  request,
  units,
  reviewKey,
  timezone,
}: {
  raceId: string;
  request: PluginRequest;
  units: string;
  /** The review's revision and linked recording, so relinking a ride reloads this. */
  reviewKey: string;
  /** The review's own zone, so the freeze reads in the same clock as the rest of the tab. */
  timezone: string;
}) {
  const [against, setAgainst] = useState<PowerReviewBasis>('frozen');
  const { value, error, loading, reload } = usePowerReview(raceId, request, reviewKey, against);
  if (loading && !value) return <Skeleton className="race-loading" />;
  if (error)
    return (
      <section className="pacing-forecast" aria-labelledby="power-review-title">
        <h3 id="power-review-title">Power against the plan</h3>
        <ErrorMessage error={error} />
        <div className="pacing-actions">
          <Button variant="outline" onClick={() => void reload()}>
            Try again
          </Button>
        </div>
      </section>
    );
  if (!value) return null;
  return (
    <PowerReviewPanel
      review={value}
      units={units}
      against={against}
      onAgainst={value.withoutSnapshot ? undefined : setAgainst}
      busy={loading}
      timezone={timezone}
    />
  );
}

/**
 * The record, and the recalculation offered beside it. The frozen plan is what the review
 * holds; the plan saved now is a what-if, named as one, and never replaces it.
 */
function BasisChoice({
  review,
  against,
  onAgainst,
}: {
  review: RacePowerReview;
  against: PowerReviewBasis;
  onAgainst: (next: PowerReviewBasis) => void;
}) {
  return (
    <div className="pacing-actions" role="group" aria-label="Which plan to compare against">
      <Button
        variant={against === 'frozen' ? 'default' : 'outline'}
        aria-pressed={against === 'frozen'}
        onClick={() => onAgainst('frozen')}
      >
        The plan this review froze
      </Button>
      <Button
        variant={against === 'current' ? 'default' : 'outline'}
        aria-pressed={against === 'current'}
        onClick={() => onAgainst('current')}
      >
        What if: the plan saved now
      </Button>
      {/*
        Why the what-if would say something else, said where the choice is made. It is not a
        warning: the record is unaffected, so it is not coloured as one. On the what-if itself
        the difference is what is already on screen, so the line would only repeat it.
      */}
      {review.planChangedSinceFreeze && review.comparedAgainst === 'frozen' ? (
        <span className="pacing-note">The pacing plan saved now differs from the frozen one.</span>
      ) : null}
    </div>
  );
}

/** The comparison as it reads, given one already-loaded answer. */
export function PowerReviewPanel({
  review: value,
  units,
  against = value.comparedAgainst,
  onAgainst,
  busy = false,
  timezone,
}: {
  review: RacePowerReview;
  units: string;
  /** Which plan is being compared against, when the panel offers the choice. */
  against?: PowerReviewBasis;
  /** Absent when there is nothing to choose between: no plan was frozen for this review. */
  onAgainst?: (next: PowerReviewBasis) => void;
  /** A read is in flight for the other plan; the figures on screen are the previous answer. */
  busy?: boolean;
  /** The review's own zone, so the freeze date reads in the same clock as the rest of the tab. */
  timezone?: string;
}) {
  const ridden = value.sectionsAligned > 0;
  /**
   * Whether a plan was read and compared at all. The model is the plan's own, so it is
   * present exactly when this answer came from a comparison rather than from a reason it
   * could not be made.
   */
  const compared = value.model !== null;
  const frozenOn =
    value.frozenAt && timezone
      ? dateLabel(localDate(new Date(value.frozenAt), timezone))
      : (value.frozenAt?.slice(0, 10) ?? null);
  return (
    <section
      className="pacing-forecast"
      aria-labelledby="power-review-title"
      aria-busy={busy || undefined}
      data-busy={busy || undefined}
    >
      <h3 id="power-review-title">Power against the plan</h3>
      {/*
        Named as the pacing plan: the tab already says the race plan was frozen too.

        Only where a plan was actually compared. An answer that got as far as no linked ride,
        no recorded power or no distance carries a basis because the request asked for one,
        not because a plan was read: saying "the pacing plan this review froze" there claimed
        a freeze that may never have happened, in front of figures that are all blank. What
        is missing is said in `reasons` below instead.
      */}
      {compared ? (
        <p className="pacing-note" data-stale={value.comparedAgainst === 'current' || undefined}>
          {value.comparedAgainst === 'current'
            ? value.withoutSnapshot
              ? 'This review froze no pacing plan, so this compares against the plan saved now.'
              : 'What if: the plan saved now, not the pacing plan this review froze.'
            : `The pacing plan this review froze${
                frozenOn ? ` on ${frozenOn}` : ''
              }. Later edits cannot change it.`}
        </p>
      ) : null}
      {/*
        Only against the frozen plan: on the what-if, the frozen plan is not what is being
        shown, so warning about when it was frozen would point at nothing on screen. The full
        statement stays in the assumptions below either way.
      */}
      {value.snapshotIsLate && value.comparedAgainst === 'frozen' ? (
        <p className="pacing-note" data-stale>
          Started more than two days after the race: the plan it froze may already have been edited
          by then.
        </p>
      ) : null}
      {onAgainst ? (
        <BasisChoice
          review={value}
          against={against ?? value.comparedAgainst}
          onAgainst={onAgainst}
        />
      ) : null}
      {ridden ? (
        <>
          <div className="pacing-summary">
            <div className="pacing-figure-cell">
              <span className="pacing-figure-label">Average power held</span>
              <strong className="pacing-figure-value">
                {value.heldAverageWatts === null ? '—' : `${Math.round(value.heldAverageWatts)} W`}
              </strong>
              <span className="pacing-figure-note">
                {value.plannedAverageWatts === null
                  ? 'no plan figure'
                  : `the plan asked for ${Math.round(value.plannedAverageWatts)} W`}
              </span>
            </div>
            <div className="pacing-figure-cell">
              <span className="pacing-figure-label">Time on the sections read</span>
              <strong className="pacing-figure-value">
                {value.heldSeconds === null ? '—' : finishTime(value.heldSeconds)}
              </strong>
              <span className="pacing-figure-note">
                {value.plannedSeconds === null
                  ? 'no plan figure'
                  : `the plan asked for ${finishTime(value.plannedSeconds)} over the whole course`}
              </span>
            </div>
            <ReserveCell review={value} />
            <div className="pacing-figure-cell">
              <span className="pacing-figure-label">Sections read</span>
              <strong className="pacing-figure-value">
                {value.sectionsAligned} of {value.sections.length}
              </strong>
              <span className="pacing-figure-note">with recorded power on the course</span>
            </div>
          </div>
          <SectionTable review={value} units={units} />
          <h4>What this comparison assumes</h4>
          <ul className="pacing-explanations">
            {value.explanations.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </>
      ) : (
        <EmptyState icon={<Zap size={25} />} title="No power to compare yet">
          {value.reasons.join(' ')}
        </EmptyState>
      )}
    </section>
  );
}
