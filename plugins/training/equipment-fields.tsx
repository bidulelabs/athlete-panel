'use client';
import {
  equipmentDefinitions,
  totalEquipmentWeight,
  type EquipmentPreferences,
  type ExerciseEquipment,
} from '@athlete-panel/contracts';
import { Button, Field, Input, NativeSelect } from '@athlete-panel/ui';
import {
  equipmentName,
  inventoryDescription,
  trainingLocation,
  equipmentWarnings,
  weightText,
} from './equipment';
import { kilogramsPerPound } from './strength-loads';
import { unitFieldText } from './unit-field';

type Context = { settings?: EquipmentPreferences; locationId?: string | null; imperial: boolean };
export function TrainingLocationField({
  settings,
  locationId,
  imperial,
  select,
}: Context & { select: (id: string) => void }) {
  const location = trainingLocation(settings, locationId);
  const definitions = equipmentDefinitions(settings);
  const items = location?.mode === 'bodyweight' ? [] : (location?.items ?? []);
  const name = (id: string) => definitions.find((d) => d.id === id)?.name;
  return (
    <section aria-label="Workout equipment">
      <Field label="Training location">
        <NativeSelect value={locationId ?? ''} onChange={(e) => select(e.target.value)}>
          <option value="">Unspecified</option>
          <option value="bodyweight">Bodyweight only</option>
          {locationId && locationId !== 'bodyweight' && !location && (
            <option value={locationId}>Previous location</option>
          )}
          {settings?.locations
            .filter((l) => !l.archived || l.id === locationId)
            .map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
                {l.archived ? ' (archived)' : ''}
              </option>
            ))}
        </NativeSelect>
      </Field>
      {location && (
        <p className="form-footnote">
          {location.mode === 'bodyweight'
            ? 'Bodyweight only'
            : (location.mode === 'partial' ? 'Partial list' : 'Complete list') +
              ' · ' +
              (items.map((i) => name(i.equipmentId)).join(' · ') || 'No equipment listed')}
        </p>
      )}
      {items.length > 0 && (
        <details>
          <summary>View equipment</summary>
          <ul>
            {items.map((i) => (
              <li key={i.equipmentId}>
                {name(i.equipmentId)} · {inventoryDescription(i, imperial)}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

export function PrescriptionFields({
  settings,
  locationId,
  imperial,
  rows = [],
  change,
}: Context & { rows?: ExerciseEquipment[]; change: (rows: ExerciseEquipment[]) => void }) {
  const location = trainingLocation(settings, locationId);
  const here = new Set(
    location?.mode === 'bodyweight' ? [] : location?.items.map((i) => i.equipmentId),
  );
  const definitions = equipmentDefinitions(settings);
  const unused = definitions
    .filter((d) => !rows.some((r) => r.equipmentId === d.id))
    .sort((a, b) => Number(here.has(b.id)) - Number(here.has(a.id)));
  const patch = (i: number, values: Partial<ExerciseEquipment>) =>
    change(rows.map((row, index) => (index === i ? { ...row, ...values } : row)));
  const factor = imperial ? kilogramsPerPound : 1;
  const total = totalEquipmentWeight(rows);
  const warnings = equipmentWarnings(rows, settings, locationId, imperial);
  return (
    <>
      <Field label="Equipment">
        <NativeSelect
          value=""
          disabled={rows.length >= 12}
          onChange={(e) => {
            const item = unused.find((d) => d.id === e.target.value);
            if (item)
              change([
                ...rows,
                {
                  equipmentId: item.id,
                  ...(item.category === 'Custom' ? { customName: item.name } : {}),
                },
              ]);
          }}
        >
          <option value="">Add equipment (optional)</option>
          {unused.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
              {here.has(d.id) ? ' · Available here' : ''}
            </option>
          ))}
        </NativeSelect>
      </Field>
      {rows.map((row, index) => {
        const label = equipmentName(row);
        const definition = definitions.find((d) => d.id === row.equipmentId);
        return (
          <div key={row.equipmentId} role="group" aria-label={label}>
            <div className="section-heading">
              <strong>{label}</strong>
              <Button
                variant="link"
                type="button"
                aria-label={'Remove ' + label}
                onClick={() => change(rows.filter((r) => r !== row))}
              >
                Remove
              </Button>
            </div>
            {row.equipmentId !== 'bodyweight' && (
              <div className="form-grid">
                <Field label="Quantity">
                  <Input
                    type="number"
                    min="1"
                    max="1000"
                    step="1"
                    placeholder="1"
                    value={row.quantity ?? ''}
                    onChange={(e) =>
                      patch(index, {
                        quantity: e.target.value ? Number(e.target.value) : undefined,
                      })
                    }
                  />
                </Field>
                {(definition?.weighted ?? true) && (
                  <Field label={'Weight per item · ' + (imperial ? 'lb' : 'kg')}>
                    <Input
                      type="number"
                      min="0.001"
                      step="any"
                      value={unitFieldText(row.unitWeightKg, factor)}
                      onChange={(e) =>
                        patch(index, {
                          unitWeightKg: e.target.value
                            ? Number(e.target.value) * factor
                            : undefined,
                        })
                      }
                    />
                  </Field>
                )}
              </div>
            )}
          </div>
        );
      })}
      {total != null && (
        <p>
          Total external weight · <strong>{weightText(total, imperial)}</strong>
        </p>
      )}
      {warnings.length > 0 && (
        <div role="status">
          <strong>Equipment availability</strong>
          {warnings.map((w) => (
            <p key={w}>{w}</p>
          ))}
          <p>Edit the equipment or save as planned.</p>
        </div>
      )}
    </>
  );
}
