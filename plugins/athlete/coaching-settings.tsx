'use client';
import { useEffect, useState } from 'react';
import { EquipmentSettings } from './equipment-settings';
import {
  defaultCoachingPreferences,
  emptyEquipmentPreferences,
  equipmentPreferencesSchema,
  type CommandInput,
  type CoachingPreferences,
} from '@athlete-panel/contracts';
import {
  Alert,
  Button,
  ErrorMessage,
  useAction,
  useWorkspace,
  useDraftNavigation,
} from '@athlete-panel/ui';
import { mutate } from '../training/public/client';

const labels = {
  ambition: {
    ask: 'Ask me when needed',
    cautious: 'Cautious',
    balanced: 'Balanced',
    ambitious: 'Ambitious',
  },
  variety: {
    stable: 'Stable throughout the block',
    balanced: 'Keep benchmarks and vary accessories',
    frequent: 'Frequent variation',
  },
} satisfies { [K in keyof CoachingPreferences]: Record<CoachingPreferences[K], string> };
export function CoachingSettings({ onDirty }: { onDirty: (dirty: boolean) => void }) {
  const { data, request } = useWorkspace();
  const action = useAction();
  const [initial, setInitial] = useState(
    data.profile?.coachingPreferences ?? defaultCoachingPreferences,
  );
  const [values, setValues] = useState(initial);
  const [revision, setRevision] = useState(data.profile?.revision);
  const [saved, setSaved] = useState(false);
  const [inventory, setInventory] = useState(
    data.profile?.equipmentPreferences ?? emptyEquipmentPreferences,
  );
  const [original, setOriginal] = useState(inventory);
  const inventoryChanged = JSON.stringify(inventory) !== JSON.stringify(original);
  const coachingChanged =
    values.ambition !== initial.ambition || values.variety !== initial.variety;
  const dirty = inventoryChanged || coachingChanged;
  useEffect(() => onDirty(dirty), [dirty, onDirty]);
  useDraftNavigation(() => dirty, action.busy);
  if (!revision) return <p>Save your athlete profile before choosing coaching preferences.</p>;
  const stale = (data.profile?.revision ?? 0) > revision;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (stale) return;
        const commands: CommandInput[] = [];
        if (coachingChanged)
          commands.push({
            action: 'coachingPreferences.update',
            expectedRevision: revision,
            values,
          });
        if (inventoryChanged) {
          const validated = equipmentPreferencesSchema.safeParse(inventory);
          if (!validated.success) {
            action.setError(validated.error.issues[0]?.message ?? 'Check your equipment.');
            return;
          }
          commands.push({
            action: 'equipmentPreferences.update',
            expectedRevision: revision,
            values: validated.data,
          });
        }
        void action.run(async () => {
          const { changes } = await mutate(request, commands);
          const profile = changes.find((change) => change.entity === 'profile')?.after;
          // A normalized edit may leave the saved profile and its revision unchanged.
          const equipment = profile?.equipmentPreferences ?? original;
          setRevision(profile?.revision ?? revision);
          setInitial(values);
          setInventory(equipment);
          setOriginal(equipment);
          setSaved(true);
        });
      }}
    >
      <h2>Coaching preferences</h2>
      {stale && (
        <Alert className="callout" role="status">
          <p>
            This profile changed elsewhere. Your choices are still here. Loading saved preferences
            will replace them with the latest settings.
          </p>
          <Button
            type="button"
            variant="outline"
            disabled={action.busy}
            onClick={() => {
              const latest = data.profile?.coachingPreferences ?? defaultCoachingPreferences;
              setInitial(latest);
              const equipment = data.profile?.equipmentPreferences ?? emptyEquipmentPreferences;
              setInventory(equipment);
              setOriginal(equipment);
              setValues(latest);
              setRevision(data.profile?.revision);
              setSaved(false);
              action.setError(null);
            }}
          >
            Load saved preferences
          </Button>
        </Alert>
      )}
      <p>
        These preferences apply to all sports. You can ask for a different approach for a single
        workout or program.
      </p>
      {(['ambition', 'variety'] as const).map((field) => (
        <fieldset className="coaching-options" key={field} disabled={action.busy}>
          <legend>{field === 'ambition' ? 'Training ambition' : 'Exercise variety'}</legend>
          {Object.entries(labels[field]).map(([key, label]) => (
            <label key={key} className="checkbox-row">
              <input
                type="radio"
                name={field}
                value={key}
                checked={values[field] === key}
                onChange={() => {
                  setSaved(false);
                  setValues({ ...values, [field]: key });
                }}
              />
              {label}
            </label>
          ))}
        </fieldset>
      ))}
      <EquipmentSettings
        key={revision}
        value={inventory}
        original={original}
        imperial={data.profile?.units === 'imperial'}
        disabled={action.busy}
        onChange={(v) => {
          setInventory(v);
          setSaved(false);
          action.setError(null);
        }}
      />
      <ErrorMessage error={action.error} />
      <Button type="submit" disabled={stale || !dirty || action.busy}>
        Save preferences
      </Button>
      {saved && !stale && <p role="status">Preferences saved.</p>}
    </form>
  );
}
