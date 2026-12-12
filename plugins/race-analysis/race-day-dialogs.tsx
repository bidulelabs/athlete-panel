'use client';

import { Plus } from 'lucide-react';
import {
  Button,
  Checkbox,
  ErrorMessage,
  Field,
  Input,
  Modal,
  NativeSelect,
  SubmitButton,
  Textarea,
  useAction,
  type PluginPageProps,
} from '@athlete-panel/ui';
import { useRef, useState, type ChangeEvent, type ReactNode } from 'react';
import type { CourseWaypoint, NutritionProduct, RacePlan } from '@athlete-panel/contracts';
import { CourseWaypointSuggestions } from './course-waypoint-suggestions';
import { ProductField, RemovableRow, useEditorRows } from './editor-rows';
import {
  changedEffortAndWeatherFromForm,
  distanceFieldText,
  startAndCutoffFromForm,
  stationFromForm,
} from './race-plan-form';

type Station = RacePlan['stations'][number];
export type ActionState = ReturnType<typeof useAction>;

function DropBagFields({
  dropBag,
  products,
  readOnly,
}: {
  dropBag: Station['dropBag'];
  products: readonly NutritionProduct[];
  readOnly: boolean;
}) {
  const bagRows = useEditorRows(dropBag);
  return (
    <>
      {bagRows.rows.map((row, index) => (
        <RemovableRow
          key={row.key}
          legend={`Drop bag item ${index + 1}`}
          className="race-drop-bag-row"
          readOnly={readOnly}
          onRemove={() => bagRows.remove(row.key)}
        >
          <ProductField
            name="dropBagProductId"
            productId={row.item?.productId}
            products={products}
            readOnly={readOnly}
            autoFocus={row.justAdded}
          />
          <Field label="Servings">
            <Input
              type="number"
              name="dropBagServings"
              required
              min={1}
              max={100}
              step={1}
              defaultValue={row.item?.servings ?? 1}
              readOnly={readOnly}
            />
          </Field>
        </RemovableRow>
      ))}
      {products.length > 0 ? (
        <Button
          ref={bagRows.addButton}
          type="button"
          variant="outline"
          disabled={readOnly || bagRows.rows.length >= 20}
          onClick={bagRows.add}
        >
          <Plus size={15} />
          Add drop bag item
        </Button>
      ) : (
        <p className="race-hint">Add products in Settings, then Nutrition, to fill a drop bag.</p>
      )}
    </>
  );
}

