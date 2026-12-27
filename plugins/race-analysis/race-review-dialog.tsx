'use client';

import { useState } from 'react';
import {
  Button,
  Field,
  Input,
  Modal,
  NativeSelect,
  ReloadableRequestError,
  useAction,
  duration,
  dateLabel,
  distance,
} from '@athlete-panel/ui';
import {
  raceReviewLessonLimit,
  resultFields,
  publishedFields,
  safeResultsUrl,
  type RaceLink,
  type Workout,
  type RaceType,
  type ReportedFields,
  type ResultDesignation,
  resultKeys,
  type Activity,
  type CommandInput,
  type RaceReview,
} from '@athlete-panel/contracts';
import { UseSource, ResultChanges, type ResultPreview } from './result-changes';
import { LimitationFields } from '../training/public/client';
import {
  linkedWorkoutReport,
  resultProblem,
  attributedChanges,
  currentEvidence,
} from '../training/public/shared';
import { unitMeters } from './history-filters';
import { RatingFields, FinishFields, ReflectionFields, WatchSummary } from './result-fields';
import { DialogActions } from './race-day-dialogs';
import { changedResult, resultFromForm } from './race-review-form';
import {
  outcomeLabels,
  reachableStations,
  refreshedDraftPlan,
  reviewActivity,
  watchClocks,
} from './race-review';

const outcomeChoices: Array<[string, string]> = [['', 'Not set'], ...Object.entries(outcomeLabels)];

const clockOf = (startedAt: string, timezone: string) =>
  new Date(startedAt).toLocaleTimeString('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: timezone,
  });

function ClockFields({
  name,
  label,
  clock,
  readOnly,
}: {
  name: string;
  label: string;
  clock: { dayOffset: number; time: string } | null;
  readOnly: boolean;
}) {
  return (
    <span className="race-clock-fields">
      <NativeSelect
        name={`${name}Day`}
        aria-label={`${label} day`}
        defaultValue={clock?.dayOffset ?? 0}
        disabled={readOnly}
      >
        <option value={0}>Race day</option>
        {[1, 2, 3, 4, 5, 6].map((dayOffset) => (
          <option key={dayOffset} value={dayOffset}>
            {dayOffset === 1 ? 'Next day' : `${dayOffset} days after`}
          </option>
        ))}
      </NativeSelect>
      <Input
        type="time"
        name={`${name}Time`}
        aria-label={`${label} time`}
        defaultValue={clock?.time ?? ''}
        readOnly={readOnly}
      />
    </span>
  );
}

