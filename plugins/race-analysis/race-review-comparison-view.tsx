'use client';
import { Conditions } from '../activity-records/public/client';

import type { ReactNode } from 'react';
import { describeLimiters } from '../training/public/shared';
import {
  Button,
  ErrorMessage,
  dateLabel,
  distance,
  duration,
  elevation,
  useAction,
} from '@athlete-panel/ui';
import { PublishedDetails, signedDifference } from './published-details';
import { evidenceHistory, resultSummary } from '../training/public/shared';
import { safeResultsUrl, type RaceReview } from '@athlete-panel/contracts';
import { clockText } from './history-filters';
import { watchDifferenceText } from './result-fields';
import { clockTime, cutoffMarginText } from './presentation';
import { outcomeLabels } from './race-review';
import type { ReviewComparison } from './race-review-comparison';

type Station = ReviewComparison['stations'][number];
export type RaceDayRead = {
  failed: boolean;
  loading: boolean;
  importFailed: boolean;
  importCheckFailed: boolean;
  activitiesOnRaceDay: number;
  pendingProposals: number;
};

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
const activityFieldLabels = {
  startedAt: 'Start',
  durationSeconds: 'Duration',
  distanceMeters: 'Distance',
  elevationGainMeters: 'Climb',
  averageHeartRate: 'Heart rate',
} as const;

const revisedValueText = (
  field: keyof typeof activityFieldLabels,
  value: string | number | null,
  units: string,
  timezone: string,
) => {
  if (value === null) return 'unknown';
  if (field === 'startedAt')
    return new Intl.DateTimeFormat('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
      timeZone: timezone,
    }).format(new Date(value));
  if (field === 'durationSeconds') return duration(value as number);
  if (field === 'distanceMeters') return distance(value as number, units);
  if (field === 'elevationGainMeters') return elevation(value as number, units);
  return `${value} bpm`;
};

const clocksChange = 'the clocks change at this time';
const unknownMarginNote = `margin to the cutoff unknown: ${clocksChange}`;
const unknownDifferenceNote = `difference unknown: ${clocksChange}`;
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
              cutoffMarginText({ cutoffMarginSeconds: station.plannedCutoffMarginSeconds }),
              station.plannedCutoffMarginUnknown && `planned margin unknown: ${clocksChange}`,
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
              `planned range check unknown: ${clocksChange}`,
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
      ? `unknown, ${clocksChange}`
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
              ? `unknown, ${clocksChange}`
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

function Notice({
  title,
  danger,
  children,
}: {
  title: string;
  danger?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={`race-data-notice${danger ? ' race-notice-danger' : ''}`} role="status">
      <strong>{title}</strong>
      {children}
    </div>
  );
}

