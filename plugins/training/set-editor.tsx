'use client';
import { useState } from 'react';
import { Minus, Plus } from 'lucide-react';
import {
  recordedSetsSchema,
  totalEquipmentWeight,
  type StrengthExercise,
  type PerformedSetDetail,
  type RecordedSets,
  type ExerciseEquipment,
  type StrengthLoad,
} from '@athlete-panel/contracts';
import {
  Button,
  Checkbox,
  Field,
  Input,
  NativeSelect,
  Modal,
  useWorkspace,
  requestId,
  dateLabel,
} from '@athlete-panel/ui';
import { strengthTarget } from './strength-comparison';
import { ExerciseHistory } from './exercise-history';
import { weightText, prescriptionEquipment } from './equipment';
import { kilogramsPerPound } from './strength-loads';
import { unitFieldText, storedFromUnitField } from './unit-field';
import { PrescriptionFields } from './equipment-fields';

export type SetDraft = {
  id: string;
  exercise: StrengthExercise;
  sets?: RecordedSets;
  index: number;
  planned: string;
  load?: StrengthLoad;
};
type Kind = PerformedSetDetail['loadKind'];
function equipmentChoice(rows: ExerciseEquipment[]) {
  if (!rows.length) return '';
  const row = rows[0]!;
  if (
    rows.length === 1 &&
    ['dumbbells', 'kettlebells'].includes(row.equipmentId) &&
    (row.quantity ?? 1) <= 2
  )
    return row.equipmentId + '-' + (row.quantity ?? 1);
  return 'custom';
}

