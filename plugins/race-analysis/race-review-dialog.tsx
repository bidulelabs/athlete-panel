'use client';

import { useState } from 'react';
import {
  Button,
  Field,
  Input,
  Modal,
  NativeSelect,
  ReloadableRequestError,
  Textarea,
  useAction,
  duration,
  distance,
} from '@athlete-panel/ui';
import type { Activity, CommandInput, RaceReview } from '@athlete-panel/contracts';
import { DialogActions } from './race-day-dialogs';
import { changedResult, resultFromForm } from './race-review-form';
import { outcomeLabels, reachableStations, reviewActivity, watchClocks } from './race-review';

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
  review,
  activities,
  units,
  refresh,
  linkingActivity,
  onSave,
  onClose,
}: {
  review: RaceReview;
  activities: readonly Activity[];
  units: string;
  refresh: () => Promise<unknown>;
  linkingActivity: boolean;
  onSave: (command: CommandInput) => Promise<unknown>;
  onClose: () => void;
}) {
  const action = useAction();
  const [opened] = useState(review);
  const [outcome, setOutcome] = useState(opened.outcome ?? '');
  const planned = opened.planned;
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
      title={linkingActivity ? 'Link activity' : 'Edit result'}
      description={
        linkingActivity
          ? 'Choose the watch activity of the race. The times you entered stay as they are unless you use the watch times.'
          : 'Leave a field empty when you do not know it. It stays unknown.'
      }
      className="race-dialog"
    >
      <form
        className="dialog-body race-form"
        onSubmit={(event) => {
          event.preventDefault();
          const edited = resultFromForm(new FormData(event.currentTarget), planned, chosenActivity);
          void action.run(async () => {
            const change = changedResult(opened, edited, review);
            if ('conflict' in change)
              throw new ReloadableRequestError(
                `${change.conflict} Use Reload saved data to review the saved version. Your draft will stay open.`,
                async () => void (await refresh()),
              );
            if (Object.keys(change.values).length === 0) return;
            await onSave({
              action: 'raceReview.update',
              id: review.id,
              expectedRevision: review.revision,
              values: change.values,
            });
          }, onClose);
        }}
      >
        <fieldset className="race-dialog-group">
          <legend>Outcome</legend>
          {outcomeChoices.map(([value, label]) => (
            <label key={value}>
              <input
                type="radio"
                name="outcome"
                value={value}
                checked={outcome === value}
                onChange={() => setOutcome(value)}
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
              defaultValue={opened.outcomeStationId ?? ''}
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
                {duration(activity.durationSeconds)} · {distance(activity.distanceMeters, units)}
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
        {outcome === 'finished' && (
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
                    opened.fueling.find((taken) => taken.fuelingId === line.id)?.takenServings ?? ''
                  }
                  readOnly={action.busy}
                />
              </Field>
            ))}
          </fieldset>
        )}
        <Field
          label="Your explanation"
          hint="Pacing, terrain, conditions, equipment, stomach: what you think happened."
        >
          <Textarea
            name="explanation"
            maxLength={4000}
            defaultValue={opened.explanation}
            readOnly={action.busy}
          />
        </Field>
        <p className="race-hint">
          {opened.planned
            ? 'The plan and the watch activity do not change.'
            : 'The watch activity does not change.'}
        </p>
        <DialogActions
          action={action}
          onClose={onClose}
          submitLabel={linkingActivity ? 'Link an activity' : 'Save result'}
        />
      </form>
    </Modal>
  );
}
