'use client';

import { useRef, useState } from 'react';
import { Flag, Plus, Printer } from 'lucide-react';
import {
  Badge,
  Button,
  EmptyState,
  ErrorMessage,
  PageHeader,
  distance,
  duration,
  useAction,
  useConfirm,
  type PluginPageProps,
} from '@athlete-panel/ui';
import { emptyRaceNutrition, type RaceAnalysis, type RacePlan } from '@athlete-panel/contracts';
import { mutate } from '../training/public/client';
import { carriedText, carryPlan } from './carry';
import { WhatToCarry } from './carry-block';
import { stationArrivals, type RaceDayTiming, type StopArrival } from './race-day';
import { EffortAndWeatherDialog, StartAndCutoffDialog, StationDialog } from './race-day-dialogs';
import {
  arrivalRangeLabel,
  effortAndWeatherText,
  clockTime,
  cutoffMarginText,
  elevationLabel,
  finishTime,
} from './presentation';
import { GearChecklist } from './gear-checklist';
import { NeedsReviewNotice } from './needs-review-notice';
import { raceDayCommand, stationsAfterSave } from './race-plan-form';

type Station = RacePlan['stations'][number];
type Leg = RaceDayTiming['legs'][number];
type LegCarry = NonNullable<ReturnType<typeof carryPlan>>['legs'][number];

function ArrivalTimes({ arrival }: { arrival: StopArrival }) {
  const label = arrivalRangeLabel(arrival);
  if (!label) return <>Unknown</>;
  return (
    <>
      {label.range}
      <small>{label.aim}</small>
    </>
  );
}

function CutoffWithMargin({ arrival }: { arrival: StopArrival }) {
  if (arrival.cutoffSeconds === null) return <>None</>;
  const marginText = cutoffMarginText(arrival);
  return (
    <>
      {clockTime(arrival.cutoffSeconds)}
      {marginText && (
        <small className={arrival.cutoffMarginSeconds! < 0 ? 'race-late' : undefined}>
          {marginText}
        </small>
      )}
    </>
  );
}

function FinishCutoff({ finish }: { finish: StopArrival }) {
  if (finish.cutoffSeconds === null) return <p className="race-day-cutoff">No finish cutoff</p>;
  const margin = finish.cutoffMarginSeconds;
  return (
    <p className="race-day-cutoff">
      Finish cutoff <strong>{clockTime(finish.cutoffSeconds)}</strong>
      {margin !== null && (
        <span className={margin < 0 ? 'race-late' : undefined}>
          {' · '}
          {margin >= 0
            ? `${duration(margin)} after the latest finish`
            : `Latest finish is ${duration(-margin)} after the cutoff`}
        </span>
      )}
    </p>
  );
}

function RaceDaySummary({
  raceDay,
  target,
  startTime,
  timezone,
  busy,
  onChangeStart,
  effortAndWeather,
  weatherNote,
  onChangeEffortAndWeather,
}: {
  raceDay: RaceDayTiming;
  target: string | undefined;
  startTime: string | null;
  timezone: string | undefined;
  busy: boolean;
  onChangeStart: () => void;
  effortAndWeather: string | null;
  weatherNote: string;
  onChangeEffortAndWeather: () => void;
}) {
  const { finish } = raceDay;
  const finishRange = arrivalRangeLabel(finish);
  const hasStartOrCutoff = startTime !== null || finish.cutoffSeconds !== null;
  return (
    <section className="race-estimate race-day-summary" aria-label="Race day timing">
      {target && <p className="race-day-target">Target {target}</p>}
      {finish.fromStart && (
        <>
          <p className="race-day-headline">
            {finish.timeOfDay
              ? `Start ${startTime} → finish ${clockTime(finish.timeOfDay.seconds)}`
              : `Finish ${finishTime(finish.fromStart.seconds)} after the start`}
          </p>
          {finishRange && <p className="race-range">Planning range {finishRange.range}</p>}
          <p className="race-day-moving">
            {finishTime(raceDay.movingSeconds)} moving, {duration(raceDay.plannedStopSeconds)} stops
          </p>
        </>
      )}
      <FinishCutoff finish={finish} />
      <div className="race-day-start">
        {hasStartOrCutoff && (
          <span>
            {startTime ? (
              <>
                Start <strong>{startTime}</strong>
                {timezone && ` · ${timezone}`}
              </>
            ) : (
              'No start time yet'
            )}
          </span>
        )}
        <Button
          variant="outline"
          aria-label={hasStartOrCutoff ? 'Change start time' : undefined}
          onClick={onChangeStart}
          disabled={busy}
        >
          {hasStartOrCutoff ? 'Change' : 'Set start and cutoff'}
        </Button>
      </div>
      <div className="race-day-effort-weather">
        {effortAndWeather && (
          <span>
            {effortAndWeather}
            {weatherNote && <small className="race-hint"> {weatherNote}</small>}
          </span>
        )}
        <Button
          variant="outline"
          aria-label={effortAndWeather ? 'Change effort and weather' : undefined}
          onClick={onChangeEffortAndWeather}
          disabled={busy}
        >
          {effortAndWeather ? 'Change' : 'Set effort and weather'}
        </Button>
      </div>
    </section>
  );
}

