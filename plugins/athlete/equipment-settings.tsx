'use client';
import { useState } from 'react';
import { MapPin, Plus, Star } from 'lucide-react';
import {
  equipmentDefinitions,
  equipmentPreference,
  type EquipmentDefinition,
  type EquipmentInventoryItem as Item,
  type EquipmentPreferences,
  type EquipmentPreference,
  type TrainingLocation,
} from '@athlete-panel/contracts';
import { Button, Field, Input, NativeSelect, requestId } from '@athlete-panel/ui';
import {
  inventoryDescription,
  kilogramsPerPound,
  unitFieldTextKeepingTyped,
} from '../training/public/shared';
import './equipment-settings.css';

const modes = { partial: 'Partial list', complete: 'Complete list', bodyweight: 'Bodyweight only' };
const choices = { preferred: 'Preferred', neutral: 'Neutral', avoid: 'Avoid' };
type SettingsProps = {
  original: EquipmentPreferences;
  value: EquipmentPreferences;
  onChange: (value: EquipmentPreferences) => void;
  imperial: boolean;
  disabled: boolean;
};

function Preference({
  value,
  onChange,
  label,
  inherit,
}: {
  label: string;
  value?: EquipmentPreference;
  onChange: (p: EquipmentPreference) => void;
  inherit?: EquipmentPreference;
}) {
  return (
    <Field label={label}>
      <NativeSelect
        value={value ?? ''}
        onChange={(e) => onChange(e.target.value as EquipmentPreference)}
      >
        {inherit && <option value="">Use general preference ({choices[inherit]})</option>}
        {Object.entries(choices).map(([v, title]) => (
          <option key={v} value={v}>
            {title}
          </option>
        ))}
      </NativeSelect>
    </Field>
  );
}

function Weight({
  title,
  kg,
  imperial,
  change,
  optional = false,
}: {
  title: string;
  kg?: number;
  imperial: boolean;
  change: (kg: number) => void;
  optional?: boolean;
}) {
  const factor = imperial ? kilogramsPerPound : 1;
  const [typed, setTyped] = useState('');
  return (
    <Field label={title + (imperial ? ' · lb' : ' · kg')}>
      <Input
        type="number"
        step="any"
        min="0.0001"
        required={!optional}
        inputMode="decimal"
        value={unitFieldTextKeepingTyped(typed, kg ?? 0, factor)}
        onChange={(e) => {
          setTyped(e.target.value);
          change(Number(e.target.value) * factor);
        }}
      />
    </Field>
  );
}
function Quantity({ count, change }: { count?: number; change: (q?: number) => void }) {
  return (
    <Field label="Quantity">
      <Input
        type="number"
        min={1}
        max={1000}
        placeholder="Unknown"
        value={count ?? ''}
        onChange={(e) => change(e.target.value ? Number(e.target.value) : undefined)}
      />
    </Field>
  );
}
function ItemEditor({
  item,
  definition,
  imperial,
  preference,
  change,
  remove,
}: {
  item: Item;
  definition: EquipmentDefinition;
  imperial: boolean;
  preference: EquipmentPreference;
  change: (i: Item) => void;
  remove: () => void;
}) {
  const { equipmentId } = item;
  const base = { equipmentId, preference: item.preference };
  const quantity = item.type === 'fixed' ? undefined : item.quantity;
  return (
    <fieldset className="gear-fields">
      <legend>{definition.name}</legend>
      <div className="gear-grid">
        <Preference
          label="Preference at this location"
          inherit={preference}
          value={item.preference}
          onChange={(p) => change({ ...item, preference: p || undefined })}
        />
        {definition.weighted && (
          <Field label="Weight type">
            <NativeSelect
              value={item.type}
              onChange={(e) => {
                if (e.target.value === 'fixed')
                  change({ ...base, type: 'fixed', weights: [{ weightKg: 0, quantity }] });
                else if (e.target.value === 'adjustable')
                  change({ ...base, type: 'adjustable', minKg: 0, maxKg: 0, quantity });
                else change({ ...base, type: 'available', quantity });
              }}
            >
              <option value="available">Weight unknown</option>
              <option value="fixed">Fixed weights</option>
              <option value="adjustable">Adjustable weights</option>
            </NativeSelect>
          </Field>
        )}
        {item.type !== 'fixed' && (
          <Quantity count={item.quantity} change={(quantity) => change({ ...item, quantity })} />
        )}
        {item.type === 'adjustable' && (
          <>
            <Weight
              title="Minimum per item"
              kg={item.minKg}
              imperial={imperial}
              change={(minKg) => change({ ...item, minKg })}
            />
            <Weight
              title="Maximum per item"
              kg={item.maxKg}
              imperial={imperial}
              change={(maxKg) => change({ ...item, maxKg })}
            />
            <Weight
              optional
              title="Weight increment"
              kg={item.stepKg}
              imperial={imperial}
              change={(stepKg) => change({ ...item, stepKg: stepKg || undefined })}
            />
          </>
        )}
      </div>
      {item.type === 'fixed' && (
        <>
          {item.weights.map((row, index) => {
            const update = (patch: Partial<typeof row>) =>
              change({
                ...item,
                weights: item.weights.map((w, i) => (i === index ? { ...row, ...patch } : w)),
              });
            return (
              <div key={index} className="gear-grid">
                <Weight
                  title="Weight per item"
                  kg={row.weightKg}
                  imperial={imperial}
                  change={(weightKg) => update({ weightKg })}
                />
                <Quantity count={row.quantity} change={(quantity) => update({ quantity })} />
                {item.weights.length > 1 && (
                  <Button
                    type="button"
                    variant="link"
                    onClick={() =>
                      change({ ...item, weights: item.weights.filter((_, i) => i !== index) })
                    }
                  >
                    Remove weight
                  </Button>
                )}
              </div>
            );
          })}
          <Button
            type="button"
            variant="link"
            disabled={item.weights.length >= 100}
            onClick={() => change({ ...item, weights: [...item.weights, { weightKg: 0 }] })}
          >
            Add weight
          </Button>
        </>
      )}
      <Button type="button" variant="link" onClick={remove}>
        Remove {definition.name}
      </Button>
    </fieldset>
  );
}

