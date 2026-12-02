'use client';

import { sportGroups, sportSubgroups, sportTypeLabel } from '@athlete-panel/contracts';
import { Field, NativeSelect } from '@athlete-panel/ui';

export function SportFields({
  sport,
  subgroup,
  disabled,
  onChange,
}: {
  sport: string;
  subgroup: string;
  disabled?: boolean;
  onChange: (sport: string, subgroup: string) => void;
}) {
  return (
    <div className="form-grid">
      <Field label="Sport group">
        <NativeSelect
          required
          value={sport}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value, '')}
        >
          {!sport && <option value="">Choose a sport</option>}
          {sportGroups.map((group) => (
            <option key={group.typeKey} value={group.typeKey}>
              {sportTypeLabel(group.typeKey)}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <Field label="Sport subgroup">
        <NativeSelect
          value={subgroup}
          disabled={disabled || !sport}
          onChange={(event) => onChange(sport, event.target.value)}
        >
          <option value="">Group only</option>
          {sportSubgroups(sport).map((type) => (
            <option key={type.typeKey} value={type.typeKey}>
              {sportTypeLabel(type.typeKey)}
            </option>
          ))}
        </NativeSelect>
      </Field>
    </div>
  );
}
