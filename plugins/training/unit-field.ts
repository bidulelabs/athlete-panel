export const kilogramsPerPound = 0.45359237;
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
  if (Number(typed) * storedPerUnit === stored) return typed;
  const rounded = Number((stored / storedPerUnit).toPrecision(10));
  return String(rounded * storedPerUnit === stored ? rounded : stored / storedPerUnit);
}