function LocationEditor({
  location,
  settings,
  update,
  definitions,
  imperial,
  addCustom,
}: {
  location: TrainingLocation;
  settings: EquipmentPreferences;
  update: (l: TrainingLocation) => void;
  definitions: EquipmentDefinition[];
  imperial: boolean;
  addCustom: (name: string, weighted: boolean) => void;
}) {
  const [search, setSearch] = useState('');
  const [weighted, setWeighted] = useState(false);
  const query = search.trim().toLowerCase();
  const available = definitions.filter(
    (d) =>
      d.id !== 'bodyweight' &&
      !location.items.some((i) => i.equipmentId === d.id) &&
      [d.name, d.category].some((t) => t.toLowerCase().includes(query)),
  );
  return (
    <>
      <div className="gear-grid">
        <Field label="Location name">
          <Input
            required
            maxLength={80}
            placeholder="Home, gym or park"
            value={location.name}
            onChange={(e) => update({ ...location, name: e.target.value })}
          />
        </Field>
        <Field label="Equipment list">
          <NativeSelect
            value={location.mode}
            onChange={(e) =>
              update({ ...location, mode: e.target.value as TrainingLocation['mode'] })
            }
          >
            {Object.entries(modes).map(([v, title]) => (
              <option key={v} value={v}>
                {title}
              </option>
            ))}
          </NativeSelect>
        </Field>
      </div>
      <p className="form-footnote">
        {location.mode === 'partial'
          ? 'Unlisted equipment is unknown.'
          : location.mode === 'complete'
            ? 'Only listed equipment and bodyweight are available.'
            : 'Use bodyweight only. Existing items stay saved for later.'}
      </p>
      {location.mode !== 'bodyweight' && (
        <>
          {location.items.map((item, k) => (
            <ItemEditor
              key={item.equipmentId}
              item={item}
              definition={definitions.find((d) => d.id === item.equipmentId)!}
              imperial={imperial}
              preference={equipmentPreference(item.equipmentId, settings)}
              change={(next) =>
                update({ ...location, items: location.items.map((v, j) => (j === k ? next : v)) })
              }
              remove={() =>
                update({ ...location, items: location.items.filter((_, j) => j !== k) })
              }
            />
          ))}
          <div className="gear-grid">
            <Field label="Search equipment">
              <Input
                type="search"
                maxLength={80}
                value={search}
                placeholder="Search or enter a new name"
                onChange={(e) => setSearch(e.target.value)}
              />
            </Field>
            <Field label="Add equipment">
              <NativeSelect
                value=""
                disabled={location.items.length >= 100}
                onChange={(e) => {
                  if (e.target.value)
                    update({
                      ...location,
                      items: [
                        ...location.items,
                        { equipmentId: e.target.value, type: 'available' },
                      ],
                    });
                  setSearch('');
                }}
              >
                <option value="">{available.length ? 'Select equipment' : 'No matches'}</option>
                {[...new Set(available.map((d) => d.category))].map((group) => (
                  <optgroup key={group} label={group}>
                    {available
                      .filter((d) => d.category === group)
                      .map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.name}
                        </option>
                      ))}
                  </optgroup>
                ))}
              </NativeSelect>
            </Field>
          </div>
          {query && !definitions.some((d) => d.name.toLowerCase() === query) && (
            <div className="gear-actions">
              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={weighted}
                  onChange={(e) => setWeighted(e.target.checked)}
                />
                Uses weights
              </label>
              <Button
                type="button"
                variant="outline"
                disabled={settings.custom.length >= 75 || location.items.length >= 100}
                onClick={() => {
                  addCustom(search.trim(), weighted);
                  setSearch('');
                  setWeighted(false);
                }}
              >
                Add “{search.trim()}” as custom equipment
              </Button>
            </div>
          )}
        </>
      )}
    </>
  );
}