export function ResultDialog({
  designation,
  today,
  analysisRevision,
  review,
  activities,
  units,
  refresh,
  linkingActivity,
  workouts,
  link,
  raceType,
  raceDate,
  raceTitle,
  creating = false,
  onSave,
  onClose,
}: {
  analysisRevision: number;
  designation?: ResultDesignation;
  today: string;
  review: RaceReview;
  activities: readonly Activity[];
  raceTitle: string;
  workouts: readonly Workout[];
  link?: RaceLink;
  raceType?: RaceType;
  raceDate?: string;
  units: string;
  refresh: () => Promise<unknown>;
  linkingActivity: boolean;
  creating?: boolean;
  onSave: (command: CommandInput) => Promise<unknown>;
  onClose: () => void;
}) {
  const action = useAction();
  const [initial] = useState({ review, analysisRevision, creating, designation });
  const [preview, setPreview] = useState<ResultPreview | null>(null);
  const opened = initial.review;

  const [feedback, setFeedback] = useState<ReportedFields>({
    limiters: opened.limiters,
    limiterNote: opened.limiterNote,
  });
  const [problem, setProblem] = useState<string | null>(null);
  const invalidatePreview = () => {
    setPreview(null);
    setProblem(null);
  };
  const [outcome, setOutcome] = useState(opened.outcome ?? '');
  const [station, setStation] = useState(opened.outcomeStationId ?? '');
  // Keep the finish clock mounted once offered. A change of outcome must not erase a draft.
  const [showFinishClock, setShowFinishClock] = useState(
    opened.outcome === 'finished' || !!opened.finishedAt,
  );
  const snapshot =
    creating && analysisRevision !== initial.analysisRevision
      ? refreshedDraftPlan(opened.planned, review.planned)
      : opened.planned;
  // Keep the draft visible even when it can no longer be safely submitted.
  const planned = snapshot === undefined ? opened.planned : snapshot;
  const stations = planned ? reachableStations(planned) : [];
  const linked = opened.activity;
  const linkedIsListed = linked && activities.some((activity) => activity.id === linked.id);
  const preselectedActivityId =
    linkingActivity && activities.length === 1 ? activities[0]!.id : (linked?.id ?? '');
  const [pickedActivityId, setPickedActivityId] = useState(preselectedActivityId);
  const activityId =
    pickedActivityId === linked?.id ||
    activities.some((activity) => activity.id === pickedActivityId)
      ? pickedActivityId
      : '';
  const [watchTimes, setWatchTimes] = useState<
    (ReturnType<typeof watchClocks> & { appliedCount: number; finishAppliedCount: number }) | null
  >(null);
  const chosenActivity = (id: string) =>
    id === linked?.id
      ? linked
      : (activities.filter((activity) => activity.id === id).map(reviewActivity)[0] ?? null);
  const entered = (stationId: string) =>
    opened.stations.find((line) => line.stationId === stationId);
  return (
    <Modal
      open
      onClose={() => !action.busy && onClose()}
      title={creating ? 'Record result' : linkingActivity ? 'Link activity' : 'Edit result'}
      description={
        linkingActivity
          ? 'Choose the watch activity of the race. The times you entered stay as they are unless you use the watch times.'
          : raceTitle +
            ' · ' +
            dateLabel(opened.raceDate) +
            (activityId ? '' : ' · No watch activity')
      }
      className="race-dialog feedback-dialog"
    >
      <form
        className="dialog-body race-form race-result-form"
        onInvalidCapture={(event) => {
          const el = event.target as HTMLElement;
          const section = el.closest('details');
          if (section) section.open = true;
        }}
        onChange={(event) => {
          setProblem(null);
          if (!event.target.name?.startsWith('choice-')) setPreview(null);
          event.currentTarget
            .querySelectorAll('[aria-describedby="race-field-error"]')
            .forEach((el) => {
              el.removeAttribute('aria-invalid');
              el.removeAttribute('aria-describedby');
            });
        }}
        onSubmit={(event) => {
          event.preventDefault();
          const form = event.currentTarget;
          const fields = new FormData(form);
          const edited = {
            ...resultFromForm(fields, planned, chosenActivity, unitMeters(units)),
            ...feedback,
            limiterNote: feedback.limiterNote?.trim() || null,
          };
          const invalid = (field: string, message: string) => {
            const el = form.elements.namedItem(field);
            if (el instanceof HTMLElement) {
              const hidden = el.closest<HTMLElement>('[hidden]');
              if (hidden) hidden.hidden = false;
              const parent = el.closest('details');
              if (parent) parent.open = true;
              el.setAttribute('aria-invalid', 'true');
              el.setAttribute('aria-describedby', 'race-field-error');
              el.focus();
            }
            setProblem(message);
          };
          if (fields.has('fuelName') && !edited.extraFuel)
            return invalid('fuelName', 'Enter a product name or remove the unplanned product.');
          for (const [name, schema] of Object.entries(resultFields)) {
            if (!schema.safeParse(edited[name as keyof typeof resultFields]).success)
              return invalid(
                name,
                name === 'officialSeconds'
                  ? 'Enter a positive official time as H:MM:SS.'
                  : name === 'resultsUrl'
                    ? 'Use a public results URL without credentials or URL parameters.'
                    : 'Enter a valid measurement or placing.',
              );
          }
          if (outcome !== 'finished' && fields.get('finishedAtTime'))
            return invalid('finishedAtTime', 'Clear the finish clock before changing the outcome.');
          const resultSource =
            initial.designation && fields.has('published')
              ? { ...initial.designation, checkedOn: String(fields.get('checkedOn')) }
              : undefined;
          if (resultSource && JSON.stringify(initial.designation) !== JSON.stringify(designation))
            return setProblem(
              'The selected source changed. Reopen this form and verify your runner.',
            );
          if (
            resultSource &&
            edited.resultsUrl &&
            edited.resultsUrl !== opened.resultsUrl &&
            edited.resultsUrl !== resultSource.url
          )
            return invalid('resultsUrl', 'Use the selected source link or keep the original link.');
          if (
            opened.resultsUrl &&
            !safeResultsUrl(opened.resultsUrl) &&
            !fields.has('removeHiddenLink') &&
            !edited.resultsUrl
          )
            delete edited.resultsUrl;
          const previous = creating ? opened : review;
          const changes = Object.fromEntries(
            resultKeys
              .filter(
                (k) =>
                  fields.getAll('attribute').includes(k) ||
                  (edited[k] ?? null) !== (opened[k] ?? null),
              )
              .map((k) => [k, edited[k]]),
          );
          const keys = attributedChanges(previous, changes, resultSource);
          const reviewChanges =
            keys.length > 0 &&
            (resultSource ||
              keys.some(
                (k) =>
                  Object.hasOwn(publishedFields, k) ||
                  (previous[k] != null &&
                    (k !== 'outcome' ||
                      currentEvidence(previous).some(
                        (e) => e.source !== 'owner' && e.values[k] !== undefined,
                      ))),
              ));
          const draft = { source: resultSource, edited, keys };
          if (reviewChanges && !preview) {
            setPreview(draft);
            return;
          }
          if (preview && previous.revision !== opened.revision)
            return setProblem(
              'The saved result changed. Reopen the form before choosing a source.',
            );
          // Programmatic edits may skip native change events. Never treat a missing
          // choice or an altered value as consent to overwrite a saved field.
          if (
            preview &&
            (JSON.stringify(preview) !== JSON.stringify(draft) ||
              keys.some((k) => {
                const choice = fields.get('choice-' + k);
                return previous[k] != null && choice !== 'keep' && choice !== 'use';
              }))
          ) {
            setPreview(null);
            return setProblem('The draft changed. Review your changes again before confirming.');
          }
          const use = keys.filter((k) => fields.get('choice-' + k) !== 'keep');
          for (const k of keys) if (!use.includes(k)) Object.assign(edited, { [k]: previous[k] });
          if (keys.includes('outcome') && !use.includes('outcome')) {
            edited.outcomeStationId = previous.outcomeStationId;
            edited.finishedAt = previous.finishedAt;
          }
          const error = resultProblem(edited);
          if (error) return invalid(error.field, error.message);
          const additions = (['repeat', 'change'] as const).flatMap((kind) => {
            const text = String(fields.get(kind) ?? '').trim();
            return text ? [{ kind, text, id: crypto.randomUUID() }] : [];
          });
          const remaining = raceReviewLessonLimit - review.lessons.length;
          if (additions.length > remaining)
            return invalid(
              additions[remaining]!.kind,
              remaining === 0
                ? 'The review is full. Clear your new lessons to save the other changes.'
                : 'Only one lesson fits. Keep either Repeat next time or Change next time.',
            );
          void action.run(async () => {
            if (creating !== initial.creating || (!creating && review.id !== opened.id))
              throw new Error(
                'Another tab saved a different review. Your draft is still here. Compare it with the saved review before editing again.',
              );
            if (snapshot === undefined)
              throw new Error(
                'The saved plan or products changed. Copy your entries and reopen Record result to review the new plan.',
              );
            const change = changedResult(opened, edited, creating ? opened : review);
            if ('conflict' in change)
              throw new ReloadableRequestError(
                `${change.conflict} Use Reload saved data to review the saved version. Your draft will stay open.`,
                async () => void (await refresh()),
              );
            const values = {
              ...change.values,
              ...(resultSource && Object.fromEntries(use.map((k) => [k, edited[k]]))),
              ...(additions.length && {
                lessons: [...(creating ? [] : review.lessons), ...additions],
              }),
            };
            if (creating) {
              await onSave({
                action: 'raceReview.create',
                resultSource: use.length ? resultSource : undefined,
                values: {
                  id: opened.id,
                  eventId: opened.eventId,
                  raceDate: opened.raceDate,
                  planned: snapshot,
                  activity: edited.activity,
                  ...values,
                },
              });
              return;
            }
            if (Object.keys(values).length === 0) return;
            await onSave({
              action: 'raceReview.update',
              resultSource: use.length ? resultSource : undefined,
              id: review.id,
              expectedRevision: review.revision,
              values,
            });
          }, onClose);
        }}
      >
        <fieldset className="race-dialog-group race-outcomes">
          <legend>Outcome</legend>
          {outcomeChoices
            .filter(([value]) => value !== 'stoppedAtStation' || stations.length > 0)
            .map(([value, label]) => (
              <label key={value}>
                <input
                  type="radio"
                  name="outcome"
                  value={value}
                  checked={outcome === value}
                  onChange={() => {
                    if (value === 'finished') setShowFinishClock(true);
                    setOutcome(value);
                  }}
                  disabled={action.busy}
                />{' '}
                {label}
              </label>
            ))}
        </fieldset>
        {(outcome === 'stoppedAtStation' || outcome === 'missedCutoff') && (
          <Field label="Station">
            <NativeSelect
              name="outcomeStationId"
              required={outcome === 'stoppedAtStation'}
              value={station}
              onChange={(e) => setStation(e.target.value)}
              disabled={action.busy}
            >
              <option value="">Not set</option>
              {stations.map((station) => (
                <option key={station.id} value={station.id}>
                  {station.name}
                </option>
              ))}
            </NativeSelect>
          </Field>
        )}
        {initial.designation && (
          <UseSource
            selection={initial.designation}
            today={today}
            review={opened}
            busy={action.busy}
          />
        )}
        <FinishFields
          review={opened}
          outcome={outcome}
          units={units}
          busy={action.busy}
          onClear={invalidatePreview}
        />
        <RatingFields review={opened} busy={action.busy} />
        <LimitationFields
          reveal
          busy={action.busy}
          sport={raceType}
          value={feedback}
          reference={
            outcome !== 'didNotStart' && raceDate === opened.raceDate
              ? linkedWorkoutReport(workouts, opened.raceDate, link, activityId)
              : undefined
          }
          onChange={(patch) => {
            invalidatePreview();
            setFeedback({ ...feedback, ...patch });
          }}
        />
        {creating && planned && (
          <p className="race-hint">
            Saving this result keeps a copy of the current plan for comparison.
          </p>
        )}
        {chosenActivity(activityId) && (
          <WatchSummary watch={chosenActivity(activityId)!} review={opened} units={units} />
        )}
        <details open={!creating || !!linked || linkingActivity}>
          <summary>Watch and race clocks</summary>
          <div className="race-form">
            <Field label="Watch activity">
              <NativeSelect
                name="activity"
                value={activityId}
                onChange={(event) => setPickedActivityId(event.target.value)}
                disabled={action.busy}
              >
                <option value="">No activity</option>
                {linked && !linkedIsListed && (
                  <option value={linked.id}>
                    Linked activity · {clockOf(linked.startedAt, review.timezone)} ·{' '}
                    {duration(linked.durationSeconds)}
                  </option>
                )}
                {activities.map((activity) => (
                  <option key={activity.id} value={activity.id}>
                    {activity.title} · {clockOf(activity.startedAt, review.timezone)} ·{' '}
                    {duration(activity.durationSeconds)} ·{' '}
                    {distance(activity.distanceMeters, units)}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            {chosenActivity(activityId) && (
              <Button
                type="button"
                variant="outline"
                disabled={action.busy}
                onClick={() => {
                  const watchClock = watchClocks(
                    chosenActivity(activityId)!,
                    review.raceDate,
                    review.timezone,
                  );
                  invalidatePreview();
                  setWatchTimes({
                    ...watchClock,
                    appliedCount: (watchTimes?.appliedCount ?? 0) + 1,
                    finishAppliedCount:
                      (watchTimes?.finishAppliedCount ?? 0) + (watchClock.finishedAt ? 1 : 0),
                  });
                }}
              >
                Use the watch times
              </Button>
            )}
            <Field label="Start time" hint="The time you actually started. Empty stays unknown.">
              <Input
                key={watchTimes?.appliedCount ?? 0}
                type="time"
                name="startedAt"
                placeholder={planned?.startTime ?? undefined}
                defaultValue={watchTimes?.startedAt ?? opened.startedAt ?? ''}
                readOnly={action.busy}
              />
            </Field>
            {showFinishClock && (
              <Field label="Finish time">
                <ClockFields
                  name="finishedAt"
                  label="Finish"
                  clock={watchTimes?.finishedAt ?? opened.finishedAt}
                  readOnly={action.busy}
                  key={watchTimes?.finishAppliedCount ?? 0}
                />
              </Field>
            )}
          </div>
        </details>
        <details open={!creating}>
          <summary>Results link and lessons</summary>
          <div className="race-form">
            <ReflectionFields review={opened} busy={action.busy} />
          </div>
        </details>
        <details
          open={
            !creating &&
            (stations.length > 0 ||
              !!planned?.fueling.length ||
              !!opened.extraFuel ||
              opened.extraFluidMillilitres != null)
          }
        >
          <summary>Checkpoints and nutrition</summary>
          {stations.length > 0 && (
            <table className="race-stations race-review-stations">
              <thead>
                <tr>
                  <th scope="col">Station</th>
                  <th scope="col">Arrival</th>
                  <th scope="col">Stop</th>
                </tr>
              </thead>
              <tbody>
                {stations.map((station) => (
                  <tr key={station.id}>
                    <th scope="row">
                      {station.name} · {distance(station.distanceMeters, units)}
                    </th>
                    <td data-label="Arrival">
                      <ClockFields
                        name="stationArrival"
                        label={`${station.name} arrival`}
                        clock={entered(station.id)?.arrivedAt ?? null}
                        readOnly={action.busy}
                      />
                    </td>
                    <td data-label="Stop">
                      <span className="race-rehearsal-amount">
                        <Input
                          type="number"
                          name="stopMinutes"
                          min={0}
                          max={1440}
                          step="any"
                          inputMode="decimal"
                          aria-label={`${station.name} stop (minutes)`}
                          defaultValue={
                            entered(station.id)?.stopSeconds == null
                              ? ''
                              : entered(station.id)!.stopSeconds! / 60
                          }
                          readOnly={action.busy}
                        />
                        min
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {planned && planned.fueling.length > 0 && (
            <fieldset className="race-dialog-group">
              <legend>Fueling taken</legend>
              {planned.fueling.map((line) => (
                <Field
                  key={line.id}
                  label={line.productName}
                  hint={
                    line.plannedServings === null
                      ? undefined
                      : `Planned ${Math.round(line.plannedServings * 10) / 10}`
                  }
                >
                  <Input
                    type="number"
                    name="takenServings"
                    min={0}
                    max={100}
                    step={0.5}
                    inputMode="decimal"
                    defaultValue={
                      opened.fueling.find((taken) => taken.fuelingId === line.id)?.takenServings ??
                      ''
                    }
                    readOnly={action.busy}
                  />
                </Field>
              ))}
            </fieldset>
          )}
          <fieldset className="race-dialog-group" disabled={action.busy}>
            <legend>Reported intake</legend>
            <Field label="Plain water (ml)" hint="Leave unknown amounts blank. Enter 0 for none.">
              <Input
                name="extraFluidMillilitres"
                type="number"
                min={0}
                max={20000}
                defaultValue={opened.extraFluidMillilitres ?? ''}
              />
            </Field>
            <Field label="Stomach">
              <NativeSelect name="stomach" defaultValue={opened.stomach ?? ''}>
                <option value="">Not reported</option>
                <option value="comfortable">Comfortable</option>
                <option value="mild">Mild discomfort</option>
                <option value="poor">Poor</option>
              </NativeSelect>
            </Field>
            <ExtraFuelFields review={opened} />
          </fieldset>
        </details>
        {preview && <ResultChanges preview={preview} review={creating ? opened : review} />}
        {problem && (
          <p role="alert" id="race-field-error">
            {problem}
          </p>
        )}
        {(opened.planned || activityId) && (
          <p className="race-hint">
            {opened.planned ? 'The saved plan stays unchanged. ' : ''}
            {activityId &&
              'Watch times fill the race clocks only. Your official time stays separate.'}
          </p>
        )}
        <DialogActions
          action={action}
          onClose={onClose}
          submitLabel={
            preview ? 'Confirm result' : linkingActivity ? 'Link an activity' : 'Save result'
          }
        />
      </form>
    </Modal>
  );
}

function ExtraFuelFields({ review }: { review: RaceReview }) {
  const item = review.extraFuel;
  const [enabled, setEnabled] = useState(!!item);
  return enabled ? (
    <div className="race-form">
      <Field label="Unplanned product">
        <Input name="fuelName" required maxLength={255} defaultValue={item?.productName} />
      </Field>
      <Field label="Servings taken">
        <Input
          type="number"
          step={0.5}
          min={0}
          max={100}
          name="extraServings"
          defaultValue={item?.takenServings ?? ''}
        />
      </Field>
      <Field label="Carbohydrate per serving (g)">
        <Input
          type="number"
          step="any"
          min={0}
          max={500}
          name="extraCarbs"
          defaultValue={item?.carbohydrateGrams ?? ''}
        />
      </Field>
      <Field label="Fluid per serving (ml)">
        <Input
          type="number"
          step="any"
          min={0}
          max={5000}
          name="extraFluid"
          defaultValue={item?.fluidMillilitres ?? ''}
        />
      </Field>
      <Field label="Sodium per serving (mg)">
        <Input
          type="number"
          step="any"
          min={0}
          max={10000}
          name="extraSodium"
          defaultValue={item?.sodiumMilligrams ?? ''}
        />
      </Field>
      <Button type="button" variant="outline" onClick={() => setEnabled(false)}>
        Remove unplanned product
      </Button>
    </div>
  ) : (
    <Button type="button" variant="outline" onClick={() => setEnabled(true)}>
      Add unplanned product
    </Button>
  );
}