function Notices({
  review,
  comparison,
  read,
  units,
  provider,
  courseChanged,
  onEdit,
  onLinkActivity,
  onReload,
  onUseCurrentActivity,
}: {
  review: RaceReview;
  comparison: ReviewComparison;
  read: RaceDayRead;
  units: string;
  provider: string | null;
  courseChanged: boolean;
  onEdit: () => void;
  onLinkActivity: () => void;
  onReload: () => void;
  onUseCurrentActivity: () => Promise<unknown>;
}) {
  const action = useAction();
  const outcomeStation = comparison.stations.find(
    (station) => station.id === review.outcomeStationId,
  );
  const checkable = !read.failed && !read.loading;
  const { activity, watch, finish } = comparison;
  const date = dateLabel(review.raceDate);
  return (
    <>
      {read.failed && (
        <Notice title="The activities of race day could not be loaded" danger>
          <p>Your saved review is safe. The watch activity cannot be checked until they load.</p>
          <Button type="button" variant="outline" onClick={onReload}>
            Try again
          </Button>
        </Notice>
      )}
      {read.pendingProposals > 0 && (
        <Notice title="An assistant proposal is waiting">
          <p>
            {read.pendingProposals} assistant{' '}
            {read.pendingProposals === 1 ? 'proposal is' : 'proposals are'} waiting.
            {review.planned && ' This review keeps its frozen copy of the plan.'}
          </p>
        </Notice>
      )}
      {courseChanged && (
        <Notice title="Course changed after the race">
          <p>This review keeps the course you raced and its planned times.</p>
        </Notice>
      )}
      {review.outcome === 'didNotStart' && (
        <Notice title="Did not start">
          <p>
            {comparison.stations.length > 0
              ? 'Every station and the finish show “not reached”, not a time.'
              : 'The finish is marked “Not reached”.'}
          </p>
        </Notice>
      )}
      {review.outcome === 'stoppedAtStation' && outcomeStation && (
        <Notice title={`Stopped at ${outcomeStation.name}`}>
          <p>
            Compared up to {outcomeStation.name}. The stations after it and the finish show “not
            reached”, not a time.
          </p>
        </Notice>
      )}
      {review.outcome === 'missedCutoff' && outcomeStation && (
        <Notice title={`Missed the ${outcomeStation.name} cutoff`} danger>
          <p>
            {outcomeStation.arrivedSeconds === null
              ? 'The arrival time was not entered.'
              : `Arrived ${clockTime(outcomeStation.arrivedSeconds)}${
                  outcomeStation.cutoff === null
                    ? ', and the cutoff of this station is unknown.'
                    : `, cutoff ${cutoffText(outcomeStation.cutoff)}.`
                }`}
            {outcomeStation.planned &&
              ` The plan's latest arrival was ${clockTime(outcomeStation.planned.highSeconds)}.`}
          </p>
        </Notice>
      )}
      {finish.finishedSeconds !== null &&
        comparison.stations.length > 0 &&
        comparison.stations.every((station) => station.arrivedSeconds === null) && (
          <Notice title="Only the finish entered">
            <p>
              Stations: no times entered, so where the time went is unknown. Nothing is spread from
              the total.
            </p>
            <Button type="button" variant="outline" onClick={onEdit}>
              Add station times
            </Button>
          </Notice>
        )}
      {read.importCheckFailed && (
        <Notice title="The Garmin import could not be checked" danger>
          <p>
            Whether an import failed for {date} is unknown. The activities of the day are shown as
            loaded.
          </p>
          <Button type="button" variant="outline" onClick={onReload}>
            Try again
          </Button>
        </Notice>
      )}
      {checkable && activity === 'none' && read.importFailed && (
        <Notice title={`The Garmin import failed for ${date}`}>
          <p>
            {read.activitiesOnRaceDay === 0
              ? 'The watch is unknown, which is not the same as no activity. Distance and climb stay unknown.'
              : 'An activity of that day may be missing, so the watch is not fully known. Distance and climb stay unknown until one is linked.'}
          </p>
          <Button type="button" variant="outline" onClick={onLinkActivity}>
            Link an activity
          </Button>
        </Notice>
      )}
      {checkable && activity === 'none' && read.activitiesOnRaceDay > 0 && (
        <Notice title="No activity linked">
          <p>
            {read.activitiesOnRaceDay === 1
              ? 'An activity was recorded'
              : `${read.activitiesOnRaceDay} activities were recorded`}{' '}
            on {date}, and none is linked. The review uses only the times you enter. Distance and
            climb stay unknown.
          </p>
          <Button type="button" variant="outline" onClick={onLinkActivity}>
            Link an activity
          </Button>
        </Notice>
      )}
      {checkable &&
        activity === 'none' &&
        read.activitiesOnRaceDay === 0 &&
        !read.importFailed &&
        !read.importCheckFailed && (
          <Notice title={`No watch activity on ${date}`}>
            <p>The review uses only the times you enter. Distance and climb stay unknown.</p>
            <Button type="button" variant="outline" onClick={onLinkActivity}>
              Link an activity
            </Button>
          </Notice>
        )}
      {checkable && activity === 'removed' && (
        <Notice title="The linked activity no longer exists" danger>
          <p>Your entered times stay. Link another activity or keep the review without one.</p>
          <Button type="button" variant="outline" onClick={onLinkActivity}>
            Link an activity
          </Button>
        </Notice>
      )}
      {checkable && activity === 'revised' && (
        <Notice title="The linked activity changed after you saved">
          <p>
            {comparison.revisedFields
              .map(
                ({ field, before, after }) =>
                  `${activityFieldLabels[field]} ${revisedValueText(field, before, units, comparison.timezone)} → ${revisedValueText(field, after, units, comparison.timezone)}`,
              )
              .join(' · ')}{' '}
            after a re-import{provider && ` from ${provider}`}. This review still shows the values
            it saved.
          </p>
          <Button
            type="button"
            variant="outline"
            disabled={action.busy}
            onClick={() => void action.run(onUseCurrentActivity)}
          >
            Use the updated activity
          </Button>
          <ErrorMessage error={action.error} />
        </Notice>
      )}
      {watch.disagrees &&
        watch.differenceSeconds !== null &&
        watch.endSeconds !== null &&
        finish.finishedSeconds !== null && (
          <Notice title={`Your finish and the watch differ by ${minutes(watch.differenceSeconds)}`}>
            <p>
              You entered {clockTime(finish.finishedSeconds)}, the activity ends at{' '}
              {clockTime(watch.endSeconds)}. The review uses your time.
            </p>
          </Notice>
        )}
    </>
  );
}