export function SetEditor({
  draft,
  imperial,
  workoutId,
  title,
  date,
  save,
  close,
}: {
  draft: SetDraft;
  imperial: boolean;
  workoutId: string;
  title: string;
  date: string | null;
  save: (sets: RecordedSets) => void;
  close: () => void;
}) {
  const { exercise, index, sets } = draft;
  const { data } = useWorkspace();
  const target = strengthTarget(exercise);
  const existing = sets?.details?.[index];
  const priorLoad = draft.load;
  const [description, setDescription] = useState(
    existing?.description ?? priorLoad?.equipment ?? '',
  );
  const [id] = useState(requestId);
  const [measure, setMeasure] = useState(sets ? (sets.measure ?? 'reps') : target.measure);
  const hold = measure === 'hold';
  const [side, setSide] = useState(sets ? !!sets.perSide : target.perSide);
  const value = hold ? existing?.durationSeconds : sets?.reps[index];
  const [count, setCount] = useState(value == null ? '' : String(value));
  const [unknown, setUnknown] = useState(!!existing && value == null);
  const [rows, setRows] = useState(
    existing ? (existing.equipment ?? []) : priorLoad ? [] : target.equipment,
  );
  const [choice, choose] = useState(equipmentChoice(rows));
  const [kind, setKind] = useState<Kind>(
    existing?.loadKind ??
      (priorLoad
        ? priorLoad.weightKg === 0
          ? 'bodyweight'
          : 'external'
        : target.loadKind === 'unknown'
          ? 'external'
          : target.loadKind),
  );
  const [error, setError] = useState('');
  const [dirty, setDirty] = useState(false);
  const factor = imperial ? kilogramsPerPound : 1;
  const unit = imperial ? 'lb' : 'kg';
  const total = totalEquipmentWeight(rows);
  const perItem = kind === 'external' && !!choice && choice !== 'custom';
  // A recorded total with no item weights is independent evidence. Make it
  // editable when correcting reps, even for a pair of dumbbells.
  const recordedTotal =
    totalEquipmentWeight(existing?.equipment) == null ? existing?.weightKg : undefined;
  const showTotal = kind === 'external' && total == null && (!perItem || recordedTotal != null);
  const [weight, setWeight] = useState(
    unitFieldText(
      recordedTotal ??
        existing?.assistanceKg ??
        priorLoad?.weightKg ??
        (!existing && showTotal ? exercise.weightKg : undefined),
      factor,
    ),
  );
  const [item, setItem] = useState(unitFieldText(rows[0]?.unitWeightKg, factor));
  function changeKind(next: Kind) {
    setKind(next);
    setRows([]);
    choose('');
    setWeight('');
    setItem('');
  }
  function changeEquipment(next: string) {
    choose(next);
    setWeight('');
    if (next === 'custom') return;
    const retained = rows[0]?.unitWeightKg;
    setItem(unitFieldText(retained, factor));
    const [equipmentId, quantity] = next.split('-');
    setRows(
      equipmentId
        ? [{ equipmentId, quantity: Number(quantity), unitWeightKg: rows[0]?.unitWeightKg }]
        : [],
    );
    if (!equipmentId) setItem('');
  }
  function confirm() {
    const n = unknown ? null : Number(count);
    const kg =
      storedFromUnitField(
        weight,
        recordedTotal ?? existing?.assistanceKg ?? priorLoad?.weightKg,
        factor,
      ) ?? undefined;
    const detail: PerformedSetDetail = {
      id: existing?.id ?? id,
      loadKind: kind,
      ...(rows.length ? { equipment: rows } : {}),
      ...(description.trim() ? { description: description.trim() } : {}),
      ...(hold ? { durationSeconds: n } : {}),
      ...(kind === 'assisted' ? { assistanceKg: kg } : {}),
      ...(showTotal ? { weightKg: kg } : {}),
    };
    const details = [...(sets?.details ?? [])],
      reps = [...(sets?.reps ?? [])];
    details[index] = detail;
    reps[index] = hold ? null : n;
    const result = recordedSetsSchema.safeParse({ measure, perSide: side, details, reps });
    if (result.success) save(result.data);
    else setError(result.error.issues[0]?.message ?? 'Check the recorded set.');
  }
  return (
    <Modal
      className="set-dialog"
      open
      onClose={close}
      title={existing ? 'Edit set' : 'Log set'}
      description={
        title + (date ? ' · ' + dateLabel(date, { day: 'numeric', month: 'short' }) : '')
      }
      hasUnsavedChanges={() => dirty}
      focusHeading
    >
      <form
        className="dialog-body set-editor"
        onChange={() => setDirty(true)}
        onSubmit={(event) => {
          event.preventDefault();
          confirm();
        }}
      >
        <div>
          <strong>{exercise.name}</strong>
          {draft.planned && <p className="form-footnote">Prescribed · {draft.planned}</p>}
          {target.equipment.length > 0 && (
            <p className="form-footnote">
              {target.equipment.map((e) => prescriptionEquipment(e, imperial)).join(' · ')}
              {totalEquipmentWeight(target.equipment) != null
                ? ' · ' + weightText(totalEquipmentWeight(target.equipment)!, imperial) + ' total'
                : ''}
            </p>
          )}
          <ExerciseHistory
            workoutId={workoutId}
            date={date}
            exercise={exercise}
            imperial={imperial}
          />
        </div>
        <div className="strength-heading">
          <strong>Set {index + 1}</strong>
          {!sets && (
            <Button
              type="button"
              variant="link"
              onClick={() => {
                setMeasure(hold ? 'reps' : 'hold');
                setCount('');
                setDirty(true);
              }}
            >
              {hold ? 'Count reps' : 'Time a hold'}
            </Button>
          )}
        </div>
        <div className="field">
          <label htmlFor="set-count">
            {hold ? 'Hold · seconds' : side ? 'Reps per side' : 'Reps'}
          </label>
          <div className="set-counter">
            <Button
              type="button"
              variant="outline"
              aria-label="Decrease"
              disabled={unknown || Number(count) <= 1}
              onClick={() => {
                setCount(String(Number(count) - 1));
                setDirty(true);
              }}
            >
              <Minus size={16} />
            </Button>
            <Input
              id="set-count"
              aria-label={hold ? 'Hold · seconds' : side ? 'Reps per side' : 'Reps'}
              type="number"
              min={hold ? '0.01' : '1'}
              step={hold ? 'any' : '1'}
              max={hold ? '86400' : '10000'}
              required
              disabled={unknown}
              placeholder={unknown ? '?' : '—'}
              value={unknown ? '' : count}
              onChange={(e) => setCount(e.target.value)}
            />
            <Button
              type="button"
              variant="outline"
              aria-label="Increase"
              disabled={unknown}
              onClick={() => {
                setCount(String(Number(count) + 1));
                setDirty(true);
              }}
            >
              <Plus size={16} />
            </Button>
            <Button
              type="button"
              variant="outline"
              aria-pressed={unknown}
              onClick={() => {
                setUnknown(!unknown);
                setDirty(true);
              }}
            >
              ? Unknown
            </Button>
          </div>
        </div>
        <label className="checkbox-row">
          <Checkbox
            checked={side}
            onCheckedChange={(v) => {
              setSide(v === true);
              setDirty(true);
            }}
          />
          {hold ? 'Hold' : 'Reps'} counted per side{sets ? ' for all sets' : ''}
        </label>
        <div className="set-pair">
          <Field label="Equipment used">
            <NativeSelect
              value={kind === 'external' ? choice : kind}
              onChange={(e) => {
                const v = e.target.value;
                if (v === 'bodyweight' || v === 'assisted' || v === 'unknown') changeKind(v);
                else {
                  setKind('external');
                  changeEquipment(v);
                }
              }}
            >
              <option value="">Total weight</option>
              <option value="dumbbells-1">1 dumbbell</option>
              <option value="dumbbells-2">2 dumbbells</option>
              <option value="kettlebells-1">1 kettlebell</option>
              <option value="kettlebells-2">2 kettlebells</option>
              <option value="custom">Other equipment</option>
              <option value="bodyweight">Bodyweight</option>
              <option value="assisted">Assisted</option>
              <option value="unknown">Unknown</option>
            </NativeSelect>
          </Field>
          {perItem && (
            <Field label={'Weight each · ' + unit}>
              <Input
                type="number"
                step="any"
                min="0.001"
                placeholder="Unknown"
                value={item}
                onChange={(e) => {
                  setItem(e.target.value);
                  setRows([
                    {
                      ...rows[0]!,
                      unitWeightKg:
                        storedFromUnitField(
                          e.target.value,
                          existing?.equipment?.[0]?.unitWeightKg,
                          factor,
                        ) ?? undefined,
                    },
                  ]);
                }}
              />
            </Field>
          )}
          {(kind === 'assisted' || showTotal) && (
            <Field label={(kind === 'assisted' ? 'Assistance' : 'Total weight') + ' · ' + unit}>
              <Input
                type="number"
                step="any"
                min="0.001"
                placeholder="Unknown"
                value={weight}
                onChange={(e) => setWeight(e.target.value)}
              />
            </Field>
          )}
        </div>
        {kind === 'external' && choice === 'custom' && (
          <PrescriptionFields
            settings={data.profile?.equipmentPreferences}
            rows={rows}
            imperial={imperial}
            change={setRows}
          />
        )}
        {kind === 'external' && choice !== 'custom' && total != null && (
          <strong aria-live="polite">
            {rows[0]?.quantity ?? 1} × {weightText(rows[0]!.unitWeightKg!, imperial)} ={' '}
            {weightText(total, imperial)} total
          </strong>
        )}
        {(kind === 'bodyweight' || kind === 'assisted') && (
          <details>
            <summary>Supports and equipment</summary>
            <PrescriptionFields
              settings={data.profile?.equipmentPreferences}
              rows={rows}
              imperial={imperial}
              change={setRows}
            />
          </details>
        )}
        {(existing?.description || priorLoad?.equipment) && (
          <Field label="Recorded equipment description">
            <Input
              maxLength={255}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </Field>
        )}
        {error && <p role="alert">{error}</p>}
        <div className="dialog-actions">
          <Button type="button" variant="outline" onClick={close}>
            Cancel
          </Button>
          <Button type="submit">
            {!existing && <Plus size={16} />}
            {existing ? 'Save set' : 'Add set'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
