export function unitFieldText(stored: number | null | undefined, storedPerUnit: number): string {
  return stored == null ? '' : String(Number((stored / storedPerUnit).toFixed(3)));
}

export function storedFromUnitField(
  field: FormDataEntryValue | null,
  stored: number | null | undefined,
  storedPerUnit: number,
): number | null {
  if (field === '') return null;
  if (stored != null && field === unitFieldText(stored, storedPerUnit)) return stored;
  return Number(field) * storedPerUnit;
}

export function unitFieldTextKeepingTyped(
  typed: string,
  stored: number,
  storedPerUnit: number,
): string {
  return Number(typed) * storedPerUnit === stored
    ? typed
    : String(Number((stored / storedPerUnit).toPrecision(10)));
}