export function ReviewComparisonView({
  review,
  comparison,
  read,
  units,
  activityProvider,
  courseChanged,
  frozenOn,
  onEdit,
  onLinkActivity,
  onReload,
  onUseCurrentActivity,
}: {
  review: RaceReview;
  comparison: ReviewComparison;
  read: RaceDayRead;
  units: string;
  activityProvider: string | null;
  courseChanged: boolean;
  frozenOn: string | null;
  onEdit: () => void;
  onLinkActivity: () => void;
  onReload: () => void;
  onUseCurrentActivity: () => Promise<unknown>;
}) {
  const { finish, stops: stopTotals, elapsedSeconds } = comparison;
  const stationName = (id: string) =>
    review.planned?.stations.find((station) => station.id === id)?.name;
  return (
    <>
      {frozenOn && (
        <p className="race-hint">
          Compared with the plan as it was when you started this review ({frozenOn}). Editing the
          plan now does not change it. Times in {comparison.timezone}.{' '}
          {comparison.snapshot === 'beforeStart'
            ? 'Pre-race snapshot.'
            : comparison.snapshot === 'afterStart'
              ? 'Snapshot saved after the start.'
              : 'Snapshot timing relative to the start is unknown.'}
        </p>
      )}
      <Notices
        review={review}
        comparison={comparison}
        read={read}
        units={units}
        provider={activityProvider}
        courseChanged={courseChanged}
        onEdit={onEdit}
        onLinkActivity={onLinkActivity}
        onReload={onReload}
        onUseCurrentActivity={onUseCurrentActivity}
      />
      {!review.planned && <p className="race-hint">This review has no plan to compare with.</p>}
      <dl
        className="race-metrics race-review-facts"
        aria-label={review.planned ? 'How the race went against the plan' : 'Race result'}
      >
        <Fact
          label="Outcome"
          note={review.outcomeStationId && stationName(review.outcomeStationId)}
        >
          {review.outcome ? outcomeLabels[review.outcome] : 'Unknown'}
        </Fact>
        {review.officialSeconds != null && (
          <Fact label="Official time">{clockText(review.officialSeconds)}</Fact>
        )}
        {comparison.officialDifference != null && (
          <Fact label="Watch vs official">
            {watchDifferenceText(comparison.officialDifference)} ·{' '}
            {signedDifference(comparison.officialDifference)}
          </Fact>
        )}
        {(review.overallRank != null || review.overallFieldSize != null) && (
          <Fact label="Overall">
            {review.overallRank ?? '—'} of {review.overallFieldSize ?? '—'}
          </Fact>
        )}
        {(review.genderLabel || review.genderRank != null || review.genderFieldSize != null) && (
          <Fact label={review.genderLabel ?? 'Gender'}>
            {review.genderRank ?? '—'} of {review.genderFieldSize ?? '—'}
          </Fact>
        )}
        {(review.categoryLabel ||
          review.categoryRank != null ||
          review.categoryFieldSize != null) && (
          <Fact label={review.categoryLabel ?? 'Category'}>
            {review.categoryRank ?? '—'} of {review.categoryFieldSize ?? '—'}
          </Fact>
        )}
        {review.partialDistanceMeters != null && (
          <Fact label="Partial distance">{distance(review.partialDistanceMeters, units)}</Fact>
        )}
        {safeResultsUrl(review.resultsUrl) && (
          <Fact label="Results">
            <a href={safeResultsUrl(review.resultsUrl)!} rel="noreferrer" target="_blank">
              Official results
            </a>
          </Fact>
        )}
        {review.limiters && (
          <Fact label="What limited you">{describeLimiters(review.limiters)}</Fact>
        )}
        {review.limiterNote && <Fact label="Private feedback note">{review.limiterNote}</Fact>}
        {review.perceivedEffort != null && (
          <Fact label="Perceived effort">{review.perceivedEffort}/10</Fact>
        )}
        {review.satisfaction != null && <Fact label="Satisfaction">{review.satisfaction}/10</Fact>}
        <Fact
          label="Finish"
          note={
            finish.reached && finish.finishedSeconds !== null
              ? joinNotes(
                  finish.differenceSeconds !== null && againstPlan(finish.differenceSeconds),
                  'you entered',
                )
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
              : comparison.clockChange.startedAt || comparison.clockChange.finishedAt
                ? 'a time you entered falls when the clocks change'
                : 'needs your start and finish'
          }
        >
          {elapsedSeconds === null ? 'Unknown' : duration(elapsedSeconds)}
        </Fact>
        {review.activity?.durationSeconds != null && (
          <Fact label="Watch time" note="linked activity, recorded duration">
            {clockText(review.activity.durationSeconds)}{' '}
            <small>{duration(review.activity.durationSeconds)}</small>
          </Fact>
        )}
        {review.planned && (
          <Fact
            label="Stopped"
            note={`${stopTotals.knownCount} of ${stopTotals.stationCount} stations entered · plan ${duration(stopTotals.plannedSeconds)}`}
          >
            {stopTotals.knownCount === 0 ? 'Unknown' : `${duration(stopTotals.knownSeconds)} known`}
          </Fact>
        )}
      </dl>
      {review.outcome !== 'didNotStart' && <Conditions kind="race" id={review.eventId} />}
      <PublishedDetails
        summary={resultSummary(review, true)}
        history={evidenceHistory(review).slice().reverse()}
      />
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
          <dl className="race-model race-review-fueling">
            {review.planned.fueling.map((item) => {
              const taken =
                review.fueling.find((line) => line.fuelingId === item.id)?.takenServings ?? null;
              return (
                <div key={item.id}>
                  <dt>{item.productName}</dt>
                  <dd>
                    <span>Planned</span> {item.plannedServings ?? 'Unknown'}
                  </dd>
                  <dd>
                    <span>Taken</span> {taken ?? 'Unknown'}
                    {taken !== null && <small> · you entered</small>}
                  </dd>
                </div>
              );
            })}
          </dl>
        </section>
      )}
      <details className="race-review-sources">
        <summary>How this is compared</summary>
        {review.planned && (
          <p>
            Planned times are frozen when you start the review, from the plan, the course and the
            estimate as they were then.
          </p>
        )}
        <p>
          Actual times are clock times you entered. The linked activity gives elapsed time, distance
          and climb only: no splits, no moving time.
        </p>
        <p>
          Elapsed includes stops.
          {review.planned &&
            ' A station you did not enter stays unknown. Nothing is spread from the total.'}
        </p>
      </details>
    </>
  );
}