function CutoffFields({
  field,
  label,
  cutoff,
  readOnly,
}: {
  field: string;
  label: string;
  cutoff: RacePlan['finishCutoff'];
  readOnly: boolean;
}) {
  return (
    <fieldset className="race-cutoff-fields">
      <legend>{label}</legend>
      <Field label="Day">
        <NativeSelect
          name={`${field}Day`}
          defaultValue={cutoff?.dayOffset ?? 0}
          disabled={readOnly}
        >
          <option value={0}>Race day</option>
          {[1, 2, 3, 4, 5, 6].map((dayOffset) => (
            <option key={dayOffset} value={dayOffset}>
              {dayOffset === 1 ? 'Next day' : `${dayOffset} days after`}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <Field label="Time" hint="Leave empty for no cutoff.">
        <Input
          type="time"
          name={`${field}Time`}
          defaultValue={cutoff?.time ?? ''}
          readOnly={readOnly}
        />
      </Field>
    </fieldset>
  );
}

export function DialogActions({
  action,
  onClose,
  submitLabel,
  submitDisabled,
  children,
}: {
  action: ActionState;
  onClose: () => void;
  submitLabel: string;
  submitDisabled?: boolean;
  children?: ReactNode;
}) {
  return (
    <>
      <ErrorMessage error={action.error} />
      <div className="dialog-actions">
        {children}
        <Button type="button" variant="outline" onClick={onClose} disabled={action.busy}>
          Cancel
        </Button>
        <SubmitButton busy={action.busy} disabled={submitDisabled}>
          {submitLabel}
        </SubmitButton>
      </div>
    </>
  );
}

export function StartAndCutoffDialog({
  racePlan,
  timezone,
  onSave,
  onClose,
}: {
  racePlan: RacePlan | undefined;
  timezone: string | undefined;
  onSave: (values: Pick<RacePlan, 'startTime' | 'finishCutoff'>) => Promise<unknown>;
  onClose: () => void;
}) {
  const action = useAction();
  return (
    <Modal
      open
      onClose={() => !action.busy && onClose()}
      title="Start and finish cutoff"
      description={`Wall-clock times${timezone ? ` in ${timezone}` : ''}.`}
      className="race-dialog"
    >
      <form
        className="dialog-body race-form"
        onSubmit={(event) => {
          event.preventDefault();
          const values = startAndCutoffFromForm(new FormData(event.currentTarget));
          void action.run(() => onSave(values), onClose);
        }}
      >
        <Field label="Start time" hint="Leave empty if it is not known yet.">
          <Input
            type="time"
            name="startTime"
            defaultValue={racePlan?.startTime ?? ''}
            readOnly={action.busy}
          />
        </Field>
        <CutoffFields
          field="finishCutoff"
          label="Finish cutoff"
          cutoff={racePlan?.finishCutoff ?? null}
          readOnly={action.busy}
        />
        <DialogActions
          action={action}
          onClose={onClose}
          submitLabel="Save start and finish cutoff"
        />
      </form>
    </Modal>
  );
}

type TypedPercent = { value: string; onChange: (text: string) => void };

export function EffortAndWeatherFields({
  effortPercent,
  weatherPercent,
  weatherNote,
  typedEffort,
  typedWeather,
  readOnly,
}: {
  effortPercent: number;
  weatherPercent: number;
  weatherNote: string;
  typedEffort?: TypedPercent;
  typedWeather?: TypedPercent;
  readOnly: boolean;
}) {
  const percentProps = (typed: TypedPercent | undefined, saved: number) =>
    typed
      ? {
          value: typed.value,
          onChange: (event: ChangeEvent<HTMLInputElement>) => typed.onChange(event.target.value),
        }
      : { defaultValue: saved };
  return (
    <>
      <Field
        label="Effort (%)"
        hint="Moving time changes by this much. 8 is 8 % longer, -5 is shorter."
      >
        <Input
          type="number"
          name="effortPercent"
          required
          min={-30}
          max={50}
          step={0.5}
          inputMode="decimal"
          {...percentProps(typedEffort, effortPercent)}
          readOnly={readOnly}
        />
      </Field>
      <Field label="Weather (%)" hint="Heat, mud or wind. Added on top of effort.">
        <Input
          type="number"
          name="weatherPercent"
          required
          min={-20}
          max={50}
          step={0.5}
          inputMode="decimal"
          {...percentProps(typedWeather, weatherPercent)}
          readOnly={readOnly}
        />
      </Field>
      <Field label="Weather note" hint="Your own words, not a forecast.">
        <Textarea
          name="weatherNote"
          rows={2}
          maxLength={300}
          defaultValue={weatherNote}
          readOnly={readOnly}
        />
      </Field>
    </>
  );
}

export function EffortAndWeatherDialog({
  racePlan,
  onSave,
  onClose,
}: {
  racePlan: RacePlan | undefined;
  onSave: (
    values: Partial<Pick<RacePlan, 'effortPercent' | 'weatherPercent' | 'weatherNote'>>,
  ) => Promise<unknown>;
  onClose: () => void;
}) {
  const action = useAction();
  const [opened] = useState(racePlan);
  return (
    <Modal
      open
      onClose={() => !action.busy && onClose()}
      title="Effort and weather"
      description="Your own assumption. It changes moving time on Race day, Nutrition and the race card."
      className="race-dialog"
    >
      <form
        className="dialog-body race-form"
        onSubmit={(event) => {
          event.preventDefault();
          const changed = changedEffortAndWeatherFromForm(
            new FormData(event.currentTarget),
            opened,
          );
          if (Object.keys(changed).length === 0) return onClose();
          void action.run(() => onSave(changed), onClose);
        }}
      >
        <EffortAndWeatherFields
          effortPercent={opened?.effortPercent ?? 0}
          weatherPercent={opened?.weatherPercent ?? 0}
          weatherNote={opened?.weatherNote ?? ''}
          readOnly={action.busy}
        />
        <DialogActions action={action} onClose={onClose} submitLabel="Save effort and weather" />
      </form>
    </Modal>
  );
}

export function StationDialog({
  existingStation,
  units,
  products,
  courseWaypoints,
  onSave,
  onClose,
}: {
  existingStation: Station | undefined;
  units: string;
  products: readonly NutritionProduct[];
  courseWaypoints: { raceId: string; request: PluginPageProps['request'] } | null;
  onSave: (station: Station) => Promise<unknown>;
  onClose: () => void;
}) {
  const action = useAction();
  const form = useRef<HTMLFormElement>(null);
  const fillFromWaypoint = ({ name, distanceMeters }: CourseWaypoint) => {
    const field = (fieldName: string) =>
      form.current!.elements.namedItem(fieldName) as HTMLInputElement;
    field('name').value = name;
    field('distance').value = distanceFieldText(distanceMeters, units);
    if (field('source').value === '') field('source').value = 'Waypoint in the course file';
  };
  return (
    <Modal
      open
      onClose={() => !action.busy && onClose()}
      title={existingStation ? `Edit ${existingStation.name}` : 'Add aid station'}
      description="Copy what the race guide says. Stations are kept in course order."
      className="race-dialog"
    >
      <form
        ref={form}
        className="dialog-body race-form"
        onSubmit={(event) => {
          event.preventDefault();
          const station = stationFromForm(
            new FormData(event.currentTarget),
            existingStation,
            units,
          );
          void action.run(() => onSave(station), onClose);
        }}
      >
        {courseWaypoints && !existingStation && (
          <CourseWaypointSuggestions
            raceId={courseWaypoints.raceId}
            request={courseWaypoints.request}
            units={units}
            onPick={fillFromWaypoint}
          />
        )}
        <Field label="Name">
          <Input
            name="name"
            required
            maxLength={80}
            defaultValue={existingStation?.name ?? ''}
            readOnly={action.busy}
          />
        </Field>
        <Field label={`Distance from the start (${units === 'imperial' ? 'mi' : 'km'})`}>
          <Input
            name="distance"
            type="number"
            required
            min={0}
            step="any"
            inputMode="decimal"
            defaultValue={
              existingStation ? distanceFieldText(existingStation.distanceMeters, units) : ''
            }
            readOnly={action.busy}
          />
        </Field>
        <CutoffFields
          field="cutoff"
          label="Cutoff"
          cutoff={existingStation?.cutoff ?? null}
          readOnly={action.busy}
        />
        <Field label="Planned stop (minutes)">
          <Input
            name="stopMinutes"
            type="number"
            required
            min={0}
            max={1440}
            step={1}
            defaultValue={existingStation ? Math.round(existingStation.stopSeconds / 60) : 0}
            readOnly={action.busy}
          />
        </Field>
        <fieldset className="race-dialog-group">
          <legend>What the station offers</legend>
          <label className="checkbox-row">
            <Checkbox
              name="water"
              defaultChecked={existingStation?.water ?? false}
              disabled={action.busy}
            />
            Water at this station
          </label>
          <Field label="Food offered">
            <Input
              name="food"
              maxLength={200}
              defaultValue={existingStation?.food ?? ''}
              readOnly={action.busy}
            />
          </Field>
        </fieldset>
        <DropBagFields
          dropBag={existingStation?.dropBag ?? []}
          products={products}
          readOnly={action.busy}
        />
        <Field label="What you do">
          <Textarea
            name="action"
            rows={2}
            maxLength={300}
            defaultValue={existingStation?.action ?? ''}
            readOnly={action.busy}
          />
        </Field>
        <fieldset className="race-dialog-group">
          <legend>Where this comes from</legend>
          <Field label="Source" hint="Such as the race guide or an email from the organizer.">
            <Input
              name="source"
              maxLength={120}
              defaultValue={existingStation?.source ?? ''}
              readOnly={action.busy}
            />
          </Field>
          <label className="checkbox-row">
            <Checkbox
              name="verified"
              defaultChecked={existingStation?.verified ?? false}
              disabled={action.busy}
            />
            Confirmed by the organizer or the race guide
          </label>
        </fieldset>
        <DialogActions
          action={action}
          onClose={onClose}
          submitLabel={existingStation ? 'Save aid station' : 'Add aid station'}
        />
      </form>
    </Modal>
  );
}