function LegRow({
  leg,
  legCarry,
  from,
  to,
  units,
}: {
  leg: Leg;
  legCarry: LegCarry | undefined;
  from: string;
  to: string;
  units: string;
}) {
  const carried = legCarry && carriedText(legCarry);
  const measures = [
    distance(leg.toMeters - leg.fromMeters, units),
    leg.ascentMeters !== null && `${elevationLabel(leg.ascentMeters, units)} up`,
  ].filter(Boolean);
  return (
    <tr className="race-leg">
      <td colSpan={6}>
        {from} → {to} · <strong>{measures.join(' · ')}</strong>
        {leg.movingSeconds !== null && ` · about ${duration(leg.movingSeconds)} moving`}
        {carried && (
          <span className={`race-leg-carry${legCarry.waterOverCapacity ? ' race-late' : ''}`}>
            carry {carried}
            {legCarry.waterOverCapacity && ', over capacity'}
          </span>
        )}
      </td>
    </tr>
  );
}

function StationRow({
  arrival,
  units,
  busy,
  onEdit,
  onRemove,
}: {
  arrival: RaceDayTiming['stations'][number];
  units: string;
  busy: boolean;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const { station } = arrival;
  const offered = [
    station.water && 'water',
    station.food,
    station.dropBag.length > 0 &&
      `drop bag (${station.dropBag.length} item${station.dropBag.length === 1 ? '' : 's'})`,
  ].filter(Boolean);
  return (
    <tr>
      <th scope="row">
        <strong>{station.name}</strong>
        <small>{[distance(station.distanceMeters, units), ...offered].join(' · ')}</small>
        {arrival.beyondCourse && <Badge variant="outline">Beyond the course</Badge>}
        {station.verified ? (
          <Badge variant="secondary">
            {station.source ? `Confirmed · ${station.source}` : 'Confirmed'}
          </Badge>
        ) : (
          <Badge variant="outline" className="race-unconfirmed">
            Not confirmed
          </Badge>
        )}
      </th>
      <td data-label="Arrival">
        {arrival.beyondCourse ? 'No arrival' : <ArrivalTimes arrival={arrival} />}
      </td>
      <td data-label="Cutoff">
        <CutoffWithMargin arrival={arrival} />
      </td>
      <td data-label="Stop">{duration(station.stopSeconds)}</td>
      <td data-label="What you do">{station.action}</td>
      <td className="race-station-actions">
        <Button
          variant="outline"
          aria-label={`Edit ${station.name}`}
          disabled={busy}
          onClick={onEdit}
        >
          Edit
        </Button>
        <Button
          variant="ghost"
          aria-label={`Remove ${station.name}`}
          disabled={busy}
          onClick={onRemove}
        >
          Remove
        </Button>
      </td>
    </tr>
  );
}

export function RaceDay({
  initialStation,
  onStationReturn,
  race,
  course,
  sections,
  estimate,
  estimateReasons,
  data,
  request,
  onOpenCourse,
  onOpenPacing,
  onOpenNutrition,
  onOpenCard,
  onReviewDraft,
}: Pick<PluginPageProps, 'data' | 'request'> &
  Pick<RaceAnalysis, 'race' | 'course' | 'sections' | 'estimate' | 'estimateReasons'> & {
    initialStation?: string;
    onStationReturn?: (meters?: number) => void;
    onOpenCourse: () => void;
    /** Given for a cycling race, whose arrival times come from a pacing plan in watts. */
    onOpenPacing?: () => void;
    onOpenNutrition: () => void;
    onOpenCard: () => void;
    onReviewDraft?: () => void;
  }) {
  const action = useAction();
  const savedPosition = useRef<number | undefined>(undefined);
  const editsDisabled = action.busy || !!onReviewDraft;
  const confirm = useConfirm();
  const [editing, setEditing] = useState<string | null>(
    onReviewDraft ? null : (initialStation ?? null),
  );
  const racePlan = data.racePlans.find((candidate) => candidate.eventId === race.id);
  const courseId = course?.id ?? null;
  const units = data.profile?.units ?? 'metric';
  const timezone = data.profile?.timezone;
  const stations = racePlan?.stations ?? [];
  const raceDay = stationArrivals(estimate, sections, {
    startTime: racePlan?.startTime ?? null,
    finishCutoff: racePlan?.finishCutoff ?? null,
    stations,
  });
  const products = data.profile?.nutrition?.products ?? [];
  const carry = carryPlan(
    raceDay,
    racePlan?.nutrition ?? emptyRaceNutrition,
    products,
    data.profile?.nutrition?.carryCapacityMillilitres ?? null,
  );
  const saveRacePlan = (values: Parameters<typeof raceDayCommand>[0]) =>
    mutate(request, [raceDayCommand(values, racePlan, race.id, courseId)]);
  async function removeStation(station: Station) {
    if (await confirm(`Remove ${station.name} from this race plan?`, 'Remove station'))
      await action.run(() =>
        saveRacePlan({ stations: stations.filter((saved) => saved.id !== station.id) }),
      );
  }
  const legEndingAt = (meters: number | null) =>
    raceDay.legs.find((leg) => leg.toMeters === meters);
  const placeNameAt = (meters: number) =>
    meters === 0
      ? 'Start'
      : (stations.find((station) => station.distanceMeters === meters)?.name ?? 'Start');
  const finishLeg = stations.some(
    (station) => station.distanceMeters === raceDay.finish.distanceMeters,
  )
    ? undefined
    : legEndingAt(raceDay.finish.distanceMeters);
  const legRow = (leg: Leg | undefined, to: string) =>
    leg && (
      <LegRow
        leg={leg}
        legCarry={carry?.legs.find((carried) => carried.fromMeters === leg.fromMeters)}
        from={placeNameAt(leg.fromMeters)}
        to={to}
        units={units}
      />
    );
  return (
    <div className="race-analysis race-day" aria-busy={action.busy}>
      <PageHeader
        title="Race day"
        actions={
          <Button variant="outline" onClick={onOpenCard}>
            <Printer size={15} />
            Print race card
          </Button>
        }
      />
      {onReviewDraft && (
        <div className="race-data-notice" role="status">
          <p>Save your preparation draft before changing the race plan.</p>
          <Button variant="outline" onClick={onReviewDraft}>
            Review draft
          </Button>
        </div>
      )}
      <NeedsReviewNotice
        racePlan={racePlan}
        courseId={courseId}
        request={request}
        hasUnsavedChanges={!!onReviewDraft}
      >
        The course or your target changed after this plan was written. Check that the stations still
        hold.
      </NeedsReviewNotice>
      <RaceDaySummary
        raceDay={raceDay}
        target={racePlan?.target}
        startTime={racePlan?.startTime ?? null}
        timezone={timezone}
        busy={editsDisabled}
        onChangeStart={() => setEditing('start')}
        effortAndWeather={effortAndWeatherText(racePlan)}
        weatherNote={racePlan?.weatherNote ?? ''}
        onChangeEffortAndWeather={() => setEditing('effort')}
      />
      {!estimate ? (
        <div className="race-data-notice" role="status">
          <strong>Arrival times are unknown</strong>
          {estimateReasons.slice(0, 1).map((reason) => (
            <p key={reason}>{reason}</p>
          ))}
          <Button variant="outline" onClick={onOpenPacing ?? onOpenCourse}>
            {onOpenPacing ? 'Open Pacing' : 'Add past efforts on Course'}
          </Button>
        </div>
      ) : (
        !racePlan?.startTime && (
          <p className="race-hint" role="status">
            Set a start time to see arrival clock times and cutoff margins.
          </p>
        )
      )}
      <section className="race-day-stations" aria-labelledby="race-stations-title">
        <div className="race-section-heading">
          <div>
            <h2 id="race-stations-title">Aid stations</h2>
            <p className="race-hint">
              Arrival ranges come from your course estimate. Margins use the latest arrival.
            </p>
          </div>
          {stations.length > 0 && (
            <Button onClick={() => setEditing('new')} disabled={editsDisabled}>
              <Plus size={15} />
              Add station
            </Button>
          )}
        </div>
        {stations.length === 0 ? (
          <EmptyState
            icon={<Flag size={25} />}
            title="No aid stations yet"
            action={
              <Button onClick={() => setEditing('new')} disabled={editsDisabled}>
                Add the first station
              </Button>
            }
          >
            Add the stations from the race guide: distance, cutoff and what they offer. Nothing is
            filled in for you.
          </EmptyState>
        ) : (
          <table className="race-stations">
            <thead>
              <tr>
                <th scope="col">Station</th>
                <th scope="col">Arrival</th>
                <th scope="col">Cutoff</th>
                <th scope="col">Stop</th>
                <th scope="col">What you do</th>
                <th scope="col">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            {raceDay.stations.map((arrival) => (
              <tbody key={arrival.station.id}>
                {legRow(legEndingAt(arrival.station.distanceMeters), arrival.station.name)}
                <StationRow
                  arrival={arrival}
                  units={units}
                  busy={editsDisabled}
                  onEdit={() => setEditing(arrival.station.id)}
                  onRemove={() => void removeStation(arrival.station)}
                />
              </tbody>
            ))}
            {finishLeg && <tbody>{legRow(finishLeg, 'Finish')}</tbody>}
          </table>
        )}
        <ErrorMessage error={action.error} />
      </section>
      {carry && (
        <WhatToCarry
          carry={carry}
          scheduled={(racePlan?.nutrition.schedule.length ?? 0) > 0}
          products={products}
          onOpenNutrition={onOpenNutrition}
          placeName={(meters) =>
            meters === raceDay.finish.distanceMeters &&
            !stations.some((station) => station.distanceMeters === meters)
              ? 'Finish'
              : placeNameAt(meters)
          }
        />
      )}
      <GearChecklist
        gear={racePlan?.gear ?? []}
        busy={editsDisabled}
        onSave={(gear) => saveRacePlan({ gear })}
      />
      {editing === 'start' && (
        <StartAndCutoffDialog
          racePlan={racePlan}
          timezone={timezone}
          onSave={saveRacePlan}
          onClose={() => setEditing(null)}
        />
      )}
      {editing === 'effort' && (
        <EffortAndWeatherDialog
          racePlan={racePlan}
          onSave={saveRacePlan}
          onClose={() => setEditing(null)}
        />
      )}
      {editing !== null && editing !== 'start' && editing !== 'effort' && (
        <StationDialog
          existingStation={stations.find((station) => station.id === editing)}
          units={units}
          products={products}
          courseWaypoints={course ? { raceId: race.id, request } : null}
          onSave={async (station) => {
            await saveRacePlan({ stations: stationsAfterSave(stations, station) });
            savedPosition.current = station.distanceMeters;
          }}
          onClose={() => {
            setEditing(null);
            if (initialStation === editing) onStationReturn?.(savedPosition.current);
          }}
        />
      )}
    </div>
  );
}
