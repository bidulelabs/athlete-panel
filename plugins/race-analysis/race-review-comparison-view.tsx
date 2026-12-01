'use client';

import type { ReactNode } from 'react';
import { distance, duration } from '@athlete-panel/ui';
import type { RaceReview } from '@athlete-panel/contracts';
import { clockTime } from './presentation';
import { outcomeLabels } from './race-review';
import type { ReviewComparison } from './race-review-comparison';

type Station = ReviewComparison['stations'][number];

const minutes = (seconds: number) => `${Math.round(Math.abs(seconds) / 60)} min`;
const againstPlan = (seconds: number | null) =>
  seconds === null
    ? 'Unknown'
    : Math.round(seconds / 60) === 0
      ? 'On the plan'
      : `${minutes(seconds)} ${seconds < 0 ? 'earlier' : 'later'}`;
const cutoffText = (cutoff: { dayOffset: number; time: string } | null) =>
  cutoff && `${cutoff.time}${cutoff.dayOffset ? ` +${cutoff.dayOffset} d` : ''}`;
const marginText = (seconds: number | null, cutoff: Station['cutoff']) =>
  seconds === null
    ? null
    : seconds >= 0
      ? `${duration(seconds)} before the ${cutoffText(cutoff)} cutoff`
      : `${minutes(seconds)} after the ${cutoffText(cutoff)} cutoff`;
const clocksShowTwice = 'the clocks show this time twice';
const unknownMarginNote = `margin to the cutoff unknown: ${clocksShowTwice}`;
const unknownDifferenceNote = `difference unknown: ${clocksShowTwice}`;
const joinNotes = (...notes: Array<string | false | null | undefined>) =>
  notes.filter(Boolean).join(' · ') || null;

function Fact({ label, children, note }: { label: string; children: ReactNode; note?: ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>
        {children}
        {note && <small>{note}</small>}
      </dd>
    </div>
  );
}

function StationRow({ station, units }: { station: Station; units: string }) {
  const { planned } = station;
  const notReached = !station.reached;
  return (
    <li className="race-review-station">
      <h3>
        {station.name}
        <small>
          {distance(station.distanceMeters, units)}
          {station.cutoff && ` · cutoff ${cutoffText(station.cutoff)}`}
        </small>
      </h3>
      <dl>
        <Fact
          label="Planned arrival"
          note={
            planned &&
            joinNotes(
              `range ${clockTime(planned.lowSeconds)}–${clockTime(planned.highSeconds)}`,
              station.plannedCutoffMarginSeconds !== null &&
                `${duration(station.plannedCutoffMarginSeconds)} margin`,
              station.plannedCutoffMarginUnknown && `planned margin unknown: ${clocksShowTwice}`,
            )
          }
        >
          {planned ? clockTime(planned.seconds) : 'Unknown'}
        </Fact>
        <Fact
          label="Actual arrival"
          note={
            notReached
              ? 'after the stop'
              : station.arrivedSeconds === null
                ? 'not entered'
                : 'you entered'
          }
        >
          {notReached
            ? 'Not reached'
            : station.arrivedSeconds === null
              ? 'Unknown'
              : clockTime(station.arrivedSeconds)}
        </Fact>
        <Fact
          label="Difference"
          note={joinNotes(
            station.differenceUnknown && unknownDifferenceNote,
            marginText(station.actualCutoffMarginSeconds, station.cutoff),
            station.cutoffMarginUnknown && unknownMarginNote,
          )}
        >
          {notReached ? 'Not reached' : againstPlan(station.differenceSeconds)}
        </Fact>
        <Fact label="Stop, planned / actual">
          {duration(station.plannedStopSeconds)} /{' '}
          {notReached || station.stopSeconds === null ? 'unknown' : duration(station.stopSeconds)}
        </Fact>
      </dl>
    </li>
  );
}