export function EquipmentSettings({
  original,
  value,
  onChange,
  imperial,
  disabled,
}: SettingsProps) {
  const [editing, setEditing] = useState<string>();
  const [filter, setFilter] = useState('');
  const locations = value.locations.filter((l) => !l.archived);
  const definitions = equipmentDefinitions(value);
  const add = (source?: TrainingLocation) => {
    const id = requestId();
    const location: TrainingLocation = source
      ? { ...source, id, name: source.name.slice(0, 70) + ' copy' }
      : { id, name: '', mode: 'partial', items: [] };
    onChange({
      ...value,
      defaultLocationId: locations.length ? value.defaultLocationId : id,
      locations: [...value.locations, location],
    });
    setEditing(id);
  };
  return (
    <fieldset className="gear-settings" disabled={disabled}>
      <legend>Training equipment</legend>
      <p className="form-footnote">
        Choose the equipment you have at each location. Quantities and weights are optional.
      </p>
      {locations.length > 0 && (
        <Field label="Default training location">
          <NativeSelect
            value={value.defaultLocationId ?? ''}
            onChange={(e) => onChange({ ...value, defaultLocationId: e.target.value || null })}
          >
            <option value="">No default</option>
            {locations.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name || 'New location'}
              </option>
            ))}
          </NativeSelect>
        </Field>
      )}
      {locations.map((l) => {
        const update = (next: TrainingLocation) =>
          onChange({
            ...value,
            locations: value.locations.map((other) => (other.id === l.id ? next : other)),
          });
        const isDefault = l.id === value.defaultLocationId;
        const stored = original.locations.find((other) => other.id === l.id);
        const needsNewDefault = !!stored && isDefault && locations.length > 1;
        return (
          <section className="gear-location" key={l.id}>
            <div className="gear-actions">
              <MapPin size={18} aria-hidden="true" />
              <strong>{l.name || 'New location'}</strong>
              {isDefault && <span className="gear-badge">Default</span>}
              <Button
                type="button"
                variant="link"
                aria-expanded={editing === l.id}
                aria-label={(editing === l.id ? 'Close ' : 'Edit ') + (l.name || 'new location')}
                onClick={() => setEditing(editing === l.id ? undefined : l.id)}
              >
                {editing === l.id ? 'Close' : 'Edit'}
              </Button>
            </div>
            {editing === l.id ? (
              <>
                <LocationEditor
                  location={l}
                  settings={value}
                  definitions={definitions}
                  imperial={imperial}
                  update={update}
                  addCustom={(name, weighted) => {
                    const id = requestId();
                    onChange({
                      ...value,
                      custom: [...value.custom, { id, name, weighted }],
                      locations: value.locations.map((other) =>
                        other.id === l.id
                          ? { ...l, items: [...l.items, { equipmentId: id, type: 'available' }] }
                          : other,
                      ),
                    });
                  }}
                />
                <div className="gear-actions">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={value.locations.length >= 50}
                    onClick={() => add(l)}
                  >
                    Duplicate location
                  </Button>
                  <Button
                    type="button"
                    variant="link"
                    disabled={needsNewDefault}
                    onClick={() => {
                      onChange({
                        ...value,
                        defaultLocationId: isDefault ? null : value.defaultLocationId,
                        locations: stored
                          ? value.locations.map((o) =>
                              o.id === l.id
                                ? { ...l, name: l.name.trim() || stored.name, archived: true }
                                : o,
                            )
                          : value.locations.filter((o) => o.id !== l.id),
                      });
                      setEditing(undefined);
                    }}
                  >
                    {stored ? 'Archive location' : 'Discard location'}
                  </Button>
                </div>
                {needsNewDefault && (
                  <p className="form-footnote">
                    Choose another default or “No default” before archiving this location.
                  </p>
                )}
              </>
            ) : (
              <>
                <small>{modes[l.mode]}</small>
                {l.mode !== 'bodyweight' &&
                  l.items.map((i) => (
                    <div className="gear-summary" key={i.equipmentId}>
                      <span>
                        {definitions.find((d) => d.id === i.equipmentId)?.name}{' '}
                        {equipmentPreference(i.equipmentId, value, l) === 'preferred' && (
                          <Star aria-label="Preferred" size={14} />
                        )}
                      </span>
                      <span>{inventoryDescription(i, imperial)}</span>
                    </div>
                  ))}
              </>
            )}
          </section>
        );
      })}
      <Button
        type="button"
        variant="outline"
        disabled={value.locations.length >= 50}
        onClick={() => add()}
      >
        <Plus size={16} />
        Add training location
      </Button>
      {value.locations.some((l) => l.archived) && (
        <details>
          <summary>Archived locations</summary>
          {value.locations
            .filter((l) => l.archived)
            .map((l) => (
              <div className="gear-actions" key={l.id}>
                {l.name}
                <Button
                  type="button"
                  variant="link"
                  onClick={() =>
                    onChange({
                      ...value,
                      locations: value.locations.map((o) =>
                        o.id === l.id ? { ...o, archived: false } : o,
                      ),
                    })
                  }
                >
                  Restore
                </Button>
              </div>
            ))}
        </details>
      )}
      <details>
        <summary>Equipment preferences</summary>
        <p className="form-footnote">
          Preferences apply across locations unless you choose a local preference. They do not add
          items to your inventory.
        </p>
        <Field label="Filter preferences">
          <Input type="search" value={filter} onChange={(e) => setFilter(e.target.value)} />
        </Field>
        <div className="gear-grid">
          {definitions
            .filter((d) => d.name.toLowerCase().includes(filter.trim().toLowerCase()))
            .map((d) => (
              <div key={d.id}>
                <Preference
                  label={d.name}
                  value={equipmentPreference(d.id, value)}
                  onChange={(p) =>
                    onChange({ ...value, preferences: { ...value.preferences, [d.id]: p } })
                  }
                />
                {d.category === 'Custom' && (
                  <>
                    <Field label="Custom name">
                      <Input
                        value={d.name}
                        maxLength={80}
                        onChange={(e) =>
                          onChange({
                            ...value,
                            custom: value.custom.map((v) =>
                              v.id === d.id ? { ...v, name: e.target.value } : v,
                            ),
                          })
                        }
                      />
                    </Field>
                    {!value.locations.some((l) => l.items.some((i) => i.equipmentId === d.id)) && (
                      <Button
                        type="button"
                        variant="link"
                        onClick={() => {
                          const preferences = { ...value.preferences };
                          delete preferences[d.id];
                          onChange({
                            ...value,
                            preferences,
                            custom: value.custom.filter((v) => v.id !== d.id),
                          });
                        }}
                      >
                        Remove custom equipment
                      </Button>
                    )}
                  </>
                )}
              </div>
            ))}
        </div>
      </details>
    </fieldset>
  );
}
