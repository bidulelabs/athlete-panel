'use client';

import { Plus } from 'lucide-react';
import { Button, Checkbox, Field, Input, Modal, useAction } from '@athlete-panel/ui';
import { raceGearMaximums } from '@athlete-panel/contracts';
import { RemovableRow, useEditorRows, type EditorRow } from './editor-rows';
import { gearFromForm, type GearItem } from './gear';
import { DialogActions } from './race-day-dialogs';

const placesListId = 'race-gear-places';

function GearRow({
  index,
  row,
  readOnly,
  onRemove,
}: {
  index: number;
  row: EditorRow<GearItem>;
  readOnly: boolean;
  onRemove: () => void;
}) {
  const id = row.item?.id ?? row.key;
  return (
    <RemovableRow
      legend={`Gear item ${index + 1}`}
      className="race-gear-row"
      readOnly={readOnly}
      onRemove={onRemove}
    >
      <input type="hidden" name="gearId" value={id} />
      <Field label="Item">
        <Input
          name="gearName"
          required
          pattern=".*\S.*"
          maxLength={raceGearMaximums.name}
          defaultValue={row.item?.name ?? ''}
          readOnly={readOnly}
          autoFocus={row.justAdded}
        />
      </Field>
      <Field label="Where">
        <Input
          name="gearWhere"
          list={placesListId}
          maxLength={raceGearMaximums.where}
          placeholder="On me"
          defaultValue={row.item?.where ?? ''}
          readOnly={readOnly}
        />
      </Field>
      <label className="checkbox-row">
        <Checkbox
          name="gearMandatory"
          value={id}
          defaultChecked={row.item?.mandatory ?? false}
          disabled={readOnly}
        />
        Mandatory
      </label>
    </RemovableRow>
  );
}

export function GearDialog({
  gear,
  onSave,
  onClose,
}: {
  gear: readonly GearItem[];
  onSave: (gear: GearItem[]) => Promise<unknown>;
  onClose: () => void;
}) {
  const action = useAction();
  const gearRows = useEditorRows(gear);
  return (
    <Modal
      open
      onClose={() => !action.busy && onClose()}
      title="Edit gear"
      description="What you pack for this race, and where it goes."
      className="race-dialog"
    >
      <form
        className="dialog-body race-form"
        onSubmit={(event) => {
          event.preventDefault();
          const editedGear = gearFromForm(new FormData(event.currentTarget), gear);
          if (JSON.stringify(editedGear) === JSON.stringify(gear)) return onClose();
          void action.run(() => onSave(editedGear), onClose);
        }}
      >
        <datalist id={placesListId}>
          <option value="On me" />
          <option value="Bag" />
          <option value="Drop bag" />
        </datalist>
        {gearRows.rows.map((row, index) => (
          <GearRow
            key={row.key}
            index={index}
            row={row}
            readOnly={action.busy}
            onRemove={() => gearRows.remove(row.key)}
          />
        ))}
        <Button
          ref={gearRows.addButton}
          type="button"
          variant="outline"
          disabled={action.busy || gearRows.rows.length >= raceGearMaximums.items}
          onClick={gearRows.add}
        >
          <Plus size={15} />
          Add gear item
        </Button>
        <DialogActions action={action} onClose={onClose} submitLabel="Save gear" />
      </form>
    </Modal>
  );
}