function FinishRow({ comparison }: { comparison: ReviewComparison }) {
  const { finish } = comparison;
  const range =
    finish.planned &&
    `${clockTime(finish.planned.lowSeconds)}–${clockTime(finish.planned.highSeconds)}`;
  return (
    <li className="race-review-station">
      <h3>Finish</h3>
      <dl>
        <Fact label="Planned arrival" note={range && `range ${range}`}>
          {finish.planned ? clockTime(finish.planned.seconds) : 'Unknown'}
        </Fact>
        <Fact
          label="Actual arrival"
          note={
            !finish.reached ? null : finish.finishedSeconds === null ? 'not entered' : 'you entered'
          }
        >
          {!finish.reached
            ? 'Not reached'
            : finish.finishedSeconds === null
              ? 'Unknown'
              : clockTime(finish.finishedSeconds)}
        </Fact>
        <Fact
          label="Difference"
          note={joinNotes(
            finish.differenceUnknown && unknownDifferenceNote,
            finish.insidePlannedRangeUnknown &&
              !finish.differenceUnknown &&
              `planned range check unknown: ${clocksShowTwice}`,
            finish.insidePlannedRange !== null &&
              `${finish.insidePlannedRange ? 'inside' : 'outside'} the planned range`,
          )}
        >
          {finish.reached ? againstPlan(finish.differenceSeconds) : 'Not reached'}
        </Fact>
        <Fact
          label="Cutoff"
          note={
            joinNotes(
              marginText(finish.actualCutoffMarginSeconds, finish.cutoff),
              finish.cutoffMarginUnknown && unknownMarginNote,
            ) ?? undefined
          }
        >
          {cutoffText(finish.cutoff) ?? 'None'}
        </Fact>
        <Fact label="Stop, planned">{duration(finish.plannedStopSeconds)}</Fact>
      </dl>
    </li>
  );
}

function Observations({ comparison }: { comparison: ReviewComparison }) {
  const [first] = comparison.points;
  const behind = (seconds: number | null) =>
    seconds === null
      ? `unknown, ${clocksShowTwice}`
      : Math.round(seconds / 60) === 0
        ? 'on the plan'
        : `${minutes(seconds)} ${seconds > 0 ? 'behind' : 'ahead of'} the plan`;
  return (
    <section aria-labelledby="race-review-observations">
      <h2 id="race-review-observations">What the data shows</h2>
      {comparison.legs.length === 0 && (
        <p className="race-hint">
          Two known times are needed to say where time went. Nothing is spread from the total.
        </p>
      )}
      <ul>
        {first && (
          <li>
            {first.name === 'Start' ? 'Started' : `At ${first.name}`}: {behind(first.behindSeconds)}
            .
          </li>
        )}
        {comparison.legs.map((leg) => (
          <li key={`${leg.from}-${leg.to}`}>
            {leg.from} to {leg.to}:{' '}
            {leg.lostSeconds === null
              ? `unknown, ${clocksShowTwice}`
              : `${minutes(leg.lostSeconds)} ${leg.lostSeconds >= 0 ? 'lost' : 'gained'}`}
            , with {leg.stopsAreAtLeast && 'at least '}
            {duration(leg.actualStopSeconds)} of stops against {duration(leg.plannedStopSeconds)}{' '}
            planned.
            {leg.unplacedStations.length > 0 &&
              ` ${leg.unplacedStations.join(', ')} not entered, so the time cannot be placed inside this stretch.`}
          </li>
        ))}
      </ul>
      <p className="race-hint">
        Computed from the times above only. It says where time went, not why.
      </p>
    </section>
  );
}

