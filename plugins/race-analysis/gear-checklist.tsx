'use client';

import { useState } from 'react';
import { Backpack, Plus } from 'lucide-react';
import { Badge, Button, Checkbox, EmptyState, ErrorMessage, useAction } from '@athlete-panel/ui';
import { gearAfterTick, gearPackedLabel, type GearItem } from './gear';
import { GearDialog } from './gear-dialog';

export function GearChecklist({
  gear,
  busy,
  onSave,
}: {
  gear: readonly GearItem[];
  busy: boolean;
  onSave: (gear: GearItem[]) => Promise<unknown>;
}) {
  const action = useAction();
  const [editing, setEditing] = useState(false);
  const disabled = busy || action.busy;
  return (
    <section className="race-gear" aria-labelledby="race-gear-title">
      <div className="race-section-heading">
        <div>
          <h2 id="race-gear-title">Gear</h2>
          {gear.length > 0 && <p className="race-hint">{gearPackedLabel(gear)}</p>}
        </div>
        {gear.length > 0 && (
          <Button variant="outline" onClick={() => setEditing(true)} disabled={disabled}>
            <Plus size={15} />
            Edit gear
          </Button>
        )}
      </div>
      {gear.length === 0 ? (
        <EmptyState
          icon={<Backpack size={25} />}
          title="No gear yet"
          action={
            <Button onClick={() => setEditing(true)} disabled={disabled}>
              Add the first item
            </Button>
          }
        >
          List what you pack and where it goes: on you, in a bag or in a drop bag. Nothing is filled
          in for you.
        </EmptyState>
      ) : (
        <ul className="race-gear-list">
          {gear.map((item) => (
            <li key={item.id}>
              <label className="checkbox-row">
                <Checkbox
                  checked={item.packed}
                  disabled={disabled}
                  onCheckedChange={() =>
                    void action.run(() => onSave(gearAfterTick(gear, item.id)))
                  }
                />
                <span className="race-gear-name">{item.name}</span>
              </label>
              {item.mandatory && <Badge variant="secondary">Mandatory</Badge>}
              {item.where && <span className="race-gear-where">{item.where}</span>}
            </li>
          ))}
        </ul>
      )}
      <ErrorMessage error={action.error} />
      {editing && (
        <GearDialog
          key={JSON.stringify(gear)}
          gear={gear}
          onSave={onSave}
          onClose={() => setEditing(false)}
        />
      )}
    </section>
  );
}