export function ReviewComparisonView({
  review,
  comparison,
  units,
  frozenOn,
}: {
  review: RaceReview;
  comparison: ReviewComparison;
  units: string;
  frozenOn: string | null;
}) {
  const { finish, stops: stopTotals, elapsedSeconds } = comparison;
  const stationName = (id: string) =>
    review.planned?.stations.find((station) => station.id === id)?.name;
  return (
    <>
      {frozenOn && (
        <p className="race-hint">
          Compared with the plan as it was when you started this review ({frozenOn}). Editing the
          plan now does not change it. Times in {comparison.timezone}.
        </p>
      )}
      {!review.planned && <p className="race-hint">This review has no plan to compare with.</p>}
      <dl
        className="race-metrics race-review-facts"
        aria-label="How the race went against the plan"
      >
        <Fact
          label="Outcome"
          note={review.outcomeStationId && stationName(review.outcomeStationId)}
        >
          {review.outcome ? outcomeLabels[review.outcome] : 'Unknown'}
        </Fact>
        <Fact
          label="Finish"
          note={
            finish.reached && finish.finishedSeconds !== null
              ? `${againstPlan(finish.differenceSeconds)} · you entered`
              : finish.reached
                ? 'not entered'
                : null
          }
        >
          {finish.finishedSeconds === null
            ? finish.reached
              ? 'Unknown'
              : 'Not reached'
            : clockTime(finish.finishedSeconds)}
        </Fact>
        <Fact
          label="Started"
          note={comparison.startedSeconds === null ? 'not entered' : 'you entered'}
        >
          {comparison.startedSeconds === null ? 'Unknown' : clockTime(comparison.startedSeconds)}
        </Fact>
        <Fact
          label="Elapsed"
          note={
            elapsedSeconds !== null
              ? 'finish minus start'
              : comparison.repeatedHour.startedAt || comparison.repeatedHour.finishedAt
                ? 'a time you entered happens twice when the clocks go back'
                : 'needs your start and finish'
          }
        >
          {elapsedSeconds === null ? 'Unknown' : duration(elapsedSeconds)}
        </Fact>
        {review.activity?.durationSeconds != null && (
          <Fact label="Watch time" note="linked activity, recorded duration">
            {duration(review.activity.durationSeconds)}
          </Fact>
        )}
        <Fact
          label="Stopped"
          note={`${stopTotals.knownCount} of ${stopTotals.stationCount} stations entered · plan ${duration(stopTotals.plannedSeconds)}`}
        >
          {stopTotals.knownCount === 0 ? 'Unknown' : `${duration(stopTotals.knownSeconds)} known`}
        </Fact>
      </dl>
      {review.planned && (
        <section aria-labelledby="race-review-stations">
          <h2 id="race-review-stations">Station by station</h2>
          <ol className="race-review-stations">
            {comparison.stations.map((station) => (
              <StationRow key={station.id} station={station} units={units} />
            ))}
            <FinishRow comparison={comparison} />
          </ol>
        </section>
      )}
      {review.planned && <Observations comparison={comparison} />}
      {review.explanation && (
        <section aria-labelledby="race-review-explanation">
          <h2 id="race-review-explanation">Your explanation</h2>
          <p>{review.explanation}</p>
          <p className="race-hint">Your words: a possible reason, not a measured one.</p>
        </section>
      )}
      {review.planned && review.planned.fueling.length > 0 && (
        <section aria-labelledby="race-review-fueling">
          <h2 id="race-review-fueling">Fueling</h2>
          <dl className="race-model">
            {review.planned.fueling.map((item) => {
              const taken =
                review.fueling.find((line) => line.fuelingId === item.id)?.takenServings ?? null;
              return (
                <Fact key={item.id} label={item.productName} note="planned / taken, you entered">
                  {item.plannedServings ?? 'Unknown'} / {taken ?? 'Unknown'}
                </Fact>
              );
            })}
          </dl>
        </section>
      )}
      <details className="race-review-sources">
        <summary>How this is compared</summary>
        <p>
          Planned times are frozen when you start the review, from the plan, the course and the
          estimate as they were then.
        </p>
        <p>
          Actual times are clock times you entered. The linked activity gives elapsed time, distance
          and climb only: no splits, no moving time.
        </p>
        <p>
          Elapsed includes stops. A station you did not enter stays unknown. Nothing is spread from
          the total.
        </p>
      </details>
    </>
  );
}
